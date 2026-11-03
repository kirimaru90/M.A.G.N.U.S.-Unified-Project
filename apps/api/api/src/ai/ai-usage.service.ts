import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, PipelineStage, Types } from 'mongoose';
import { AiUsageEvent } from './schemas/ai-usage-event.schema';
import { AiProfile } from './schemas/ai-profile.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { AiLimits } from './schemas/ai-campaign-config.schema';
import {
  microToUsd,
  nextUtcMonthStart,
  utcDayStart,
  utcMonthStart,
} from './ai-cost';

export const AI_USAGE_GROUPS = ['day', 'profile', 'task', 'user'] as const;
export type AiUsageGroup = (typeof AI_USAGE_GROUPS)[number];

/** What the gateway supplies: `createdAt` is set by Mongoose. */
export type AiUsageEventInput = Omit<AiUsageEvent, 'createdAt'>;

interface AggregatedTotals {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costMicroUsd: number;
  avgLatencyMs: number | null;
  failed: number;
}

type AggregatedRow = AggregatedTotals & { _id: unknown; label?: string };

/** Counters shared by the overall totals and each row. Latency averages real calls only. */
const TOTALS_GROUP = {
  requests: { $sum: 1 },
  inputTokens: { $sum: '$inputTokens' },
  outputTokens: { $sum: '$outputTokens' },
  cacheReadTokens: { $sum: '$cacheReadTokens' },
  cacheWriteTokens: { $sum: '$cacheWriteTokens' },
  costMicroUsd: { $sum: '$costMicroUsd' },
  avgLatencyMs: {
    $avg: { $cond: [{ $eq: ['$outcome', 'success'] }, '$latencyMs', null] },
  },
  failed: { $sum: { $cond: [{ $eq: ['$outcome', 'success'] }, 0, 1] } },
};

const GROUP_KEYS: Record<AiUsageGroup, unknown> = {
  day: {
    $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'UTC' },
  },
  profile: '$profileId',
  task: '$task',
  user: '$userId',
};

function toTotals(t: AggregatedTotals | undefined) {
  return {
    requests: t?.requests ?? 0,
    inputTokens: t?.inputTokens ?? 0,
    outputTokens: t?.outputTokens ?? 0,
    cacheReadTokens: t?.cacheReadTokens ?? 0,
    cacheWriteTokens: t?.cacheWriteTokens ?? 0,
    costUsd: microToUsd(t?.costMicroUsd ?? 0),
    avgLatencyMs: Math.round(t?.avgLatencyMs ?? 0),
    failed: t?.failed ?? 0,
  };
}

@Injectable()
export class AiUsageService {
  private readonly logger = new Logger('AiUsage');

  constructor(
    @InjectModel(AiUsageEvent.name)
    private eventModel: Model<AiUsageEvent>,
    @InjectModel(AiProfile.name)
    private profileModel: Model<AiProfile>,
    @InjectModel(User.name)
    private userModel: Model<UserDocument>,
  ) {}

  /** Never rejects: a lost event must not fail a generation already paid for. */
  async record(event: AiUsageEventInput): Promise<void> {
    try {
      await this.eventModel.create(event);
    } catch (err) {
      this.logger.error(
        `Failed to record a usage event for profile ${event.profileId}: ${(err as Error).name}`,
      );
    }
  }

  /** Every kind of token counts, as the GPU or the bill serves them all. */
  async userTokensToday(campaignId: string, userId: string, now = new Date()) {
    const [row] = await this.eventModel.aggregate<{ tokens: number }>([
      {
        $match: {
          campaignId: new Types.ObjectId(campaignId),
          userId: new Types.ObjectId(userId),
          createdAt: { $gte: utcDayStart(now) },
        },
      },
      {
        $group: {
          _id: null,
          tokens: {
            $sum: {
              $add: [
                '$inputTokens',
                '$outputTokens',
                '$cacheReadTokens',
                '$cacheWriteTokens',
              ],
            },
          },
        },
      },
    ]);
    return row?.tokens ?? 0;
  }

  campaignMonthSpendMicro(campaignId: string, now = new Date()) {
    return this.monthSpendMicro(
      { campaignId: new Types.ObjectId(campaignId) },
      now,
    );
  }

  /** Across all campaigns, including deleted ones whose events are kept. */
  profileMonthSpendMicro(profileId: string, now = new Date()) {
    return this.monthSpendMicro({ profileId }, now);
  }

  async report(
    campaignId: string,
    limits: AiLimits,
    query: { from?: string; to?: string; groupBy?: AiUsageGroup },
    now = new Date(),
  ) {
    const from = query.from ? new Date(query.from) : utcMonthStart(now);
    const to = query.to ? new Date(query.to) : nextUtcMonthStart(now);
    if (from >= to) throw new BadRequestException('from must precede to');
    const groupBy = query.groupBy ?? 'day';

    const match: PipelineStage.Match = {
      $match: {
        campaignId: new Types.ObjectId(campaignId),
        createdAt: { $gte: from, $lt: to },
      },
    };
    const [[totals], rows, spendMicro] = await Promise.all([
      this.eventModel.aggregate<AggregatedTotals>([
        match,
        { $group: { _id: null, ...TOTALS_GROUP } },
      ]),
      this.eventModel.aggregate<AggregatedRow>([
        match,
        { $sort: { createdAt: 1 } },
        {
          $group: {
            _id: GROUP_KEYS[groupBy],
            ...TOTALS_GROUP,
            // The latest name, for a profile renamed during the period.
            label: { $last: '$profileName' },
          },
        },
        { $sort: groupBy === 'day' ? { _id: 1 } : { requests: -1, _id: 1 } },
      ]),
      this.campaignMonthSpendMicro(campaignId, now),
    ]);
    const usernames = groupBy === 'user' ? await this.usernames(rows) : null;

    return {
      from,
      to,
      groupBy,
      totals: toTotals(totals),
      rows: rows.map((row) => ({
        key: String(row._id),
        ...(groupBy === 'profile' ? { profileName: row.label } : {}),
        ...(usernames
          ? { username: usernames.get(String(row._id)) ?? null }
          : {}),
        ...toTotals(row),
      })),
      budget: {
        monthSpendUsd: microToUsd(spendMicro),
        monthlyBudgetUsd: limits.monthlyBudgetUsd,
      },
    };
  }

  async profilesReport(now = new Date()) {
    const profiles = await this.profileModel.find().sort({ name: 1 }).lean();
    return Promise.all(
      profiles.map(async (p) => ({
        profileId: p.id,
        name: p.name,
        monthSpendUsd: microToUsd(await this.profileMonthSpendMicro(p.id, now)),
        monthlyCapUsd: p.monthlyCapUsd ?? null,
      })),
    );
  }

  private async monthSpendMicro(scope: object, now: Date): Promise<number> {
    const [row] = await this.eventModel.aggregate<{ total: number }>([
      { $match: { ...scope, createdAt: { $gte: utcMonthStart(now) } } },
      { $group: { _id: null, total: { $sum: '$costMicroUsd' } } },
    ]);
    return row?.total ?? 0;
  }

  private async usernames(rows: AggregatedRow[]) {
    const users = await this.userModel
      .find({ _id: { $in: rows.map((r) => r._id as Types.ObjectId) } })
      .select('username')
      .lean<{ _id: Types.ObjectId; username: string }[]>();
    return new Map(users.map((u) => [String(u._id), u.username]));
  }
}
