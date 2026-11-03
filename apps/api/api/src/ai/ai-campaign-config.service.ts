import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  AI_TASKS,
  AiAssignments,
  AiCampaignConfig,
  AiCampaignConfigDocument,
  AiLimits,
  AiTask,
  DEFAULT_AI_LIMITS,
} from './schemas/ai-campaign-config.schema';
import { AiProfilesService } from './ai-profiles.service';
import { UpdateAiLimitsDto } from './dto/ai-campaign-config.dto';

export interface AiCampaignConfigView {
  linkedProfileIds: string[];
  assignments: AiAssignments;
  limits: AiLimits;
}

function isAiTask(task: string): task is AiTask {
  return (AI_TASKS as readonly string[]).includes(task);
}

@Injectable()
export class AiCampaignConfigService {
  constructor(
    @InjectModel(AiCampaignConfig.name)
    private configModel: Model<AiCampaignConfigDocument>,
    private readonly profiles: AiProfilesService,
  ) {}

  /** Never cached: the gateway reads this per request, so a CMS change is the switch. */
  async get(campaignId: string): Promise<AiCampaignConfigView> {
    const doc = await this.configModel
      .findOne({ campaignId: new Types.ObjectId(campaignId) })
      .lean();
    return {
      linkedProfileIds: doc?.linkedProfileIds ?? [],
      assignments: doc?.assignments ?? {},
      limits: {
        requestsPerMinutePerUser:
          doc?.limits?.requestsPerMinutePerUser ??
          DEFAULT_AI_LIMITS.requestsPerMinutePerUser,
        tokensPerDayPerUser:
          doc?.limits?.tokensPerDayPerUser ??
          DEFAULT_AI_LIMITS.tokensPerDayPerUser,
        maxPendingPerUser:
          doc?.limits?.maxPendingPerUser ?? DEFAULT_AI_LIMITS.maxPendingPerUser,
        monthlyBudgetUsd:
          doc?.limits?.monthlyBudgetUsd ?? DEFAULT_AI_LIMITS.monthlyBudgetUsd,
      },
    };
  }

  async link(campaignId: string, profileId: string) {
    await this.profiles.getForUse(profileId);
    await this.write(campaignId, {
      $addToSet: { linkedProfileIds: profileId },
    });
    return this.get(campaignId);
  }

  /** Also drops every assignment of this campaign pointing at the profile. */
  async unlink(campaignId: string, profileId: string) {
    const { assignments } = await this.get(campaignId);
    const $unset = Object.fromEntries(
      Object.entries(assignments)
        .filter(([, assigned]) => assigned === profileId)
        .map(([task]) => [`assignments.${task}`, '']),
    );
    await this.configModel.updateOne(
      { campaignId: new Types.ObjectId(campaignId) },
      {
        $pull: { linkedProfileIds: profileId },
        ...(Object.keys($unset).length ? { $unset } : {}),
      },
    );
  }

  /** Validates the whole body first, so a rejected request changes nothing. */
  async updateAssignments(
    campaignId: string,
    body: Record<string, string | null | undefined>,
  ) {
    const { linkedProfileIds } = await this.get(campaignId);
    const $set: Record<string, string> = {};
    const $unset: Record<string, ''> = {};
    for (const [task, profileId] of Object.entries(body)) {
      if (profileId === undefined) continue;
      if (!isAiTask(task)) {
        throw new BadRequestException(`Unknown AI task: ${task}`);
      }
      if (profileId === null) {
        $unset[`assignments.${task}`] = '';
      } else if (linkedProfileIds.includes(profileId)) {
        $set[`assignments.${task}`] = profileId;
      } else {
        throw new BadRequestException(
          `AI profile ${profileId} is not linked to this campaign`,
        );
      }
    }
    await this.write(campaignId, {
      ...(Object.keys($set).length ? { $set } : {}),
      ...(Object.keys($unset).length ? { $unset } : {}),
    });
    return this.get(campaignId);
  }

  async updateLimits(campaignId: string, dto: UpdateAiLimitsDto) {
    const $set = Object.fromEntries(
      Object.entries(dto)
        .filter(([, value]) => value !== undefined)
        .map(([limit, value]) => [`limits.${limit}`, value as number]),
    );
    await this.write(campaignId, Object.keys($set).length ? { $set } : {});
    return this.get(campaignId);
  }

  private async write(campaignId: string, update: object) {
    if (Object.keys(update).length === 0) return;
    await this.configModel.updateOne(
      { campaignId: new Types.ObjectId(campaignId) },
      update,
      { upsert: true },
    );
  }
}
