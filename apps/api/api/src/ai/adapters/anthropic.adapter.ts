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

const DEFAULT_BASE_URL = 'https://api.anthropic.com/v1';
const API_VERSION = '2023-06-01';

function headers({ apiKey }: LlmConnection): Record<string, string> {
  return {
    'content-type': 'application/json',
    'anthropic-version': API_VERSION,
    ...(apiKey ? { 'x-api-key': apiKey } : {}),
  };
}

/** `input_tokens` already excludes cached tokens on this API. */
function parseUsage(payload: unknown): LlmUsage | null {
  const usage = (
    payload as {
      usage?: {
        input_tokens?: unknown;
        output_tokens?: unknown;
        cache_read_input_tokens?: unknown;
        cache_creation_input_tokens?: unknown;
      };
    }
  )?.usage;
  if (!isCount(usage?.input_tokens) || !isCount(usage?.output_tokens)) {
    return null;
  }
  const { cache_read_input_tokens: read, cache_creation_input_tokens: write } =
    usage;
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: isCount(read) ? read : 0,
    cacheWriteTokens: isCount(write) ? write : 0,
  };
}

export class AnthropicAdapter implements LlmAdapter {
  async generate(request: LlmGenerateRequest): Promise<LlmGenerateResult> {
    // This API takes the system prompt beside the messages, not among them.
    const system = request.messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n');
    const payload = await requestJson({
      url: joinUrl(request.baseUrl || DEFAULT_BASE_URL, '/messages'),
      method: 'POST',
      headers: headers(request),
      body: {
        model: request.model,
        max_tokens: request.maxOutputTokens,
        ...(system ? { system } : {}),
        messages: request.messages.filter((m) => m.role !== 'system'),
      },
      timeoutMs: request.timeoutMs,
    });
    const content = (payload as { content?: unknown })?.content;
    if (!Array.isArray(content)) {
      throw new LlmError('provider', 'invalid response');
    }
    const text = content
      .map((block: { type?: unknown; text?: unknown }) =>
        block?.type === 'text' && typeof block.text === 'string'
          ? block.text
          : '',
      )
      .join('');
    return { text, usage: parseUsage(payload) };
  }

  async listModels(request: LlmListModelsRequest): Promise<string[]> {
    return parseModelIds(
      await requestJson({
        url: joinUrl(request.baseUrl || DEFAULT_BASE_URL, '/models?limit=1000'),
        method: 'GET',
        headers: headers(request),
        timeoutMs: request.timeoutMs,
      }),
    );
  }
}
