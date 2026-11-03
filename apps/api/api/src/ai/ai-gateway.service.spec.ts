import { HttpException } from '@nestjs/common';
import { AiGatewayService, AiGenerateRequest } from './ai-gateway.service';
import { AiCampaignConfigService } from './ai-campaign-config.service';
import { AiProfilesService } from './ai-profiles.service';
import { AiAvailabilityService, AiProbeState } from './ai-availability.service';
import { AiLimitsService } from './ai-limits.service';
import { AiUsageEventInput, AiUsageService } from './ai-usage.service';
import { AiQueue } from './ai-queue';
import { FakeLlmAdapter } from './adapters/fake-llm.adapter';
import { LlmError } from './adapters/llm-adapter';
import { AiProfile } from './schemas/ai-profile.schema';
import { AiAssignments } from './schemas/ai-campaign-config.schema';
import {
  CAMPAIGN_ID,
  makeLimits,
  makeProfile,
  PAID_PRICES,
  USER_ID,
} from './ai-test-fixtures';

const REQUEST: AiGenerateRequest = {
  campaignId: CAMPAIGN_ID,
  task: 'assistant',
  userId: USER_ID,
  isAdmin: false,
  messages: [{ role: 'user', content: 'Di ciao' }],
  maxOutputTokens: 100,
};

const local = makeProfile();
const paid = makeProfile({ id: 'paid', name: 'Claude', prices: PAID_PRICES });

function setup(initial?: {
  profiles?: AiProfile[];
  assignments?: AiAssignments;
  linked?: string[];
  limits?: ReturnType<typeof makeLimits>;
}) {
  const state = {
    profiles: initial?.profiles ?? [local, paid],
    assignments: initial?.assignments ?? { assistant: 'local' },
    linked: initial?.linked ?? ['local', 'paid'],
    limits: initial?.limits ?? makeLimits(),
    probes: {} as Record<string, AiProbeState>,
    spendMicro: 0,
    tokensToday: 0,
  };
  const adapter = new FakeLlmAdapter();
  const events: AiUsageEventInput[] = [];
  const availability = {
    probe: jest.fn((profile: AiProfile) =>
      Promise.resolve({
        state: state.probes[profile.id] ?? 'available',
        latencyMs: 1,
        modelFound: true,
      }),
    ),
    invalidate: jest.fn(),
  };
  const usage = {
    record: jest.fn((event: AiUsageEventInput) => {
      events.push(event);
      return Promise.resolve();
    }),
    userTokensToday: () => Promise.resolve(state.tokensToday),
    campaignMonthSpendMicro: () => Promise.resolve(state.spendMicro),
    profileMonthSpendMicro: () => Promise.resolve(state.spendMicro),
  };
  const limits = new AiLimitsService(usage as unknown as AiUsageService);
  const gateway = new AiGatewayService(
    {
      get: () =>
        Promise.resolve({
          linkedProfileIds: state.linked,
          assignments: state.assignments,
          limits: state.limits,
        }),
    } as unknown as AiCampaignConfigService,
    {
      findForUse: (id: string) =>
        Promise.resolve(state.profiles.find((p) => p.id === id) ?? null),
      decryptApiKey: (p: AiProfile) => {
        if (p.encryptedApiKey === 'broken') throw new Error('sk-leak');
        return p.encryptedApiKey ? 'sk-key' : undefined;
      },
    } as unknown as AiProfilesService,
    availability as unknown as AiAvailabilityService,
    limits,
    usage as unknown as AiUsageService,
    new AiQueue(),
    () => adapter,
  );
  return { gateway, adapter, events, state, availability, limits };
}

