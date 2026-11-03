import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiProfile } from './schemas/ai-profile.schema';
import {
  LLM_ADAPTER_FACTORY,
  LlmAdapterFactory,
  LlmError,
} from './adapters/llm-adapter';
import { decryptSecret } from './ai-crypto';

export const AI_STATES = [
  'unassigned',
  'disabled',
  'budget_exhausted',
  'available',
  'starting',
  'auth_error',
  'unreachable',
] as const;
export type AiState = (typeof AI_STATES)[number];

export type AiProbeState = Extract<
  AiState,
  'available' | 'starting' | 'auth_error' | 'unreachable'
>;

export interface AiProbeResult {
  state: AiProbeState;
  latencyMs: number;
  modelFound: boolean;
  reason?: string;
}

const CACHE_TTL_MS = 30_000;
/** A switched-off machine must not hold the page for a whole generation timeout. */
const PROBE_TIMEOUT_MS = 5_000;

/**
 * Only the outcomes the specs name have a state of their own. Any other status
 * means the endpoint cannot serve this profile, which reads as `unreachable`.
 */
export function stateFromError(err: LlmError): AiProbeState {
  if (err.status === 503) return 'starting';
  if (err.status === 401 || err.status === 403) return 'auth_error';
  return 'unreachable';
}

@Injectable()
export class AiAvailabilityService {
  private readonly cache = new Map<
    string,
    { result: AiProbeResult; expiresAt: number }
  >();
  private readonly inFlight = new Map<string, Promise<AiProbeResult>>();

  constructor(
    @Inject(LLM_ADAPTER_FACTORY)
    private readonly adapters: LlmAdapterFactory,
    private readonly config: ConfigService,
  ) {}

  /** Cached for 30 seconds, and concurrent reads share one call. Never rejects. */
  probe(profile: AiProfile): Promise<AiProbeResult> {
    const cached = this.cache.get(profile.id);
    if (cached && cached.expiresAt > Date.now()) {
      return Promise.resolve(cached.result);
    }
    const running = this.inFlight.get(profile.id);
    if (running) return running;

    const started: Promise<AiProbeResult> = this.call(profile).then(
      (result) => {
        // An invalidation during the call made this result stale: don't keep it.
        if (this.inFlight.get(profile.id) === started) {
          this.inFlight.delete(profile.id);
          this.remember(profile.id, result);
        }
        return result;
      },
    );
    this.inFlight.set(profile.id, started);
    return started;
  }

  /** The connection test: always a fresh call, whose result also updates the cache. */
  async test(profile: AiProfile): Promise<AiProbeResult> {
    this.invalidate(profile.id);
    return this.probe(profile);
  }

  invalidate(profileId: string) {
    this.cache.delete(profileId);
    this.inFlight.delete(profileId);
  }

  private remember(profileId: string, result: AiProbeResult) {
    this.cache.set(profileId, {
      result,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });
  }

  private async call(profile: AiProfile): Promise<AiProbeResult> {
    const start = Date.now();
    let apiKey: string | undefined;
    try {
      apiKey = profile.encryptedApiKey
        ? decryptSecret(
            profile.encryptedApiKey,
            this.config.get<string>('ai.secretsKey'),
          )
        : undefined;
    } catch {
      return {
        state: 'auth_error',
        latencyMs: 0,
        modelFound: false,
        reason: 'stored key cannot be decrypted',
      };
    }
    try {
      const models = await this.adapters(profile.type).listModels({
        baseUrl: profile.baseUrl,
        apiKey,
        timeoutMs: Math.min(profile.timeoutMs, PROBE_TIMEOUT_MS),
      });
      return {
        state: 'available',
        latencyMs: Date.now() - start,
        modelFound: models.includes(profile.model),
      };
    } catch (err) {
      const failure =
        err instanceof LlmError
          ? err
          : new LlmError('connection', 'connection failed');
      return {
        state: stateFromError(failure),
        latencyMs: Date.now() - start,
        modelFound: false,
        reason: failure.reason,
      };
    }
  }
}
