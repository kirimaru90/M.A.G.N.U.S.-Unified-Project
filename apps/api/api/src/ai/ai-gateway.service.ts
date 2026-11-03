import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { Types } from 'mongoose';
import { AiProfile } from './schemas/ai-profile.schema';
import {
  AI_TASKS,
  AiLimits,
  AiTask,
} from './schemas/ai-campaign-config.schema';
import { AiOutcome } from './schemas/ai-usage-event.schema';
import {
  LLM_ADAPTER_FACTORY,
  LlmAdapterFactory,
  LlmError,
  LlmMessage,
  LlmUsage,
} from './adapters/llm-adapter';
import { AiState, AiAvailabilityService } from './ai-availability.service';
import { AiCampaignConfigService } from './ai-campaign-config.service';
import { AiProfilesService } from './ai-profiles.service';
import { AiLimitsService } from './ai-limits.service';
import { AiUsageEventInput, AiUsageService } from './ai-usage.service';
import { AiQueue, AiQueueRefusal } from './ai-queue';
import {
  costMicroUsd,
  estimatePromptTokens,
  estimateTokens,
  microToUsd,
  reservationMicroUsd,
} from './ai-cost';

export interface AiGenerateRequest {
  campaignId: string;
  task: AiTask;
  userId: string;
  isAdmin: boolean;
  messages: LlmMessage[];
  maxOutputTokens: number;
  characterId?: string;
  personalityId?: string;
}

export interface AiGenerateResult {
  text: string;
  profileName: string;
  model: string;
  usage: LlmUsage;
  costUsd: number;
  latencyMs: number;
  usageEstimated: boolean;
}

const NO_USAGE: LlmUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

function refusal(status: number, body: Record<string, unknown>) {
  const error = new HttpException({ statusCode: status, ...body }, status);
  // What the exceptions filter logs for a body with no `message` of its own.
  error.message = [body.code, body.state].filter(Boolean).join(': ');
  return error;
}

function unavailable(state: AiState) {
  return refusal(503, { code: 'ai_unavailable', state });
}

/**
 * The only path to a provider, so limits, budget and ledger cannot be bypassed.
 * Checks run cheapest and most informative first, and a failing one stops the
 * request before the provider is called. It never falls back to another
 * profile: a switched-off PC must not become an invisible bill.
 */
@Injectable()
export class AiGatewayService {
  private readonly logger = new Logger('AiGateway');

  constructor(
    private readonly configs: AiCampaignConfigService,
    private readonly profiles: AiProfilesService,
    private readonly availability: AiAvailabilityService,
    private readonly limits: AiLimitsService,
    private readonly usage: AiUsageService,
    private readonly queue: AiQueue,
    @Inject(LLM_ADAPTER_FACTORY)
    private readonly adapters: LlmAdapterFactory,
  ) {}

  async generate(request: AiGenerateRequest): Promise<AiGenerateResult> {
    const { campaignId, userId, isAdmin } = request;
    const config = await this.configs.get(campaignId);
    const profile = await this.assignedProfile(
      config.assignments[request.task],
      config.linkedProfileIds,
    );
    // No profile resolved, so there is nothing to attribute an event to.
    if (!profile) throw unavailable('unassigned');

    const refuse = async (outcome: AiOutcome, error: HttpException) => {
      await this.record(request, profile, outcome);
      return error;
    };

    if (!profile.isEnabled) {
      throw await refuse('unavailable', unavailable('disabled'));
    }
    const { state } = await this.availability.probe(profile);
    if (state !== 'available') {
      throw await refuse('unavailable', unavailable(state));
    }

    const userRefusal = await this.limits.checkUserLimits({
      campaignId,
      userId,
      isAdmin,
      limits: config.limits,
    });
    if (userRefusal) {
      throw await refuse(userRefusal.code, refusal(429, { ...userRefusal }));
    }

    const estimatedInput = estimatePromptTokens(request.messages);
    const outputLimit = Math.min(
      request.maxOutputTokens,
      profile.maxOutputTokens,
    );
    const reservation = await this.limits.reserve({
      campaignId,
      profile,
      limits: config.limits,
      amountMicro: reservationMicroUsd(
        estimatedInput,
        outputLimit,
        profile.prices,
      ),
    });
    if (!reservation) {
      throw await refuse('budget_exhausted', unavailable('budget_exhausted'));
    }

    try {
      const estimatedTokens = estimatedInput + outputLimit;
      if (estimatedTokens > profile.contextTokens) {
        throw await refuse(
          'context_exceeded',
          refusal(422, {
            code: 'context_exceeded',
            estimatedTokens,
            contextTokens: profile.contextTokens,
          }),
        );
      }
      return await this.call(request, profile, outputLimit, config.limits);
    } finally {
      // After the event is written, so spend is never absent from both totals.
      reservation.release();
    }
  }

