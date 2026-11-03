import { Injectable } from '@nestjs/common';
import { AiProfile } from './schemas/ai-profile.schema';
import { AiLimits } from './schemas/ai-campaign-config.schema';
import { AiUsageService } from './ai-usage.service';
import { isPaid, usdToMicro } from './ai-cost';

const WINDOW_MS = 60_000;

export type AiUserLimitRefusal =
  | { code: 'rate_limited'; retryAfter: number }
  | { code: 'tokens_exhausted' };

/** Held from the budget check until the request's usage event is written. */
export interface AiBudgetReservation {
  release(): void;
}

/**
 * Per-user limits and budgets. The request window and reservations live in
 * memory, which assumes one API process; a restart resetting them is harmless.
 */
@Injectable()
export class AiLimitsService {
  /** Accepted request times per `campaign:user`, oldest first. */
  private readonly windows = new Map<string, number[]>();
  private readonly reservedByCampaign = new Map<string, number>();
  private readonly reservedByProfile = new Map<string, number>();

  constructor(private readonly usage: AiUsageService) {}

  /** Null when allowed. Only an allowed request takes a slot in the window. */
  async checkUserLimits(params: {
    campaignId: string;
    userId: string;
    isAdmin: boolean;
    limits: AiLimits;
  }): Promise<AiUserLimitRefusal | null> {
    const { campaignId, userId, isAdmin, limits } = params;
    if (isAdmin) return null;

    const tokens = await this.usage.userTokensToday(campaignId, userId);
    if (tokens >= limits.tokensPerDayPerUser) {
      return { code: 'tokens_exhausted' };
    }

    const key = `${campaignId}:${userId}`;
    const now = Date.now();
    const recent = (this.windows.get(key) ?? []).filter(
      (at) => at > now - WINDOW_MS,
    );
    if (recent.length >= limits.requestsPerMinutePerUser) {
      this.windows.set(key, recent);
      return {
        code: 'rate_limited',
        retryAfter: Math.max(
          1,
          Math.ceil((recent[0] + WINDOW_MS - now) / 1000),
        ),
      };
    }
    recent.push(now);
    this.windows.set(key, recent);
    return null;
  }

  /**
   * Null when the budget or cap refuses. Nothing is awaited between reading the
   * reservations and adding to them, so concurrent requests cannot both pass on
   * the same room.
   */
  async reserve(params: {
    campaignId: string;
    profile: AiProfile;
    limits: AiLimits;
    amountMicro: number;
  }): Promise<AiBudgetReservation | null> {
    const { campaignId, profile, limits, amountMicro } = params;
    if (!isPaid(profile.prices)) return { release: () => undefined };

    const [campaignSpend, profileSpend] = await Promise.all([
      this.usage.campaignMonthSpendMicro(campaignId),
      this.usage.profileMonthSpendMicro(profile.id),
    ]);
    const campaignTotal =
      campaignSpend +
      (this.reservedByCampaign.get(campaignId) ?? 0) +
      amountMicro;
    const profileTotal =
      profileSpend +
      (this.reservedByProfile.get(profile.id) ?? 0) +
      amountMicro;
    if (
      campaignTotal > usdToMicro(limits.monthlyBudgetUsd) ||
      (typeof profile.monthlyCapUsd === 'number' &&
        profileTotal > usdToMicro(profile.monthlyCapUsd))
    ) {
      return null;
    }

    add(this.reservedByCampaign, campaignId, amountMicro);
    add(this.reservedByProfile, profile.id, amountMicro);
    let released = false;
    return {
      release: () => {
        if (released) return;
        released = true;
        add(this.reservedByCampaign, campaignId, -amountMicro);
        add(this.reservedByProfile, profile.id, -amountMicro);
      },
    };
  }

  /** For the availability endpoint: no room left for even the smallest request. */
  async isBudgetExhausted(params: {
    campaignId: string;
    profile: AiProfile;
    limits: AiLimits;
  }): Promise<boolean> {
    const reservation = await this.reserve({ ...params, amountMicro: 1 });
    reservation?.release();
    return reservation === null;
  }
}

function add(totals: Map<string, number>, key: string, amount: number) {
  const next = (totals.get(key) ?? 0) + amount;
  if (next > 0) totals.set(key, next);
  else totals.delete(key);
}
