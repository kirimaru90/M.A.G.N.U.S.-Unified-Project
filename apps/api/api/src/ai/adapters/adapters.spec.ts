import * as http from 'http';
import { AddressInfo } from 'net';
import { AnthropicAdapter } from './anthropic.adapter';
import { LlmError } from './llm-adapter';
import { OpenAiCompatAdapter } from './openai-compat.adapter';

type Handler = (
  req: http.IncomingMessage,
  body: string,
  res: http.ServerResponse,
) => void;

const SECRET = 'sk-supersecret';
const MESSAGES = [
  { role: 'system' as const, content: 'Sei il Master' },
  { role: 'user' as const, content: 'Di ciao' },
];

function json(res: http.ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(payload));
}

async function failure(promise: Promise<unknown>): Promise<LlmError> {
  const err = await promise.then(
    () => {
      throw new Error('expected a failure');
    },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LlmError);
  return err as LlmError;
}

describe('LLM adapters', () => {
  let server: http.Server;
  let baseUrl: string;
  let handler: Handler;
  let requests: {
    url: string;
    headers: http.IncomingHttpHeaders;
    body: string;
  }[];

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        requests.push({ url: req.url ?? '', headers: req.headers, body });
        handler(req, body, res);
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    requests = [];
  });

  describe.each([
    ['openai-compat', () => new OpenAiCompatAdapter()],
    ['anthropic', () => new AnthropicAdapter()],
  ])('%s: behaviour shared by both', (_name, make) => {
    const adapter = make();
    const generate = (overrides = {}) =>
      adapter.generate({
        baseUrl,
        apiKey: SECRET,
        model: 'm',
        messages: MESSAGES,
        maxOutputTokens: 10,
        timeoutMs: 2000,
        ...overrides,
      });

    it('lists model ids', async () => {
      handler = (_req, _body, res) =>
        json(res, 200, { data: [{ id: 'a' }, { id: 'b' }, { nope: 1 }] });
      await expect(
        adapter.listModels({ baseUrl, timeoutMs: 2000 }),
      ).resolves.toEqual(['a', 'b']);
      expect(requests[0].url).toMatch(/^\/v1\/models/);
    });

    it('accepts a base URL with a trailing slash', async () => {
      handler = (_req, _body, res) => json(res, 200, { data: [] });
      await adapter.listModels({ baseUrl: `${baseUrl}/`, timeoutMs: 2000 });
      expect(requests[0].url).toMatch(/^\/v1\/models/);
    });

    it('treats an unexpected listing as no models', async () => {
      handler = (_req, _body, res) => json(res, 200, { models: [] });
      await expect(
        adapter.listModels({ baseUrl, timeoutMs: 2000 }),
      ).resolves.toEqual([]);
    });

    it.each([401, 403, 500, 503])(
      'reduces an HTTP %i to its status, hiding the body',
      async (status) => {
        handler = (_req, _body, res) =>
          json(res, status, { error: `bad key ${SECRET}: Di ciao` });
        const err = await failure(generate());
        expect(err.kind).toBe('provider');
        expect(err.status).toBe(status);
        expect(err.reason).toBe(`HTTP ${status}`);
        expect(`${err.message} ${err.stack}`).not.toContain(SECRET);
        expect(`${err.message} ${err.stack}`).not.toContain('Di ciao');
      },
    );

    it('does not follow a redirect, so the key stays on its host', async () => {
      let followed = false;
      handler = (req, _body, res) => {
        if (req.url?.startsWith('/elsewhere')) {
          followed = true;
          json(res, 200, {});
          return;
        }
        res.statusCode = 307;
        res.setHeader('location', `${baseUrl.replace('/v1', '')}/elsewhere`);
        res.end();
      };
      const err = await failure(generate());
      expect(err).toMatchObject({ kind: 'provider', status: 307 });
      expect(followed).toBe(false);
    });

    it('honours timeoutMs on a server that never answers', async () => {
      handler = () => undefined;
      const err = await failure(generate({ timeoutMs: 50 }));
      expect(err).toMatchObject({ kind: 'timeout', reason: 'timeout' });
    });

    it('honours timeoutMs on a body that never ends', async () => {
      handler = (_req, _body, res) => {
        res.setHeader('content-type', 'application/json');
        res.write('{"a":');
      };
      const err = await failure(generate({ timeoutMs: 50 }));
      expect(err.kind).toBe('timeout');
    });

    it('reports a closed port as a connection failure', async () => {
      const closed = http.createServer();
      await new Promise<void>((resolve) =>
        closed.listen(0, '127.0.0.1', resolve),
      );
      const { port } = closed.address() as AddressInfo;
      await new Promise((resolve) => closed.close(resolve));
      const err = await failure(
        generate({ baseUrl: `http://127.0.0.1:${port}/v1` }),
      );
      expect(err).toMatchObject({ kind: 'connection', reason: 'ECONNREFUSED' });
    });

    it('reports a non-JSON body as a provider failure', async () => {
      handler = (_req, _body, res) => {
        res.end(`<html>${SECRET}</html>`);
      };
      const err = await failure(generate());
      expect(err).toMatchObject({
        kind: 'provider',
        reason: 'invalid response',
      });
    });

    it('reports a JSON body of the wrong shape as a provider failure', async () => {
      handler = (_req, _body, res) => json(res, 200, { unexpected: true });
      const err = await failure(generate());
      expect(err).toMatchObject({
        kind: 'provider',
        reason: 'invalid response',
      });
    });
  });

  describe('openai-compat', () => {
    const adapter = new OpenAiCompatAdapter();
    const reply = (usage: unknown) => ({
      choices: [{ message: { role: 'assistant', content: 'ciao' } }],
      ...(usage ? { usage } : {}),
    });
    const generate = (apiKey?: string) =>
      adapter.generate({
        baseUrl,
        apiKey,
        model: 'gemma',
        messages: MESSAGES,
        maxOutputTokens: 10,
        timeoutMs: 2000,
      });

    it('sends the request the protocol expects', async () => {
      handler = (_req, _body, res) => json(res, 200, reply(null));
      await generate(SECRET);
      expect(requests[0].url).toBe('/v1/chat/completions');
      expect(requests[0].headers.authorization).toBe(`Bearer ${SECRET}`);
      expect(JSON.parse(requests[0].body)).toEqual({
        model: 'gemma',
        messages: MESSAGES,
        max_tokens: 10,
        stream: false,
      });
    });

    it('sends no authorization without a key', async () => {
      handler = (_req, _body, res) => json(res, 200, reply(null));
      await generate();
      expect(requests[0].headers.authorization).toBeUndefined();
    });

    it('takes cached tokens out of input', async () => {
      handler = (_req, _body, res) =>
        json(
          res,
          200,
          reply({
            prompt_tokens: 100,
            completion_tokens: 5,
            prompt_tokens_details: { cached_tokens: 40 },
          }),
        );
      await expect(generate()).resolves.toEqual({
        text: 'ciao',
        usage: {
          inputTokens: 60,
          outputTokens: 5,
          cacheReadTokens: 40,
          cacheWriteTokens: 0,
        },
      });
    });

    it('gives null usage when the provider reports none', async () => {
      handler = (_req, _body, res) => json(res, 200, reply(null));
      await expect(generate()).resolves.toEqual({ text: 'ciao', usage: null });
    });

    it('gives null usage when it is incomplete', async () => {
      handler = (_req, _body, res) =>
        json(res, 200, reply({ prompt_tokens: 100 }));
      await expect(generate()).resolves.toMatchObject({ usage: null });
    });

    it('fails as a connection problem with no base URL', async () => {
      const err = await failure(
        adapter.listModels({ baseUrl: null, timeoutMs: 100 }),
      );
      expect(err.kind).toBe('connection');
    });
  });

  describe('anthropic', () => {
    const adapter = new AnthropicAdapter();
    const generate = (messages = MESSAGES) =>
      adapter.generate({
        baseUrl,
        apiKey: SECRET,
        model: 'claude',
        messages,
        maxOutputTokens: 10,
        timeoutMs: 2000,
      });

    it('sends the request the protocol expects, with system apart', async () => {
      handler = (_req, _body, res) => json(res, 200, { content: [] });
      await generate();
      expect(requests[0].url).toBe('/v1/messages');
      expect(requests[0].headers['x-api-key']).toBe(SECRET);
      expect(requests[0].headers['anthropic-version']).toBe('2023-06-01');
      expect(JSON.parse(requests[0].body)).toEqual({
        model: 'claude',
        max_tokens: 10,
        system: 'Sei il Master',
        messages: [{ role: 'user', content: 'Di ciao' }],
      });
    });

    it('omits system when there is none', async () => {
      handler = (_req, _body, res) => json(res, 200, { content: [] });
      await generate([{ role: 'user', content: 'x' }]);
      expect(JSON.parse(requests[0].body)).not.toHaveProperty('system');
    });

    it('joins text blocks, ignoring others', async () => {
      handler = (_req, _body, res) =>
        json(res, 200, {
          content: [
            { type: 'text', text: 'ci' },
            { type: 'thinking', thinking: 'hmm' },
            { type: 'text', text: 'ao' },
          ],
        });
      await expect(generate()).resolves.toEqual({ text: 'ciao', usage: null });
    });

    it('reads input as already excluding cached tokens', async () => {
      handler = (_req, _body, res) =>
        json(res, 200, {
          content: [],
          usage: {
            input_tokens: 60,
            output_tokens: 5,
            cache_read_input_tokens: 40,
            cache_creation_input_tokens: 7,
          },
        });
      await expect(generate()).resolves.toMatchObject({
        usage: {
          inputTokens: 60,
          outputTokens: 5,
          cacheReadTokens: 40,
          cacheWriteTokens: 7,
        },
      });
    });

    it('defaults cache counts to zero', async () => {
      handler = (_req, _body, res) =>
        json(res, 200, {
          content: [],
          usage: { input_tokens: 1, output_tokens: 2 },
        });
      await expect(generate()).resolves.toMatchObject({
        usage: { cacheReadTokens: 0, cacheWriteTokens: 0 },
      });
    });
  });
});