  /** The state of every task. A failed probe is a state here, not an error. */
  async availabilityOf(campaignId: string) {
    const config = await this.configs.get(campaignId);
    const tasks = await Promise.all(
      AI_TASKS.map(async (task) => {
        const profile = await this.assignedProfile(
          config.assignments[task],
          config.linkedProfileIds,
        );
        if (!profile) {
          return {
            task,
            state: 'unassigned' as AiState,
            profileId: null,
            profileName: null,
          };
        }
        return {
          task,
          state: await this.stateOf(campaignId, profile, config.limits),
          profileId: profile.id,
          profileName: profile.name,
        };
      }),
    );
    return { tasks };
  }

  /** The link is re-checked here, so a stale assignment can never use a profile. */
  private async assignedProfile(
    profileId: string | undefined,
    linkedProfileIds: string[],
  ): Promise<AiProfile | null> {
    if (!profileId || !linkedProfileIds.includes(profileId)) return null;
    return this.profiles.findForUse(profileId);
  }

  private async stateOf(
    campaignId: string,
    profile: AiProfile,
    limits: AiLimits,
  ): Promise<AiState> {
    if (!profile.isEnabled) return 'disabled';
    if (await this.limits.isBudgetExhausted({ campaignId, profile, limits })) {
      return 'budget_exhausted';
    }
    return (await this.availability.probe(profile)).state;
  }

  /** Queue and provider call. `profile` is fixed here, so a reassignment cannot move it. */
  private async call(
    request: AiGenerateRequest,
    profile: AiProfile,
    outputLimit: number,
    limits: AiLimits,
  ): Promise<AiGenerateResult> {
    let apiKey: string | undefined;
    try {
      apiKey = this.profiles.decryptApiKey(profile);
    } catch {
      await this.record(request, profile, 'unavailable');
      throw unavailable('auth_error');
    }

    let startedAt = 0;
    try {
      const { text, usage } = await this.queue.run(
        {
          profileId: profile.id,
          maxConcurrent: profile.maxConcurrent,
          maxQueued: profile.maxQueued,
          pending: request.isAdmin
            ? undefined
            : {
                key: `${request.campaignId}:${request.userId}`,
                max: limits.maxPendingPerUser,
              },
        },
        () => {
          startedAt = Date.now();
          return this.adapters(profile.type).generate({
            baseUrl: profile.baseUrl,
            apiKey,
            model: profile.model,
            messages: request.messages,
            maxOutputTokens: outputLimit,
            timeoutMs: profile.timeoutMs,
          });
        },
      );
      const latencyMs = Date.now() - startedAt;
      const finalUsage: LlmUsage = usage ?? {
        ...NO_USAGE,
        inputTokens: estimatePromptTokens(request.messages),
        outputTokens: estimateTokens(text),
      };
      const cost = costMicroUsd(finalUsage, profile.prices);
      await this.record(request, profile, 'success', {
        ...finalUsage,
        costMicroUsd: cost,
        latencyMs,
        usageEstimated: !usage,
      });
      return {
        text,
        profileName: profile.name,
        model: profile.model,
        usage: finalUsage,
        costUsd: microToUsd(cost),
        latencyMs,
        usageEstimated: !usage,
      };
    } catch (err) {
      const latencyMs = startedAt ? Date.now() - startedAt : 0;
      throw await this.mapFailure(err, request, profile, latencyMs);
    }
  }

  private async mapFailure(
    err: unknown,
    request: AiGenerateRequest,
    profile: AiProfile,
    latencyMs: number,
  ): Promise<unknown> {
    if (err instanceof AiQueueRefusal) {
      await this.record(request, profile, err.code);
      return refusal(429, { code: err.code });
    }
    const failure =
      err instanceof LlmError
        ? err
        : new LlmError('provider', 'unexpected failure');
    // The cached state may be what let this request through.
    this.availability.invalidate(profile.id);
    this.logger.warn(
      `Provider failure on profile ${profile.id}: ${failure.reason}`,
    );
    if (failure.kind === 'timeout') {
      await this.record(request, profile, 'timeout', { latencyMs });
      return refusal(504, { code: 'ai_timeout' });
    }
    if (failure.kind === 'connection') {
      await this.record(request, profile, 'unavailable', { latencyMs });
      return unavailable('unreachable');
    }
    await this.record(request, profile, 'provider_error', { latencyMs });
    return refusal(502, { code: 'ai_provider_error' });
  }

  private record(
    request: AiGenerateRequest,
    profile: AiProfile,
    outcome: AiOutcome,
    facts: Partial<AiUsageEventInput> = {},
  ) {
    return this.usage.record({
      campaignId: new Types.ObjectId(request.campaignId),
      profileId: profile.id,
      profileName: profile.name,
      model: profile.model,
      task: request.task,
      userId: new Types.ObjectId(request.userId),
      characterId: request.characterId ?? null,
      personalityId: request.personalityId ?? null,
      ...NO_USAGE,
      costMicroUsd: 0,
      latencyMs: 0,
      usageEstimated: false,
      outcome,
      ...facts,
    });
  }
}
