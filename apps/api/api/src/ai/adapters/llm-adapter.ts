import { AiProfileType } from '../schemas/ai-profile.schema';

export type LlmRole = 'system' | 'user' | 'assistant';

export interface LlmMessage {
  role: LlmRole;
  content: string;
}

export interface LlmConnection {
  baseUrl?: string | null;
  apiKey?: string;
}

export interface LlmGenerateRequest extends LlmConnection {
  model: string;
  messages: LlmMessage[];
  maxOutputTokens: number;
  timeoutMs: number;
}

/** `inputTokens` excludes cached tokens, whatever the provider's convention. */
export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface LlmGenerateResult {
  text: string;
  /** Null when the provider reported none: the gateway estimates and flags it. */
  usage: LlmUsage | null;
}

export type LlmListModelsRequest = LlmConnection & { timeoutMs: number };

export type LlmErrorKind = 'connection' | 'timeout' | 'provider';

/**
 * The only error an adapter throws. It holds a status and a short reason built
 * by the adapter, never the provider's own text, which could echo credentials
 * or prompts into logs and responses.
 */
export class LlmError extends Error {
  constructor(
    readonly kind: LlmErrorKind,
    readonly reason: string,
    readonly status?: number,
  ) {
    super(reason);
    this.name = 'LlmError';
  }
}

export interface LlmAdapter {
  generate(request: LlmGenerateRequest): Promise<LlmGenerateResult>;
  /** Spends no tokens. Resolves with the model ids; throws `LlmError` otherwise. */
  listModels(request: LlmListModelsRequest): Promise<string[]>;
}

/** Injection token for the source of adapters; unit specs provide a fake one. */
export const LLM_ADAPTER_FACTORY = Symbol('LLM_ADAPTER_FACTORY');

export type LlmAdapterFactory = (type: AiProfileType) => LlmAdapter;
