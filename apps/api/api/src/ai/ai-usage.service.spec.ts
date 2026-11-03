import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Model, Types } from 'mongoose';
import { AiUsageEventInput, AiUsageService } from './ai-usage.service';
import {
  AiUsageEvent,
  AiUsageEventSchema,
} from './schemas/ai-usage-event.schema';
import { AiProfile, AiProfileSchema } from './schemas/ai-profile.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { CAMPAIGN_ID, makeLimits, OTHER_CAMPAIGN_ID } from './ai-test-fixtures';

const NOW = new Date('2026-11-15T12:00:00.000Z');

describe('AiUsageService', () => {
  let mongod: MongoMemoryServer;
  let module: TestingModule;
  let service: AiUsageService;
  let eventModel: Model<AiUsageEvent>;
  let profileModel: Model<AiProfile>;
  let userModel: Model<User>;
  let userId: string;
  let otherUserId: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    module = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongod.getUri()),
        MongooseModule.forFeature([
          { name: AiUsageEvent.name, schema: AiUsageEventSchema },
          { name: AiProfile.name, schema: AiProfileSchema },
          { name: User.name, schema: UserSchema },
        ]),
      ],
      providers: [AiUsageService],
    }).compile();
    service = module.get(AiUsageService);
    eventModel = module.get(getModelToken(AiUsageEvent.name));
    profileModel = module.get(getModelToken(AiProfile.name));
    userModel = module.get(getModelToken(User.name));
  }, 120000);

  afterAll(async () => {
    await module?.close();
    await mongod?.stop();
  });

  beforeEach(async () => {
    await eventModel.deleteMany({});
    await profileModel.deleteMany({});
    await userModel.deleteMany({});
    const [user, other] = await userModel.create([
      { username: 'corriere', passwordHash: 'x', role: 'player' },
      { username: 'veronica', passwordHash: 'x', role: 'player' },
    ]);
    userId = String(user._id);
    otherUserId = String(other._id);
  });

  function event(
    overrides: Partial<AiUsageEventInput> = {},
  ): AiUsageEventInput {
    return {
      campaignId: new Types.ObjectId(CAMPAIGN_ID),
      profileId: 'p',
      profileName: 'GPU casa',
      model: 'gemma',
      task: 'assistant',
      userId: new Types.ObjectId(userId),
      characterId: null,
      personalityId: null,
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 10,
      cacheWriteTokens: 5,
      costMicroUsd: 1000,
      latencyMs: 200,
      usageEstimated: false,
      outcome: 'success',
      ...overrides,
    };
  }

  /** Insert past the schema's timestamps, to place an event at a set time. */
  const insertAt = (at: string, overrides: Partial<AiUsageEventInput> = {}) =>
    eventModel.collection.insertOne({
      ...event(overrides),
      createdAt: new Date(at),
    });

  describe('record', () => {
    it('stores the facts and sets createdAt', async () => {
      await service.record(event());
      const [stored] = await eventModel.find().lean();
      expect(stored).toMatchObject({
        profileName: 'GPU casa',
        costMicroUsd: 1000,
        outcome: 'success',
      });
      expect(stored.createdAt).toBeInstanceOf(Date);
    });

    it('drops any field outside the schema, so text cannot be stored', async () => {
      await service.record({
        ...event(),
        prompt: 'segreto',
        text: 'risposta',
      } as AiUsageEventInput);
      const raw = await eventModel.collection.findOne({});
      expect(raw).not.toHaveProperty('prompt');
      expect(raw).not.toHaveProperty('text');
      expect(JSON.stringify(raw)).not.toContain('segreto');
      expect(JSON.stringify(raw)).not.toContain('risposta');
    });

    it('logs a write failure and does not reject', async () => {
      const spy = jest
        .spyOn(eventModel, 'create')
        .mockRejectedValueOnce(new Error('db down'));
      const log = jest
        .spyOn(service['logger'], 'error')
        .mockImplementation(() => undefined);
      await expect(service.record(event())).resolves.toBeUndefined();
      expect(log).toHaveBeenCalledTimes(1);
      spy.mockRestore();
      log.mockRestore();
    });
  });

  describe('userTokensToday', () => {
    it('sums every kind of token for today, for this user and campaign', async () => {
      await insertAt('2026-11-15T01:00:00.000Z');
      await insertAt('2026-11-14T23:59:59.000Z');
      await insertAt('2026-11-15T01:00:00.000Z', {
        userId: new Types.ObjectId(otherUserId),
      });
      await insertAt('2026-11-15T01:00:00.000Z', {
        campaignId: new Types.ObjectId(OTHER_CAMPAIGN_ID),
      });
      await expect(
        service.userTokensToday(CAMPAIGN_ID, userId, NOW),
      ).resolves.toBe(165);
    });

    it('is zero with no events', async () => {
      await expect(
        service.userTokensToday(CAMPAIGN_ID, userId, NOW),
      ).resolves.toBe(0);
    });
  });

  describe('month spend', () => {
    beforeEach(async () => {
      await insertAt('2026-11-01T00:00:00.000Z');
      await insertAt('2026-10-31T23:59:59.000Z');
      await insertAt('2026-11-02T00:00:00.000Z', {
        campaignId: new Types.ObjectId(OTHER_CAMPAIGN_ID),
      });
      await insertAt('2026-11-02T00:00:00.000Z', { profileId: 'q' });
    });

    it('scopes a campaign to the UTC month', async () => {
      await expect(
        service.campaignMonthSpendMicro(CAMPAIGN_ID, NOW),
      ).resolves.toBe(2000);
    });

    it('counts a profile across campaigns', async () => {
      await expect(service.profileMonthSpendMicro('p', NOW)).resolves.toBe(
        2000,
      );
    });
  });

  describe('report', () => {
    const report = (groupBy: 'day' | 'profile' | 'task' | 'user') =>
      service.report(
        CAMPAIGN_ID,
        makeLimits({ monthlyBudgetUsd: 10 }),
        { groupBy },
        NOW,
      );

    it('has group totals matching the overall totals, for every group', async () => {
      await insertAt('2026-11-02T10:00:00.000Z');
      await insertAt('2026-11-03T10:00:00.000Z', {
        task: 'guardian',
        profileId: 'q',
        profileName: 'Claude',
        userId: new Types.ObjectId(otherUserId),
      });
      await insertAt('2026-11-03T11:00:00.000Z', {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costMicroUsd: 0,
        latencyMs: 0,
        outcome: 'rate_limited',
      });

      for (const groupBy of ['day', 'profile', 'task', 'user'] as const) {
        const { rows, totals } = await report(groupBy);
        const summed = (field: keyof typeof totals) =>
          rows.reduce((sum, row) => sum + row[field], 0);
        expect(summed('requests')).toBe(totals.requests);
        expect(summed('inputTokens')).toBe(totals.inputTokens);
        expect(summed('outputTokens')).toBe(totals.outputTokens);
        expect(summed('cacheReadTokens')).toBe(totals.cacheReadTokens);
        expect(summed('cacheWriteTokens')).toBe(totals.cacheWriteTokens);
        expect(summed('failed')).toBe(totals.failed);
        expect(summed('costUsd')).toBeCloseTo(totals.costUsd);
      }
    });

    it('gives one row per task', async () => {
      await insertAt('2026-11-02T10:00:00.000Z');
      await insertAt('2026-11-02T10:00:00.000Z', { task: 'guardian' });
      const { rows } = await report('task');
      expect(rows.map((r) => r.key).sort()).toEqual(['assistant', 'guardian']);
    });

    it('sorts days and buckets them in UTC', async () => {
      await insertAt('2026-11-03T23:59:00.000Z');
      await insertAt('2026-11-02T00:01:00.000Z');
      const { rows } = await report('day');
      expect(rows.map((r) => r.key)).toEqual(['2026-11-02', '2026-11-03']);
    });

    it('includes the username in rows by user', async () => {
      await insertAt('2026-11-02T10:00:00.000Z');
      const { rows } = await report('user');
      expect(rows[0]).toMatchObject({ key: userId, username: 'corriere' });
    });

    it('gives a null username for a deleted user', async () => {
      await insertAt('2026-11-02T10:00:00.000Z', {
        userId: new Types.ObjectId(),
      });
      const { rows } = await report('user');
      expect(rows[0].username).toBeNull();
    });

    it('labels rows by profile with the latest name', async () => {
      await insertAt('2026-11-02T10:00:00.000Z', { profileName: 'Vecchio' });
      await insertAt('2026-11-03T10:00:00.000Z', { profileName: 'Nuovo' });
      const { rows } = await report('profile');
      expect(rows).toHaveLength(1);
      expect(rows[0].profileName).toBe('Nuovo');
    });

    it('never counts another campaign', async () => {
      await insertAt('2026-11-02T10:00:00.000Z', {
        campaignId: new Types.ObjectId(OTHER_CAMPAIGN_ID),
      });
      const { rows, totals, budget } = await report('task');
      expect(rows).toEqual([]);
      expect(totals.requests).toBe(0);
      expect(budget.monthSpendUsd).toBe(0);
    });

    it('counts a refused attempt with no tokens or cost', async () => {
      await insertAt('2026-11-02T10:00:00.000Z', {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costMicroUsd: 0,
        latencyMs: 0,
        outcome: 'rate_limited',
      });
      const { totals } = await report('task');
      expect(totals).toMatchObject({
        requests: 1,
        failed: 1,
        inputTokens: 0,
        costUsd: 0,
      });
    });

    it('averages latency over real calls only', async () => {
      await insertAt('2026-11-02T10:00:00.000Z', { latencyMs: 400 });
      await insertAt('2026-11-02T10:00:00.000Z', {
        latencyMs: 0,
        outcome: 'rate_limited',
      });
      const { totals } = await report('task');
      expect(totals.avgLatencyMs).toBe(400);
    });

    it('defaults to the current UTC month and to groupBy day', async () => {
      await insertAt('2026-10-31T23:59:59.000Z');
      await insertAt('2026-11-02T10:00:00.000Z');
      const result = await service.report(CAMPAIGN_ID, makeLimits(), {}, NOW);
      expect(result.groupBy).toBe('day');
      expect(result.totals.requests).toBe(1);
      expect(result.from.toISOString()).toBe('2026-11-01T00:00:00.000Z');
      expect(result.to.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    });

    it('honours a period, while the budget stays on the current month', async () => {
      await insertAt('2026-10-10T10:00:00.000Z');
      await insertAt('2026-11-02T10:00:00.000Z');
      const result = await service.report(
        CAMPAIGN_ID,
        makeLimits({ monthlyBudgetUsd: 10 }),
        { from: '2026-10-01T00:00:00.000Z', to: '2026-11-01T00:00:00.000Z' },
        NOW,
      );
      expect(result.totals.requests).toBe(1);
      expect(result.budget).toEqual({
        monthSpendUsd: 0.001,
        monthlyBudgetUsd: 10,
      });
    });

    it('answers 400 on an inverted period', async () => {
      await expect(
        service.report(
          CAMPAIGN_ID,
          makeLimits(),
          { from: '2026-11-02T00:00:00.000Z', to: '2026-11-01T00:00:00.000Z' },
          NOW,
        ),
      ).rejects.toMatchObject({ status: 400 });
    });
  });

  describe('profilesReport', () => {
    it("gives each profile's month spend and cap", async () => {
      const base = {
        type: 'openai-compat',
        model: 'm',
        contextTokens: 10,
        maxOutputTokens: 1,
      };
      await profileModel.create([
        { ...base, id: 'p', name: 'A', monthlyCapUsd: 5 },
        { ...base, id: 'q', name: 'B' },
      ]);
      await insertAt('2026-11-02T10:00:00.000Z');
      await insertAt('2026-11-02T10:00:00.000Z', {
        campaignId: new Types.ObjectId(OTHER_CAMPAIGN_ID),
      });
      await expect(service.profilesReport(NOW)).resolves.toEqual([
        {
          profileId: 'p',
          name: 'A',
          monthSpendUsd: 0.002,
          monthlyCapUsd: 5,
        },
        { profileId: 'q', name: 'B', monthSpendUsd: 0, monthlyCapUsd: null },
      ]);
    });
  });
});
