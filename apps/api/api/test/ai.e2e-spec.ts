import * as http from 'http';
import { AddressInfo } from 'net';
import { Test } from '@nestjs/testing';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule, getModelToken } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import * as bcrypt from 'bcrypt';
import {
  createTestApp,
  startMongoMemoryServer,
  stopMongoMemoryServer,
  mongooseTestModule,
} from './test-helpers';
import { AuthModule } from '../src/auth/auth.module';
import { UsersModule } from '../src/users/users.module';
import { CampaignsModule } from '../src/campaigns/campaigns.module';
import { AiModule } from '../src/ai/ai.module';
import { AiGatewayService } from '../src/ai/ai-gateway.service';
import { User, UserSchema } from '../src/users/schemas/user.schema';
import {
  Campaign,
  CampaignSchema,
} from '../src/campaigns/schemas/campaign.schema';
import {
  AiProfile,
  AiProfileSchema,
} from '../src/ai/schemas/ai-profile.schema';
import {
  AiUsageEvent,
  AiUsageEventSchema,
} from '../src/ai/schemas/ai-usage-event.schema';
import configuration from '../src/config/configuration';

const API_KEY = 'sk-abcdefghijkl1234';
const CHEAP = { input: 3, output: 15 };

interface StubBehaviour {
  modelsStatus: number;
  models: string[];
  chatStatus: number;
  chatHangs: boolean;
  usage: unknown;
}

/**
 * Speaks the OpenAI-compatible protocol. Each `/<source>/v1` prefix is a
 * separate server as far as the API can tell, with its own behaviour and log.
 */
class StubProvider {
  private server: http.Server;
  private port = 0;
  private behaviours = new Map<string, StubBehaviour>();
  calls: {
    source: string;
    path: string;
    authorization?: string;
    body: string;
  }[] = [];

  async start() {
    this.server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => this.handle(req, res, body));
    });
    await new Promise<void>((resolve) =>
      this.server.listen(0, '127.0.0.1', resolve),
    );
    this.port = (this.server.address() as AddressInfo).port;
  }

  async stop() {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  url(source: string) {
    return `http://127.0.0.1:${this.port}/${source}/v1`;
  }

  /** Behaviour of a source, mutable by a test. */
  behaviour(source: string): StubBehaviour {
    let behaviour = this.behaviours.get(source);
    if (!behaviour) {
      behaviour = {
        modelsStatus: 200,
        models: ['gemma'],
        chatStatus: 200,
        chatHangs: false,
        usage: { prompt_tokens: 1000, completion_tokens: 200 },
      };
      this.behaviours.set(source, behaviour);
    }
    return behaviour;
  }

  chatCalls(source: string) {
    return this.calls.filter(
      (c) => c.source === source && c.path === '/chat/completions',
    );
  }

  private handle(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    body: string,
  ) {
    const [, source, , ...rest] = (req.url ?? '').split('/');
    const path = `/${rest.join('/')}`;
    const behaviour = this.behaviour(source);
    this.calls.push({
      source,
      path,
      authorization: req.headers.authorization,
      body,
    });
    const send = (status: number, payload: unknown) => {
      res.statusCode = status;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(payload));
    };
    if (path === '/models') {
      send(behaviour.modelsStatus, {
        data: behaviour.models.map((id) => ({ id })),
      });
    } else if (behaviour.chatHangs) {
      return;
    } else if (behaviour.chatStatus !== 200) {
      send(behaviour.chatStatus, { error: `leak ${API_KEY}` });
    } else {
      send(200, {
        choices: [{ message: { role: 'assistant', content: `da ${source}` } }],
        ...(behaviour.usage ? { usage: behaviour.usage } : {}),
      });
    }
  }
}

