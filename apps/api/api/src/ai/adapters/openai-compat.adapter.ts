import {
  LlmAdapter,
  LlmConnection,
  LlmError,
  LlmGenerateRequest,
  LlmGenerateResult,
  LlmListModelsRequest,
  LlmUsage,
} from './llm-adapter';
import { isCount, joinUrl, parseModelIds, requestJson } from './http-json';

function headers({ apiKey }: LlmConnection): Record<string, string> {
  return {
    'content-type': 'application/json',
    ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
  };
}

function requireBaseUrl({ baseUrl }: LlmConnection): string {
  if (!baseUrl) throw new LlmError('connection', 'missing base URL');
  return baseUrl;
}

/** `prompt_tokens` includes cached tokens here, so they are taken out of input. */
function parseUsage(payload: unknown): LlmUsage | null {
  const usage = (
    payload as {
      usage?: {
        prompt_tokens?: unknown;
        completion_tokens?: unknown;
        prompt_tokens_details?: { cached_tokens?: unknown };
      };
    }
  )?.usage;
  if (!isCount(usage?.prompt_tokens) || !isCount(usage?.completion_tokens)) {
    return null;
  }
  const cached = usage.prompt_tokens_details?.cached_tokens;
  const cacheReadTokens = isCount(cached)
    ? Math.min(cached, usage.prompt_tokens)
    : 0;
  return {
    inputTokens: usage.prompt_tokens - cacheReadTokens,
    outputTokens: usage.completion_tokens,
    cacheReadTokens,
    cacheWriteTokens: 0,
  };
}

/** Unsloth/`llama-server`, Ollama, LM Studio and paid compatible services. */
export class OpenAiCompatAdapter implements LlmAdapter {
  async generate(request: LlmGenerateRequest): Promise<LlmGenerateResult> {
    const payload = await requestJson({
      url: joinUrl(requireBaseUrl(request), '/chat/completions'),
      method: 'POST',
      headers: headers(request),
      body: {
        model: request.model,
        messages: request.messages,
        max_tokens: request.maxOutputTokens,
        stream: false,
      },
      timeoutMs: request.timeoutMs,
    });
    const text = (
      payload as { choices?: { message?: { content?: unknown } }[] }
    )?.choices?.[0]?.message?.content;
    if (typeof text !== 'string') {
      throw new LlmError('provider', 'invalid response');
    }
    return { text, usage: parseUsage(payload) };
  }

  async listModels(request: LlmListModelsRequest): Promise<string[]> {
    return parseModelIds(
      await requestJson({
        url: joinUrl(requireBaseUrl(request), '/models'),
        method: 'GET',
        headers: headers(request),
        timeoutMs: request.timeoutMs,
      }),
    );
  }
}