async function refusalOf(promise: Promise<unknown>) {
  const err = await promise.then(
    () => {
      throw new Error('expected a refusal');
    },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(HttpException);
  const http = err as HttpException;
  return {
    status: http.getStatus(),
    body: http.getResponse() as Record<string, unknown>,
  };
}

describe('AiGatewayService', () => {
  describe('success', () => {
    it('returns the result and records one event', async () => {
      const { gateway, adapter, events } = setup({
        assignments: { assistant: 'paid' },
        limits: makeLimits({ monthlyBudgetUsd: 10 }),
      });
      adapter.enqueue({
        text: 'ciao',
        usage: {
          inputTokens: 1000,
          outputTokens: 200,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      });
      const result = await gateway.generate(REQUEST);
      expect(result).toMatchObject({
        text: 'ciao',
        profileName: 'Claude',
        model: 'model-a',
        costUsd: 0.006,
        usageEstimated: false,
      });
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        outcome: 'success',
        inputTokens: 1000,
        outputTokens: 200,
        costMicroUsd: 6000,
        profileId: 'paid',
        task: 'assistant',
        characterId: null,
        personalityId: null,
      });
    });

    it('records the character and personality', async () => {
      const { gateway, events } = setup();
      await gateway.generate({
        ...REQUEST,
        characterId: 'c',
        personalityId: 'magnus',
      });
      expect(events[0]).toMatchObject({
        characterId: 'c',
        personalityId: 'magnus',
      });
    });

    it('costs nothing on a free profile and still counts tokens', async () => {
      const { gateway, events } = setup();
      await gateway.generate(REQUEST);
      expect(events[0].costMicroUsd).toBe(0);
      expect(events[0].inputTokens).toBe(10);
    });

    it('estimates and flags missing usage', async () => {
      const { gateway, adapter, events } = setup();
      adapter.enqueue({ text: 'abcdef', usage: null });
      const result = await gateway.generate(REQUEST);
      expect(result.usageEstimated).toBe(true);
      expect(events[0]).toMatchObject({
        usageEstimated: true,
        inputTokens: 3,
        outputTokens: 2,
      });
    });

    it('never puts text in the event', async () => {
      const { gateway, adapter, events } = setup();
      adapter.enqueue({ text: 'risposta-segreta' });
      await gateway.generate({
        ...REQUEST,
        messages: [{ role: 'user', content: 'domanda-segreta' }],
      });
      const json = JSON.stringify(events[0]);
      expect(json).not.toContain('risposta-segreta');
      expect(json).not.toContain('domanda-segreta');
    });

    it('caps the output limit at the profile maximum', async () => {
      const { gateway, adapter } = setup({
        profiles: [makeProfile({ maxOutputTokens: 512 })],
      });
      await gateway.generate({ ...REQUEST, maxOutputTokens: 4000 });
      expect(adapter.generateCalls[0].maxOutputTokens).toBe(512);
    });

    it('passes connection facts to the adapter', async () => {
      const { gateway, adapter } = setup({
        profiles: [makeProfile({ encryptedApiKey: 'x', timeoutMs: 42 })],
      });
      await gateway.generate(REQUEST);
      expect(adapter.generateCalls[0]).toMatchObject({
        apiKey: 'sk-key',
        timeoutMs: 42,
        baseUrl: local.baseUrl,
        model: local.model,
      });
    });
  });

  describe('refusals leave the provider uncalled', () => {
    it('unassigned: no assignment, and no event', async () => {
      const { gateway, adapter, events } = setup({ assignments: {} });
      await expect(refusalOf(gateway.generate(REQUEST))).resolves.toEqual({
        status: 503,
        body: { statusCode: 503, code: 'ai_unavailable', state: 'unassigned' },
      });
      expect(adapter.generateCalls).toHaveLength(0);
      expect(events).toHaveLength(0);
    });

    it('reports a stale assignment as unassigned', async () => {
      const { gateway, adapter, availability } = setup({ linked: [] });
      const { body } = await refusalOf(gateway.generate(REQUEST));
      expect(body.state).toBe('unassigned');
      expect(adapter.generateCalls).toHaveLength(0);
      expect(availability.probe).not.toHaveBeenCalled();
    });

    it('disabled, with no probe', async () => {
      const { gateway, adapter, events, availability } = setup({
        profiles: [makeProfile({ isEnabled: false })],
      });
      const { status, body } = await refusalOf(gateway.generate(REQUEST));
      expect([status, body.state]).toEqual([503, 'disabled']);
      expect(adapter.generateCalls).toHaveLength(0);
      expect(availability.probe).not.toHaveBeenCalled();
      expect(events[0]).toMatchObject({
        outcome: 'unavailable',
        inputTokens: 0,
        costMicroUsd: 0,
      });
    });

    it.each(['unreachable', 'starting', 'auth_error'] as const)(
      'probe state %s',
      async (state) => {
        const { gateway, adapter, events, state: world } = setup();
        world.probes.local = state;
        const { status, body } = await refusalOf(gateway.generate(REQUEST));
        expect(status).toBe(503);
        expect(body).toMatchObject({ code: 'ai_unavailable', state });
        expect(adapter.generateCalls).toHaveLength(0);
        expect(events[0].outcome).toBe('unavailable');
      },
    );

    it('rate limit, with retryAfter', async () => {
      const { gateway, adapter, events } = setup({
        limits: makeLimits({ requestsPerMinutePerUser: 1 }),
      });
      await gateway.generate(REQUEST);
      const { status, body } = await refusalOf(gateway.generate(REQUEST));
      expect(status).toBe(429);
      expect(body).toMatchObject({
        code: 'rate_limited',
        retryAfter: expect.any(Number) as number,
      });
      expect(adapter.generateCalls).toHaveLength(1);
      expect(events[1]).toMatchObject({
        outcome: 'rate_limited',
        inputTokens: 0,
      });
    });

    it('daily tokens, on a local profile too', async () => {
      const { gateway, adapter, events, state } = setup();
      state.tokensToday = 50000;
      const { status, body } = await refusalOf(gateway.generate(REQUEST));
      expect(status).toBe(429);
      expect(body.code).toBe('tokens_exhausted');
      expect(adapter.generateCalls).toHaveLength(0);
      expect(events[0].outcome).toBe('tokens_exhausted');
    });

    it('zero budget on a paid profile', async () => {
      const { gateway, adapter, events } = setup({
        assignments: { assistant: 'paid' },
      });
      const { status, body } = await refusalOf(gateway.generate(REQUEST));
      expect(status).toBe(503);
      expect(body).toMatchObject({
        code: 'ai_unavailable',
        state: 'budget_exhausted',
      });
      expect(adapter.generateCalls).toHaveLength(0);
      expect(events[0].outcome).toBe('budget_exhausted');
    });

    it('context too large: a 6000-character prompt against 1000 tokens', async () => {
      const { gateway, adapter, events } = setup({
        profiles: [makeProfile({ contextTokens: 1000, maxOutputTokens: 100 })],
      });
      const { status, body } = await refusalOf(
        gateway.generate({
          ...REQUEST,
          messages: [{ role: 'user', content: 'x'.repeat(6000) }],
        }),
      );
      expect(status).toBe(422);
      expect(body).toMatchObject({
        code: 'context_exceeded',
        estimatedTokens: 2100,
        contextTokens: 1000,
      });
      expect(adapter.generateCalls).toHaveLength(0);
      expect(events[0].outcome).toBe('context_exceeded');
    });

    it('allows a prompt that exactly fits the context', async () => {
      const { gateway, adapter } = setup({
        profiles: [makeProfile({ contextTokens: 200, maxOutputTokens: 100 })],
      });
      await gateway.generate({
        ...REQUEST,
        messages: [{ role: 'user', content: 'x'.repeat(300) }],
      });
      expect(adapter.generateCalls[0].messages[0].content).toHaveLength(300);
    });

    it('a key that cannot be decrypted, without its error text', async () => {
      const { gateway, adapter, events } = setup({
        profiles: [makeProfile({ encryptedApiKey: 'broken' })],
      });
      const { status, body } = await refusalOf(gateway.generate(REQUEST));
      expect([status, body.state]).toEqual([503, 'auth_error']);
      expect(JSON.stringify(body)).not.toContain('sk-leak');
      expect(adapter.generateCalls).toHaveLength(0);
      expect(events[0].outcome).toBe('unavailable');
    });
  });

  describe('check order', () => {
    it('reports availability before limits', async () => {
      const { gateway, state } = setup();
      state.tokensToday = 50000;
      state.probes.local = 'unreachable';
      const { body } = await refusalOf(gateway.generate(REQUEST));
      expect(body.state).toBe('unreachable');
    });

    it('reports limits before budget', async () => {
      const { gateway, state } = setup({ assignments: { assistant: 'paid' } });
      state.tokensToday = 50000;
      const { body } = await refusalOf(gateway.generate(REQUEST));
      expect(body.code).toBe('tokens_exhausted');
    });

    it('reports budget before context', async () => {
      const { gateway } = setup({
        profiles: [
          makeProfile({
            id: 'paid',
            prices: PAID_PRICES,
            contextTokens: 10,
            maxOutputTokens: 5,
          }),
        ],
        assignments: { assistant: 'paid' },
      });
      const { body } = await refusalOf(
        gateway.generate({
          ...REQUEST,
          messages: [{ role: 'user', content: 'x'.repeat(600) }],
        }),
      );
      expect(body.state).toBe('budget_exhausted');
    });
  });

  describe('admins', () => {
    const admin = { ...REQUEST, isAdmin: true };

    it('are exempt from the per-user limits', async () => {
      const { gateway, state } = setup({
        limits: makeLimits({ requestsPerMinutePerUser: 1 }),
      });
      state.tokensToday = 10_000_000;
      await expect(gateway.generate(admin)).resolves.toBeDefined();
      await expect(gateway.generate(admin)).resolves.toBeDefined();
    });

    it('are not exempt from the budget', async () => {
      const { gateway, adapter } = setup({
        assignments: { assistant: 'paid' },
      });
      const { body } = await refusalOf(gateway.generate(admin));
      expect(body.state).toBe('budget_exhausted');
      expect(adapter.generateCalls).toHaveLength(0);
    });

    it('have no pending limit', async () => {
      const { gateway, adapter } = setup();
      adapter.enqueue({ delayMs: 5 }, { delayMs: 1 });
      await expect(
        Promise.all([gateway.generate(admin), gateway.generate(admin)]),
      ).resolves.toHaveLength(2);
    });
  });

  describe('no automatic fallback', () => {
    it('never switches a down profile to a linked one', async () => {
      const { gateway, adapter, events, state, availability } = setup({
        limits: makeLimits({ monthlyBudgetUsd: 100 }),
      });
      state.probes.local = 'unreachable';
      const { body } = await refusalOf(gateway.generate(REQUEST));
      expect(body.state).toBe('unreachable');
      expect(adapter.generateCalls).toHaveLength(0);
      expect(availability.probe).toHaveBeenCalledTimes(1);
      expect(availability.probe.mock.calls[0][0].id).toBe('local');
      expect(events.map((e) => e.profileId)).toEqual(['local']);
    });

    it('makes one call when the provider fails during generation', async () => {
      const { gateway, adapter } = setup({
        limits: makeLimits({ monthlyBudgetUsd: 100 }),
      });
      adapter.enqueue({ error: new LlmError('connection', 'ECONNREFUSED') });
      await refusalOf(gateway.generate(REQUEST));
      expect(adapter.generateCalls).toHaveLength(1);
    });
  });

  describe('provider failures', () => {
    it('connection: 503 unreachable, cache invalidated', async () => {
      const { gateway, adapter, events, availability } = setup();
      adapter.enqueue({ error: new LlmError('connection', 'ECONNREFUSED') });
      await expect(refusalOf(gateway.generate(REQUEST))).resolves.toEqual({
        status: 503,
        body: { statusCode: 503, code: 'ai_unavailable', state: 'unreachable' },
      });
      expect(availability.invalidate).toHaveBeenCalledWith('local');
      expect(events[0].outcome).toBe('unavailable');
    });

    it('timeout: 504', async () => {
      const { gateway, adapter, events } = setup();
      adapter.enqueue({ error: new LlmError('timeout', 'timeout') });
      const { status, body } = await refusalOf(gateway.generate(REQUEST));
      expect(status).toBe(504);
      expect(body.code).toBe('ai_timeout');
      expect(events[0].outcome).toBe('timeout');
    });

    it('other failure: 502 with no raw text', async () => {
      const { gateway, adapter, events } = setup();
      adapter.enqueue({ error: new LlmError('provider', 'HTTP 500', 500) });
      const { status, body } = await refusalOf(gateway.generate(REQUEST));
      expect(status).toBe(502);
      expect(body).toEqual({ statusCode: 502, code: 'ai_provider_error' });
      expect(events[0]).toMatchObject({
        outcome: 'provider_error',
        inputTokens: 0,
        costMicroUsd: 0,
      });
    });

    it('an unexpected throw: 502 hiding its message', async () => {
      const { gateway, adapter } = setup();
      adapter.generate = () => Promise.reject(new Error('sk-leak'));
      const { status, body } = await refusalOf(gateway.generate(REQUEST));
      expect(status).toBe(502);
      expect(JSON.stringify(body)).not.toContain('sk-leak');
    });
  });

  describe('queue', () => {
    it('runs one call at a time, in arrival order', async () => {
      const { gateway, adapter } = setup();
      const order: string[] = [];
      const original = adapter.generate.bind(adapter);
      adapter.generate = async (request) => {
        const content = request.messages[0].content;
        order.push(`start ${content}`);
        const result = await original(request);
        order.push(`end ${content}`);
        return result;
      };
      adapter.enqueue({ delayMs: 20 }, { delayMs: 1 });
      const admin = { ...REQUEST, isAdmin: true };
      await Promise.all([
        gateway.generate({
          ...admin,
          messages: [{ role: 'user', content: 'a' }],
        }),
        gateway.generate({
          ...admin,
          messages: [{ role: 'user', content: 'b' }],
        }),
      ]);
      expect(order).toEqual(['start a', 'end a', 'start b', 'end b']);
    });

    it('refuses a full queue', async () => {
      const { gateway, adapter, events } = setup({
        profiles: [makeProfile({ maxQueued: 0 })],
      });
      adapter.enqueue({ delayMs: 20 });
      const admin = { ...REQUEST, isAdmin: true };
      const running = gateway.generate(admin);
      await new Promise((resolve) => setImmediate(resolve));
      const { status, body } = await refusalOf(gateway.generate(admin));
      expect(status).toBe(429);
      expect(body.code).toBe('queue_full');
      await running;
      expect(events.map((e) => e.outcome).sort()).toEqual([
        'queue_full',
        'success',
      ]);
    });

    it('refuses a second pending request from one player', async () => {
      const { gateway, adapter, events } = setup();
      adapter.enqueue({ delayMs: 20 });
      const running = gateway.generate(REQUEST);
      await new Promise((resolve) => setImmediate(resolve));
      const { status, body } = await refusalOf(gateway.generate(REQUEST));
      expect(status).toBe(429);
      expect(body.code).toBe('too_many_pending');
      await running;
      expect(events.map((e) => e.outcome).sort()).toEqual([
        'success',
        'too_many_pending',
      ]);
    });
  });

  describe('reassignment', () => {
    it('applies to the next request', async () => {
      const { gateway, state } = setup({
        limits: makeLimits({ monthlyBudgetUsd: 100 }),
      });
      expect((await gateway.generate(REQUEST)).profileName).toBe('GPU casa');
      state.assignments = { assistant: 'paid' };
      expect((await gateway.generate(REQUEST)).profileName).toBe('Claude');
    });

    it('keeps a running call on its profile', async () => {
      const { gateway, adapter, state, events } = setup({
        limits: makeLimits({ monthlyBudgetUsd: 100 }),
      });
      adapter.enqueue({ delayMs: 20 });
      const running = gateway.generate(REQUEST);
      await new Promise((resolve) => setImmediate(resolve));
      state.assignments = { assistant: 'paid' };
      await expect(running).resolves.toMatchObject({ profileName: 'GPU casa' });
      expect(events[0].profileId).toBe('local');
    });
  });

  describe('budget reservations', () => {
    const paidOnly = {
      assignments: { assistant: 'paid' },
      // A reservation of 100 output tokens at 15/M plus 3 input tokens at 3/M.
      limits: makeLimits({ monthlyBudgetUsd: 0.0016 }),
    };

    it('lets one of two concurrent requests through', async () => {
      const { gateway, adapter } = setup(paidOnly);
      adapter.enqueue({ delayMs: 5 });
      const admin = { ...REQUEST, isAdmin: true };
      const results = await Promise.allSettled([
        gateway.generate(admin),
        gateway.generate(admin),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      expect(adapter.generateCalls).toHaveLength(1);
    });

    it('releases after a failed call', async () => {
      const { gateway, adapter } = setup(paidOnly);
      adapter.enqueue({ error: new LlmError('provider', 'HTTP 500', 500) });
      const admin = { ...REQUEST, isAdmin: true };
      await refusalOf(gateway.generate(admin));
      await expect(gateway.generate(admin)).resolves.toBeDefined();
    });

    it('releases after a context refusal', async () => {
      const { gateway, limits } = setup({
        profiles: [
          makeProfile({
            id: 'paid',
            prices: PAID_PRICES,
            contextTokens: 10,
            maxOutputTokens: 5,
          }),
        ],
        assignments: { assistant: 'paid' },
        limits: makeLimits({ monthlyBudgetUsd: 1 }),
      });
      await refusalOf(
        gateway.generate({
          ...REQUEST,
          messages: [{ role: 'user', content: 'x'.repeat(600) }],
        }),
      );
      const whole = await limits.reserve({
        campaignId: CAMPAIGN_ID,
        profile: makeProfile({ id: 'paid', prices: PAID_PRICES }),
        limits: makeLimits({ monthlyBudgetUsd: 1 }),
        amountMicro: 1_000_000,
      });
      expect(whole).not.toBeNull();
    });
  });

  describe('availabilityOf', () => {
    const stateOf = async (
      gateway: AiGatewayService,
      task: AiGenerateRequest['task'],
    ) =>
      (await gateway.availabilityOf(CAMPAIGN_ID)).tasks.find(
        (t) => t.task === task,
      );

    it('lists every task', async () => {
      const { gateway } = setup();
      const { tasks } = await gateway.availabilityOf(CAMPAIGN_ID);
      expect(tasks.map((t) => t.task)).toEqual([
        'assistant',
        'chronicler',
        'personality_meta',
        'personality_ingame',
        'guardian',
        'public_lore',
      ]);
    });

    it('reports a working task with its profile', async () => {
      const { gateway } = setup();
      await expect(stateOf(gateway, 'assistant')).resolves.toEqual({
        task: 'assistant',
        state: 'available',
        profileId: 'local',
        profileName: 'GPU casa',
      });
    });

    it('reports an unassigned task', async () => {
      const { gateway } = setup();
      await expect(stateOf(gateway, 'guardian')).resolves.toMatchObject({
        state: 'unassigned',
        profileId: null,
      });
    });

    it('reports a stale assignment as unassigned', async () => {
      const { gateway } = setup({ linked: [] });
      await expect(stateOf(gateway, 'assistant')).resolves.toMatchObject({
        state: 'unassigned',
      });
    });

    it('reports a failed probe as a state', async () => {
      const { gateway, state } = setup();
      state.probes.local = 'unreachable';
      await expect(stateOf(gateway, 'assistant')).resolves.toMatchObject({
        state: 'unreachable',
      });
    });

    it('reports disabled with no probe', async () => {
      const { gateway, availability } = setup({
        profiles: [makeProfile({ isEnabled: false })],
      });
      await expect(stateOf(gateway, 'assistant')).resolves.toMatchObject({
        state: 'disabled',
      });
      expect(availability.probe).not.toHaveBeenCalled();
    });

    it('reports an exhausted budget with no probe', async () => {
      const { gateway, availability } = setup({
        assignments: { assistant: 'paid' },
      });
      await expect(stateOf(gateway, 'assistant')).resolves.toMatchObject({
        state: 'budget_exhausted',
      });
      expect(availability.probe).not.toHaveBeenCalled();
    });
  });
});
