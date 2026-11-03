import { LlmError } from './llm-adapter';

interface HttpJsonRequest {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: unknown;
  timeoutMs: number;
}

/** A system error code such as ECONNREFUSED; anything else is not repeated. */
function networkReason(err: unknown): string {
  const code = (err as { cause?: { code?: unknown } })?.cause?.code;
  return typeof code === 'string' && /^[A-Z_]+$/.test(code)
    ? code
    : 'connection failed';
}

/**
 * The single HTTP path to a provider. Redirects are refused, so a key is never
 * forwarded to another host, and every failure becomes a sanitised `LlmError`.
 * The timeout also covers reading the response body.
 */
export async function requestJson(request: HttpJsonRequest): Promise<unknown> {
  const signal = AbortSignal.timeout(request.timeoutMs);
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body:
        request.body === undefined ? undefined : JSON.stringify(request.body),
      redirect: 'manual',
      signal,
    });
    if (!response.ok) {
      // The body is discarded unread: it may echo the prompt or the key.
      await response.body?.cancel().catch(() => undefined);
      throw new LlmError(
        'provider',
        `HTTP ${response.status}`,
        response.status,
      );
    }
    return await response.json();
  } catch (err) {
    if (err instanceof LlmError) throw err;
    if (signal.aborted) throw new LlmError('timeout', 'timeout');
    if ((err as Error)?.name === 'SyntaxError') {
      throw new LlmError('provider', 'invalid response');
    }
    throw new LlmError('connection', networkReason(err));
  }
}

/** Joins a configured base URL, with or without a trailing slash, to a path. */
export function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${path}`;
}

/** Model ids from the `{ data: [{ id }] }` shape both provider families use. */
export function parseModelIds(payload: unknown): string[] {
  const data = (payload as { data?: unknown })?.data;
  if (!Array.isArray(data)) return [];
  return data
    .map((entry) => (entry as { id?: unknown })?.id)
    .filter((id): id is string => typeof id === 'string');
}

export function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