describe('AiModule (e2e)', () => {
  let app: NestFastifyApplication;
  let campaignModel: Model<Campaign>;
  let eventModel: Model<AiUsageEvent>;
  let profileModel: Model<AiProfile>;
  let gateway: AiGatewayService;
  let adminToken: string;
  let adminId: string;
  let playerToken: string;
  let playerId: string;
  const stub = new StubProvider();
  let sequence = 0;

  beforeAll(async () => {
    await stub.start();
    const uri = await startMongoMemoryServer();
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
        mongooseTestModule(uri),
        MongooseModule.forFeature([
          { name: User.name, schema: UserSchema },
          { name: Campaign.name, schema: CampaignSchema },
          { name: AiProfile.name, schema: AiProfileSchema },
          { name: AiUsageEvent.name, schema: AiUsageEventSchema },
        ]),
        AuthModule,
        UsersModule,
        CampaignsModule,
        AiModule,
      ],
    }).compile();

    app = await createTestApp(module);
    campaignModel = module.get(getModelToken(Campaign.name));
    eventModel = module.get(getModelToken(AiUsageEvent.name));
    profileModel = module.get(getModelToken(AiProfile.name));
    await profileModel.init();
    gateway = module.get(AiGatewayService);

    const userModel: Model<User> = module.get(getModelToken(User.name));
    const hash = await bcrypt.hash('pass', 4);
    const admin = await userModel.create({
      username: 'admin',
      passwordHash: hash,
      role: 'admin',
    });
    const player = await userModel.create({
      username: 'player',
      passwordHash: hash,
      role: 'player',
    });
    adminId = String(admin._id);
    playerId = String(player._id);
    adminToken = await login('admin');
    playerToken = await login('player');
  });

  afterAll(async () => {
    await app.close();
    await stopMongoMemoryServer();
    await stub.stop();
  });

  async function login(username: string): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { username, password: 'pass' },
    });
    return (JSON.parse(res.body) as { accessToken: string }).accessToken;
  }

  function call(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
    token: string | null = adminToken,
  ) {
    return app.inject({
      method,
      url,
      ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
      ...(payload ? { payload: payload as Record<string, unknown> } : {}),
    });
  }

  const unique = (prefix: string) => `${prefix}-${++sequence}`;

  /** A profile on its own stub source, so cached probes never cross tests. */
  async function createProfile(overrides: Record<string, unknown> = {}) {
    const source = unique('src');
    const res = await call('POST', '/ai/profiles', {
      name: unique('Profilo'),
      type: 'openai-compat',
      baseUrl: stub.url(source),
      model: 'gemma',
      contextTokens: 16384,
      maxOutputTokens: 1024,
      ...overrides,
    });
    expect(res.statusCode).toBe(201);
    const profile = JSON.parse(res.body) as { id: string; name: string };
    return { ...profile, source };
  }

  async function createCampaign(players: string[] = []) {
    const campaign = await campaignModel.create({
      name: unique('Campagna'),
      isActive: true,
      isPublic: false,
      players: players.map((id) => new Types.ObjectId(id)),
    });
    return String(campaign._id);
  }

  const link = (campaignId: string, profileId: string) =>
    call('PUT', `/campaigns/${campaignId}/ai/config/profiles/${profileId}`);

  const assign = (
    campaignId: string,
    assignments: Record<string, string | null>,
  ) =>
    call(
      'PATCH',
      `/campaigns/${campaignId}/ai/config/assignments`,
      assignments,
    );

  const trial = (campaignId: string, prompt = "Di' ciao", task = 'assistant') =>
    call('POST', `/campaigns/${campaignId}/ai/trial`, { task, prompt });

  /** A campaign whose `assistant` task runs on a new profile. */
  async function wired(overrides: Record<string, unknown> = {}) {
    const profile = await createProfile(overrides);
    const campaignId = await createCampaign([playerId]);
    await link(campaignId, profile.id);
    await assign(campaignId, { assistant: profile.id });
    return { campaignId, profile };
  }

  const taskState = async (campaignId: string, task = 'assistant') => {
    const res = await call('GET', `/campaigns/${campaignId}/ai/availability`);
    expect(res.statusCode).toBe(200);
    const { tasks } = JSON.parse(res.body) as {
      tasks: { task: string; state: string }[];
    };
    return tasks.find((t) => t.task === task)?.state;
  };

  /** A base URL nobody listens on. */
  async function closedUrl() {
    const server = http.createServer();
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const { port } = server.address() as AddressInfo;
    await new Promise((resolve) => server.close(resolve));
    return `http://127.0.0.1:${port}/v1`;
  }

  describe('profile registry', () => {
    it('creates a local profile with its defaults', async () => {
      const res = await call('POST', '/ai/profiles', {
        name: 'GPU casa',
        type: 'openai-compat',
        baseUrl: 'http://100.64.0.2:8080/v1',
        model: 'gemma',
        contextTokens: 16384,
        maxOutputTokens: 1024,
      });
      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body) as Record<string, unknown>;
      expect(body).toMatchObject({
        prices: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        maxConcurrent: 1,
        isEnabled: true,
        monthlyCapUsd: null,
        hasApiKey: false,
      });
      expect(body).not.toHaveProperty('_id');
      expect(body).not.toHaveProperty('__v');
    });

    it.each([
      ['no baseUrl for openai-compat', { baseUrl: undefined }],
      ['an unknown type', { type: 'fake' }],
      ['a non-http URL', { baseUrl: 'file:///etc/passwd' }],
      ['a URL holding credentials', { baseUrl: 'http://a:b@localhost/v1' }],
      ['a blank name', { name: '   ' }],
      ['a blank model', { model: ' ' }],
      ['output not below context', { maxOutputTokens: 16384 }],
      ['a negative price', { prices: { input: -1 } }],
      ['zero concurrency', { maxConcurrent: 0 }],
      ['an empty key', { apiKey: '' }],
    ])('answers 400 on %s', async (_label, overrides) => {
      const res = await call('POST', '/ai/profiles', {
        name: unique('Rifiutato'),
        type: 'openai-compat',
        baseUrl: 'http://localhost:8080/v1',
        model: 'gemma',
        contextTokens: 16384,
        maxOutputTokens: 1024,
        ...overrides,
      });
      expect(res.statusCode).toBe(400);
    });

    it.each([
      'http://100.64.0.2:8080/v1',
      'http://localhost:8080/v1',
      'http://gpu-casa:8080/v1',
      'https://api.example.com/v1',
    ])('accepts the base URL %s', async (baseUrl) => {
      const res = await call('POST', '/ai/profiles', {
        name: unique('Url'),
        type: 'openai-compat',
        baseUrl,
        model: 'gemma',
        contextTokens: 16384,
        maxOutputTokens: 1024,
      });
      expect(res.statusCode).toBe(201);
    });

    it('allows an anthropic profile with no baseUrl', async () => {
      const res = await call('POST', '/ai/profiles', {
        name: unique('Claude'),
        type: 'anthropic',
        model: 'claude-x',
        contextTokens: 16384,
        maxOutputTokens: 1024,
      });
      expect(res.statusCode).toBe(201);
    });

    it('answers 409 on a duplicate name', async () => {
      const { name } = await createProfile();
      const res = await call('POST', '/ai/profiles', {
        name,
        type: 'openai-compat',
        baseUrl: 'http://localhost/v1',
        model: 'gemma',
        contextTokens: 100,
        maxOutputTokens: 10,
      });
      expect(res.statusCode).toBe(409);
    });

    it('reads, lists, updates and answers 404', async () => {
      const { id } = await createProfile();
      expect((await call('GET', `/ai/profiles/${id}`)).statusCode).toBe(200);
      const list = JSON.parse((await call('GET', '/ai/profiles')).body) as {
        id: string;
      }[];
      expect(list.some((p) => p.id === id)).toBe(true);
      const patched = await call('PATCH', `/ai/profiles/${id}`, {
        isEnabled: false,
      });
      expect(JSON.parse(patched.body)).toMatchObject({
        isEnabled: false,
        model: 'gemma',
      });
      expect((await call('GET', '/ai/profiles/nope')).statusCode).toBe(404);
      expect(
        (await call('PATCH', '/ai/profiles/nope', { name: 'x' })).statusCode,
      ).toBe(404);
    });

    it('rejects a null on a non-nullable field', async () => {
      const { id } = await createProfile();
      const res = await call('PATCH', `/ai/profiles/${id}`, { model: null });
      expect(res.statusCode).toBe(400);
    });

    it('deletes an unlinked profile', async () => {
      const { id } = await createProfile();
      expect((await call('DELETE', `/ai/profiles/${id}`)).statusCode).toBe(204);
      expect((await call('GET', `/ai/profiles/${id}`)).statusCode).toBe(404);
    });

    it('refuses to delete a linked profile, naming the campaign', async () => {
      const { id } = await createProfile();
      const campaignId = await createCampaign();
      await link(campaignId, id);
      const res = await call('DELETE', `/ai/profiles/${id}`);
      expect(res.statusCode).toBe(409);
      expect(JSON.parse(res.body)).toMatchObject({
        campaigns: [{ id: campaignId, name: expect.any(String) as string }],
      });
      expect((await call('GET', `/ai/profiles/${id}`)).statusCode).toBe(200);
    });

    it('stops blocking the deletion once the campaign is deleted', async () => {
      const { id } = await createProfile();
      const campaignId = await createCampaign();
      await link(campaignId, id);
      expect(
        (await call('DELETE', `/campaigns/${campaignId}`)).statusCode,
      ).toBe(204);
      expect((await call('DELETE', `/ai/profiles/${id}`)).statusCode).toBe(204);
    });
  });

  describe('key secrecy', () => {
    it('never returns the key or its ciphertext', async () => {
      const { id } = await createProfile({ apiKey: API_KEY });
      const raw = await profileModel.collection.findOne({ id });
      const ciphertext = raw?.encryptedApiKey as string;
      expect(ciphertext).toEqual(expect.any(String) as string);
      expect(JSON.stringify(raw)).not.toContain(API_KEY);

      const responses = await Promise.all([
        call('GET', `/ai/profiles/${id}`),
        call('GET', '/ai/profiles'),
        call('PATCH', `/ai/profiles/${id}`, { maxQueued: 3 }),
        call('POST', `/ai/profiles/${id}/test`),
      ]);
      for (const res of responses) {
        expect(res.body).not.toContain(API_KEY);
        expect(res.body).not.toContain(ciphertext);
        expect(res.body).not.toContain('encryptedApiKey');
      }
      expect(JSON.parse(responses[0].body)).toMatchObject({
        hasApiKey: true,
        apiKeyLast4: '1234',
      });
    });

    it('sends the stored key to the provider, after a PATCH without one', async () => {
      const { campaignId, profile } = await wired({ apiKey: API_KEY });
      await call('PATCH', `/ai/profiles/${profile.id}`, { name: unique('N') });
      expect((await trial(campaignId)).statusCode).toBe(200);
      expect(stub.chatCalls(profile.source)[0].authorization).toBe(
        `Bearer ${API_KEY}`,
      );
    });

    it('clears the key on null', async () => {
      const { id } = await createProfile({ apiKey: API_KEY });
      const res = await call('PATCH', `/ai/profiles/${id}`, { apiKey: null });
      expect(JSON.parse(res.body)).toMatchObject({ hasApiKey: false });
      expect(res.body).not.toContain('apiKeyLast4');
    });

    it('keeps the provider error text out of the response', async () => {
      const { campaignId, profile } = await wired({ apiKey: API_KEY });
      stub.behaviour(profile.source).chatStatus = 500;
      const res = await trial(campaignId);
      expect(res.statusCode).toBe(502);
      expect(JSON.parse(res.body)).toEqual({
        statusCode: 502,
        code: 'ai_provider_error',
      });
    });
  });

  describe('guards', () => {
    it('answers 401 to anonymous callers on the registry', async () => {
      const res = await call('GET', '/ai/profiles', undefined, null);
      expect(res.statusCode).toBe(401);
    });

    it.each([
      ['GET', '/ai/profiles'],
      ['POST', '/ai/profiles'],
      ['GET', '/ai/profiles/x'],
      ['PATCH', '/ai/profiles/x'],
      ['DELETE', '/ai/profiles/x'],
      ['POST', '/ai/profiles/x/test'],
      ['GET', '/ai/usage/profiles'],
    ] as const)('answers 403 to a player on %s %s', async (method, url) => {
      const payload = method === 'GET' || method === 'DELETE' ? undefined : {};
      const res = await call(method, url, payload, playerToken);
      expect(res.statusCode).toBe(403);
    });

    it.each([
      ['GET', 'config'],
      ['PUT', 'config/profiles/x'],
      ['DELETE', 'config/profiles/x'],
      ['PATCH', 'config/assignments'],
      ['PATCH', 'config/limits'],
      ['GET', 'availability'],
      ['POST', 'trial'],
      ['GET', 'usage'],
    ] as const)(
      'answers 401 anonymously and 403 to a member player on %s %s',
      async (method, path) => {
        const campaignId = await createCampaign([playerId]);
        const url = `/campaigns/${campaignId}/ai/${path}`;
        const payload =
          method === 'PATCH' || method === 'POST' ? {} : undefined;
        expect((await call(method, url, payload, null)).statusCode).toBe(401);
        expect((await call(method, url, payload, playerToken)).statusCode).toBe(
          403,
        );
      },
    );

    it('answers 404 to a player outside the campaign', async () => {
      const campaignId = await createCampaign();
      const res = await call(
        'GET',
        `/campaigns/${campaignId}/ai/config`,
        undefined,
        playerToken,
      );
      expect(res.statusCode).toBe(404);
    });
  });

  describe('links and assignments', () => {
    it('gives a new campaign nothing, even with profiles around', async () => {
      await createProfile();
      const campaignId = await createCampaign();
      const res = await call('GET', `/campaigns/${campaignId}/ai/config`);
      expect(JSON.parse(res.body)).toEqual({
        linkedProfileIds: [],
        assignments: {},
        limits: {
          requestsPerMinutePerUser: 10,
          tokensPerDayPerUser: 50000,
          maxPendingPerUser: 1,
          monthlyBudgetUsd: 0,
        },
      });
    });

    it('links idempotently, without spreading to another campaign', async () => {
      const { id } = await createProfile();
      const [one, two] = [await createCampaign(), await createCampaign()];
      await link(one, id);
      const again = await link(one, id);
      expect(again.statusCode).toBe(200);
      expect(JSON.parse(again.body)).toMatchObject({ linkedProfileIds: [id] });
      const other = await call('GET', `/campaigns/${two}/ai/config`);
      expect(JSON.parse(other.body)).toMatchObject({ linkedProfileIds: [] });
    });

    it('answers 404 linking an unknown profile', async () => {
      const campaignId = await createCampaign();
      expect((await link(campaignId, 'nope')).statusCode).toBe(404);
    });

    it('unlinks idempotently and removes the assignments', async () => {
      const { campaignId, profile } = await wired();
      const url = `/campaigns/${campaignId}/ai/config/profiles/${profile.id}`;
      expect((await call('DELETE', url)).statusCode).toBe(204);
      expect((await call('DELETE', url)).statusCode).toBe(204);
      const res = await call('GET', `/campaigns/${campaignId}/ai/config`);
      expect(JSON.parse(res.body)).toMatchObject({
        linkedProfileIds: [],
        assignments: {},
      });
    });

    it('rejects an unlinked profile, changing nothing', async () => {
      const { campaignId, profile } = await wired();
      const other = await createProfile();
      const res = await assign(campaignId, { assistant: other.id });
      expect(res.statusCode).toBe(400);
      const config = await call('GET', `/campaigns/${campaignId}/ai/config`);
      expect(JSON.parse(config.body)).toMatchObject({
        assignments: { assistant: profile.id },
      });
    });

    it('rejects an unknown task', async () => {
      const { campaignId, profile } = await wired();
      const res = await assign(campaignId, { oracolo: profile.id });
      expect(res.statusCode).toBe(400);
    });

    it('removes an assignment on null', async () => {
      const { campaignId } = await wired();
      const res = await assign(campaignId, { assistant: null });
      expect(JSON.parse(res.body)).toMatchObject({ assignments: {} });
    });

    it("never lets a campaign use another campaign's profile", async () => {
      const { profile } = await wired();
      const other = await createCampaign();
      expect((await assign(other, { assistant: profile.id })).statusCode).toBe(
        400,
      );
      const res = await trial(other);
      expect(res.statusCode).toBe(503);
      expect(JSON.parse(res.body)).toMatchObject({ state: 'unassigned' });
      expect(stub.chatCalls(profile.source)).toHaveLength(0);
    });
  });

  describe('limits endpoint', () => {
    it('updates the budget alone', async () => {
      const campaignId = await createCampaign();
      const res = await call(
        'PATCH',
        `/campaigns/${campaignId}/ai/config/limits`,
        { monthlyBudgetUsd: 10 },
      );
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toMatchObject({
        limits: { monthlyBudgetUsd: 10, requestsPerMinutePerUser: 10 },
      });
    });

    it.each([
      [{ requestsPerMinutePerUser: 0 }],
      [{ tokensPerDayPerUser: -1 }],
      [{ maxPendingPerUser: 1.5 }],
      [{ monthlyBudgetUsd: -1 }],
      [{ monthlyBudgetUsd: null }],
    ])('answers 400 on %j, changing nothing', async (payload) => {
      const campaignId = await createCampaign();
      const url = `/campaigns/${campaignId}/ai/config`;
      expect((await call('PATCH', `${url}/limits`, payload)).statusCode).toBe(
        400,
      );
      expect(JSON.parse((await call('GET', url)).body)).toMatchObject({
        limits: { monthlyBudgetUsd: 0, requestsPerMinutePerUser: 10 },
      });
    });
  });

  describe('connection test', () => {
    const test = async (id: string) => {
      const res = await call('POST', `/ai/profiles/${id}/test`);
      expect(res.statusCode).toBe(200);
      return JSON.parse(res.body) as Record<string, unknown>;
    };

    it('finds the model, spending nothing and recording nothing', async () => {
      const { id, source } = await createProfile();
      const before = await eventModel.countDocuments();
      await expect(test(id)).resolves.toMatchObject({
        state: 'available',
        modelFound: true,
        latencyMs: expect.any(Number) as number,
      });
      expect(stub.chatCalls(source)).toHaveLength(0);
      expect(await eventModel.countDocuments()).toBe(before);
    });

    it('reports a model not listed', async () => {
      const { id } = await createProfile({ model: 'altro' });
      await expect(test(id)).resolves.toMatchObject({
        state: 'available',
        modelFound: false,
      });
    });

    it.each([
      [401, 'auth_error'],
      [403, 'auth_error'],
      [503, 'starting'],
    ])('maps a %i to %s', async (status, state) => {
      const { id, source } = await createProfile({ apiKey: API_KEY });
      stub.behaviour(source).modelsStatus = status;
      const result = await test(id);
      expect(result).toMatchObject({
        state,
        modelFound: false,
        reason: `HTTP ${status}`,
      });
      expect(JSON.stringify(result)).not.toContain(API_KEY);
    });

    it('treats a machine switched off as a result, not an error', async () => {
      const { id } = await createProfile({ baseUrl: await closedUrl() });
      await expect(test(id)).resolves.toMatchObject({ state: 'unreachable' });
    });

    it('answers 404 on an unknown profile', async () => {
      expect((await call('POST', '/ai/profiles/nope/test')).statusCode).toBe(
        404,
      );
    });
  });

  describe('availability', () => {
    it('reports every task, unassigned by default', async () => {
      const campaignId = await createCampaign();
      const res = await call('GET', `/campaigns/${campaignId}/ai/availability`);
      const { tasks } = JSON.parse(res.body) as {
        tasks: { state: string }[];
      };
      expect(tasks).toHaveLength(6);
      expect(new Set(tasks.map((t) => t.state))).toEqual(
        new Set(['unassigned']),
      );
    });

    it('reports a working task', async () => {
      const { campaignId } = await wired();
      await expect(taskState(campaignId)).resolves.toBe('available');
    });

    it.each([
      [503, 'starting'],
      [401, 'auth_error'],
      [403, 'auth_error'],
    ])('maps a %i on the models endpoint to %s', async (status, state) => {
      const profile = await createProfile();
      stub.behaviour(profile.source).modelsStatus = status;
      const campaignId = await createCampaign();
      await link(campaignId, profile.id);
      await assign(campaignId, { assistant: profile.id });
      await expect(taskState(campaignId)).resolves.toBe(state);
    });

    it('answers 200 with unreachable when the machine is off', async () => {
      const { campaignId } = await wired({ baseUrl: await closedUrl() });
      await expect(taskState(campaignId)).resolves.toBe('unreachable');
    });

    it('reports disabled', async () => {
      const { campaignId } = await wired({ isEnabled: false });
      await expect(taskState(campaignId)).resolves.toBe('disabled');
    });

    it('reports budget_exhausted on a paid profile with no budget', async () => {
      const { campaignId } = await wired({ prices: CHEAP });
      await expect(taskState(campaignId)).resolves.toBe('budget_exhausted');
    });

    it('serves a probe from cache', async () => {
      const { campaignId, profile } = await wired();
      await taskState(campaignId);
      await taskState(campaignId);
      const probes = stub.calls.filter(
        (c) => c.source === profile.source && c.path === '/models',
      );
      expect(probes).toHaveLength(1);
    });

    it('probes again after a connection failure during generation', async () => {
      const { campaignId, profile } = await wired();
      const before = stub.calls.length;
      await taskState(campaignId);
      expect(stub.calls.length).toBe(before + 1);
      // A raw write moves the server without invalidating the cached `available`.
      await profileModel.updateOne(
        { id: profile.id },
        { $set: { baseUrl: await closedUrl() } },
      );
      const res = await trial(campaignId);
      expect(res.statusCode).toBe(503);
      expect(JSON.parse(res.body)).toMatchObject({ state: 'unreachable' });
      await expect(taskState(campaignId)).resolves.toBe('unreachable');
    });

    it('sees a new base URL at once', async () => {
      const { campaignId, profile } = await wired();
      await expect(taskState(campaignId)).resolves.toBe('available');
      await call('PATCH', `/ai/profiles/${profile.id}`, {
        baseUrl: await closedUrl(),
      });
      await expect(taskState(campaignId)).resolves.toBe('unreachable');
    });
  });

  describe('trial generation', () => {
    it('runs end to end, with its event and its report', async () => {
      const { campaignId, profile } = await wired({ prices: CHEAP });
      await call('PATCH', `/campaigns/${campaignId}/ai/config/limits`, {
        monthlyBudgetUsd: 10,
      });

      const res = await trial(campaignId, 'prompt-segreto');
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toEqual({
        text: `da ${profile.source}`,
        profileName: profile.name,
        model: 'gemma',
        usage: {
          inputTokens: 1000,
          outputTokens: 200,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
        costUsd: 0.006,
        latencyMs: expect.any(Number) as number,
        usageEstimated: false,
      });

      const event = await eventModel
        .findOne({ campaignId: new Types.ObjectId(campaignId) })
        .lean();
      expect(event).toMatchObject({
        outcome: 'success',
        task: 'assistant',
        profileId: profile.id,
        profileName: profile.name,
        costMicroUsd: 6000,
      });
      expect(String(event?.userId)).toBe(adminId);
      expect(JSON.stringify(event)).not.toContain('prompt-segreto');
      expect(JSON.stringify(event)).not.toContain(`da ${profile.source}`);

      const usage = await call(
        'GET',
        `/campaigns/${campaignId}/ai/usage?groupBy=user`,
      );
      expect(JSON.parse(usage.body)).toMatchObject({
        groupBy: 'user',
        totals: { requests: 1, inputTokens: 1000, costUsd: 0.006, failed: 0 },
        rows: [{ key: adminId, username: 'admin', requests: 1 }],
        budget: { monthSpendUsd: 0.006, monthlyBudgetUsd: 10 },
      });

      const byProfile = JSON.parse(
        (await call('GET', '/ai/usage/profiles')).body,
      ) as { profileId: string; monthSpendUsd: number }[];
      expect(
        byProfile.find((p) => p.profileId === profile.id)?.monthSpendUsd,
      ).toBe(0.006);
    });

    it('sends the prompt to the provider, with the output capped', async () => {
      const { campaignId, profile } = await wired({
        maxOutputTokens: 50,
      });
      await trial(campaignId, 'Ciao, Mojave');
      const body = JSON.parse(stub.chatCalls(profile.source)[0].body) as {
        messages: unknown;
        max_tokens: number;
      };
      expect(body.messages).toEqual([
        { role: 'user', content: 'Ciao, Mojave' },
      ]);
      expect(body.max_tokens).toBe(50);
    });

    it('estimates and flags missing usage', async () => {
      const { campaignId, profile } = await wired();
      stub.behaviour(profile.source).usage = null;
      const res = await trial(campaignId);
      expect(JSON.parse(res.body)).toMatchObject({ usageEstimated: true });
      const event = await eventModel
        .findOne({ campaignId: new Types.ObjectId(campaignId) })
        .lean();
      expect(event?.usageEstimated).toBe(true);
      expect(event?.inputTokens).toBeGreaterThan(0);
    });

    it('switches source between two trials, with no restart', async () => {
      const { campaignId, profile } = await wired();
      const second = await createProfile();
      await link(campaignId, second.id);

      const first = JSON.parse((await trial(campaignId)).body) as {
        profileName: string;
      };
      expect(first.profileName).toBe(profile.name);

      await assign(campaignId, { assistant: second.id });
      const next = JSON.parse((await trial(campaignId)).body) as {
        profileName: string;
      };
      expect(next.profileName).toBe(second.name);
      expect(stub.chatCalls(profile.source)).toHaveLength(1);
      expect(stub.chatCalls(second.source)).toHaveLength(1);
    });

    it('keeps a price edit away from recorded costs', async () => {
      const { campaignId, profile } = await wired({ prices: CHEAP });
      await call('PATCH', `/campaigns/${campaignId}/ai/config/limits`, {
        monthlyBudgetUsd: 10,
      });
      await trial(campaignId);
      await call('PATCH', `/ai/profiles/${profile.id}`, {
        prices: { input: 300 },
      });
      const event = await eventModel
        .findOne({ campaignId: new Types.ObjectId(campaignId) })
        .lean();
      expect(event?.costMicroUsd).toBe(6000);
    });

    it.each([
      ['an empty prompt', { task: 'assistant', prompt: '' }],
      ['a blank prompt', { task: 'assistant', prompt: '   ' }],
      ['a long prompt', { task: 'assistant', prompt: 'x'.repeat(2001) }],
      ['an unknown task', { task: 'oracolo', prompt: 'x' }],
    ])('answers 400 on %s', async (_label, payload) => {
      const campaignId = await createCampaign();
      const res = await call(
        'POST',
        `/campaigns/${campaignId}/ai/trial`,
        payload,
      );
      expect(res.statusCode).toBe(400);
    });

    it('answers 503 unassigned, and records nothing', async () => {
      const campaignId = await createCampaign();
      const res = await trial(campaignId);
      expect(res.statusCode).toBe(503);
      expect(JSON.parse(res.body)).toMatchObject({
        code: 'ai_unavailable',
        state: 'unassigned',
      });
      expect(
        await eventModel.countDocuments({
          campaignId: new Types.ObjectId(campaignId),
        }),
      ).toBe(0);
    });
  });

  describe('refusals', () => {
    it('refuses over budget: a new campaign cannot spend', async () => {
      const { campaignId, profile } = await wired({ prices: CHEAP });
      const res = await trial(campaignId);
      expect(res.statusCode).toBe(503);
      expect(JSON.parse(res.body)).toMatchObject({
        code: 'ai_unavailable',
        state: 'budget_exhausted',
      });
      expect(stub.chatCalls(profile.source)).toHaveLength(0);
      const usage = await call(
        'GET',
        `/campaigns/${campaignId}/ai/usage?groupBy=task`,
      );
      expect(JSON.parse(usage.body)).toMatchObject({
        totals: { requests: 1, failed: 1, inputTokens: 0, costUsd: 0 },
      });
    });

    it('lets a free profile through on a zero budget', async () => {
      const { campaignId } = await wired();
      expect((await trial(campaignId)).statusCode).toBe(200);
    });

    it('applies a profile cap across campaigns', async () => {
      const { campaignId, profile } = await wired({
        prices: CHEAP,
        monthlyCapUsd: 0.01,
      });
      await call('PATCH', `/campaigns/${campaignId}/ai/config/limits`, {
        monthlyBudgetUsd: 10,
      });
      await eventModel.create({
        campaignId: new Types.ObjectId(),
        profileId: profile.id,
        profileName: profile.name,
        model: 'gemma',
        task: 'assistant',
        userId: new Types.ObjectId(adminId),
        costMicroUsd: 10000,
        outcome: 'success',
      });
      const res = await trial(campaignId);
      expect(JSON.parse(res.body)).toMatchObject({ state: 'budget_exhausted' });
      expect(stub.chatCalls(profile.source)).toHaveLength(0);
    });

    it('refuses a prompt too large for the context', async () => {
      const { campaignId, profile } = await wired({
        contextTokens: 1000,
        maxOutputTokens: 100,
      });
      const res = await trial(campaignId, 'x'.repeat(2000));
      expect(res.statusCode).toBe(200);
      const tight = await wired({ contextTokens: 300, maxOutputTokens: 100 });
      const refused = await trial(tight.campaignId, 'x'.repeat(2000));
      expect(refused.statusCode).toBe(422);
      expect(JSON.parse(refused.body)).toMatchObject({
        code: 'context_exceeded',
        contextTokens: 300,
        estimatedTokens: 767,
      });
      expect(stub.chatCalls(tight.profile.source)).toHaveLength(0);
      expect(stub.chatCalls(profile.source)).toHaveLength(1);
    });

    it('answers 504 when the provider never answers', async () => {
      const { campaignId, profile } = await wired({ timeoutMs: 100 });
      stub.behaviour(profile.source).chatHangs = true;
      const res = await trial(campaignId);
      expect(res.statusCode).toBe(504);
      expect(JSON.parse(res.body)).toMatchObject({ code: 'ai_timeout' });
      const event = await eventModel
        .findOne({ campaignId: new Types.ObjectId(campaignId) })
        .lean();
      expect(event?.outcome).toBe('timeout');
    });

    it('never falls back when the assigned profile is down', async () => {
      const { campaignId, profile } = await wired({
        baseUrl: await closedUrl(),
      });
      const paid = await createProfile({ prices: CHEAP });
      await link(campaignId, paid.id);
      await call('PATCH', `/campaigns/${campaignId}/ai/config/limits`, {
        monthlyBudgetUsd: 100,
      });
      const res = await trial(campaignId);
      expect(res.statusCode).toBe(503);
      expect(JSON.parse(res.body)).toMatchObject({
        code: 'ai_unavailable',
        state: 'unreachable',
      });
      expect(stub.chatCalls(paid.source)).toHaveLength(0);
      expect(stub.calls.filter((c) => c.source === paid.source)).toHaveLength(
        0,
      );
      const events = await eventModel
        .find({ campaignId: new Types.ObjectId(campaignId) })
        .lean();
      expect(events.map((e) => e.profileId)).toEqual([profile.id]);
    });

    it('does not fall back on a provider error either', async () => {
      const { campaignId, profile } = await wired();
      const other = await createProfile();
      await link(campaignId, other.id);
      stub.behaviour(profile.source).chatStatus = 500;
      expect((await trial(campaignId)).statusCode).toBe(502);
      expect(stub.chatCalls(profile.source)).toHaveLength(1);
      expect(stub.chatCalls(other.source)).toHaveLength(0);
    });

    it('refuses a request arriving at a full queue', async () => {
      const { campaignId, profile } = await wired({
        maxQueued: 0,
        timeoutMs: 300,
      });
      await taskState(campaignId);
      stub.behaviour(profile.source).chatHangs = true;
      const running = trial(campaignId);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const res = await trial(campaignId);
      expect(res.statusCode).toBe(429);
      expect(JSON.parse(res.body)).toMatchObject({ code: 'queue_full' });
      expect((await running).statusCode).toBe(504);
    });
  });

  // Trials are admin-only and admins are exempt, so these limits are only
  // reachable as a later feature would reach them: a player through the gateway.
  describe('per-user limits through the gateway', () => {
    const asPlayer = (campaignId: string) =>
      gateway.generate({
        campaignId,
        task: 'assistant',
        userId: playerId,
        isAdmin: false,
        messages: [{ role: 'user', content: 'Di ciao' }],
        maxOutputTokens: 100,
      });

    const setLimits = (campaignId: string, limits: object) =>
      call('PATCH', `/campaigns/${campaignId}/ai/config/limits`, limits);

    const refusalOf = (promise: Promise<unknown>) =>
      promise.then(
        () => {
          throw new Error('expected a refusal');
        },
        (err: { getStatus(): number; getResponse(): object }) => ({
          status: err.getStatus(),
          body: err.getResponse(),
        }),
      );

    it('refuses above the request rate, and records the attempt', async () => {
      const { campaignId, profile } = await wired();
      await setLimits(campaignId, { requestsPerMinutePerUser: 2 });
      await asPlayer(campaignId);
      await asPlayer(campaignId);
      await expect(refusalOf(asPlayer(campaignId))).resolves.toMatchObject({
        status: 429,
        body: {
          code: 'rate_limited',
          retryAfter: expect.any(Number) as number,
        },
      });
      expect(stub.chatCalls(profile.source)).toHaveLength(2);

      const usage = await call(
        'GET',
        `/campaigns/${campaignId}/ai/usage?groupBy=user`,
      );
      expect(JSON.parse(usage.body)).toMatchObject({
        totals: { requests: 3, failed: 1, inputTokens: 2000 },
        rows: [{ key: playerId, username: 'player' }],
      });
    });

    it('refuses once the daily tokens are reached, on a free profile', async () => {
      const { campaignId, profile } = await wired();
      await setLimits(campaignId, { tokensPerDayPerUser: 1200 });
      await asPlayer(campaignId);
      await expect(refusalOf(asPlayer(campaignId))).resolves.toMatchObject({
        status: 429,
        body: { code: 'tokens_exhausted' },
      });
      expect(stub.chatCalls(profile.source)).toHaveLength(1);
    });

    it('keeps limits separate per campaign', async () => {
      const first = await wired();
      await setLimits(first.campaignId, { requestsPerMinutePerUser: 1 });
      await asPlayer(first.campaignId);
      await expect(
        refusalOf(asPlayer(first.campaignId)),
      ).resolves.toMatchObject({ body: { code: 'rate_limited' } });

      const second = await wired();
      await expect(asPlayer(second.campaignId)).resolves.toMatchObject({
        profileName: second.profile.name,
      });
    });

    it('applies a limit change to the next request', async () => {
      const { campaignId } = await wired();
      await setLimits(campaignId, { requestsPerMinutePerUser: 1 });
      await asPlayer(campaignId);
      await expect(refusalOf(asPlayer(campaignId))).resolves.toMatchObject({
        body: { code: 'rate_limited' },
      });
      await setLimits(campaignId, { requestsPerMinutePerUser: 5 });
      await expect(asPlayer(campaignId)).resolves.toBeDefined();
    });

    it('exempts an admin above the limits', async () => {
      const { campaignId } = await wired();
      await setLimits(campaignId, {
        requestsPerMinutePerUser: 1,
        tokensPerDayPerUser: 1,
      });
      expect((await trial(campaignId)).statusCode).toBe(200);
      expect((await trial(campaignId)).statusCode).toBe(200);
    });

    it('refuses a second pending request from one player', async () => {
      const { campaignId, profile } = await wired({ timeoutMs: 300 });
      await taskState(campaignId);
      stub.behaviour(profile.source).chatHangs = true;
      const running = refusalOf(asPlayer(campaignId));
      await new Promise((resolve) => setTimeout(resolve, 100));
      await expect(refusalOf(asPlayer(campaignId))).resolves.toMatchObject({
        status: 429,
        body: { code: 'too_many_pending' },
      });
      await expect(running).resolves.toMatchObject({ status: 504 });
    });

    it('lets one of two concurrent paid requests through the budget', async () => {
      const { campaignId, profile } = await wired({ prices: CHEAP });
      // Covers one reservation (100 output tokens, 3 input tokens) but not two.
      await setLimits(campaignId, { monthlyBudgetUsd: 0.0016 });
      const admin = {
        campaignId,
        task: 'assistant' as const,
        userId: adminId,
        isAdmin: true,
        messages: [{ role: 'user' as const, content: 'Di ciao' }],
        maxOutputTokens: 100,
      };
      const results = await Promise.allSettled([
        gateway.generate(admin),
        gateway.generate(admin),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      expect(stub.chatCalls(profile.source)).toHaveLength(1);
    });
  });

  describe('usage reports', () => {
    it('keeps group rows equal to totals, and campaigns apart', async () => {
      const { campaignId, profile } = await wired();
      await assign(campaignId, { guardian: profile.id });
      await trial(campaignId, 'a', 'assistant');
      await trial(campaignId, 'b', 'guardian');
      await trial(campaignId, 'c', 'guardian');
      const other = await wired();
      await trial(other.campaignId);

      const res = await call(
        'GET',
        `/campaigns/${campaignId}/ai/usage?groupBy=task`,
      );
      const body = JSON.parse(res.body) as {
        totals: { requests: number; inputTokens: number };
        rows: { key: string; requests: number; inputTokens: number }[];
      };
      expect(body.totals.requests).toBe(3);
      expect(body.rows).toHaveLength(2);
      expect(body.rows[0]).toMatchObject({ key: 'guardian', requests: 2 });
      expect(body.rows.reduce((sum, r) => sum + r.inputTokens, 0)).toBe(
        body.totals.inputTokens,
      );
    });

    it.each(['day', 'profile', 'task', 'user'])(
      'accepts groupBy=%s',
      async (groupBy) => {
        const campaignId = await createCampaign();
        const res = await call(
          'GET',
          `/campaigns/${campaignId}/ai/usage?groupBy=${groupBy}`,
        );
        expect(res.statusCode).toBe(200);
      },
    );

    it('answers 400 on an unknown group', async () => {
      const campaignId = await createCampaign();
      const res = await call(
        'GET',
        `/campaigns/${campaignId}/ai/usage?groupBy=colour`,
      );
      expect(res.statusCode).toBe(400);
    });

    it('answers 400 on a bad date and on an inverted period', async () => {
      const campaignId = await createCampaign();
      const url = `/campaigns/${campaignId}/ai/usage`;
      expect((await call('GET', `${url}?from=ieri`)).statusCode).toBe(400);
      expect(
        (await call('GET', `${url}?from=2026-02-01&to=2026-01-01`)).statusCode,
      ).toBe(400);
    });

    it('honours a period', async () => {
      const { campaignId } = await wired();
      await trial(campaignId);
      const res = await call(
        'GET',
        `/campaigns/${campaignId}/ai/usage?from=2020-01-01&to=2020-02-01`,
      );
      expect(JSON.parse(res.body)).toMatchObject({
        totals: { requests: 0 },
        rows: [],
      });
    });
  });
});
