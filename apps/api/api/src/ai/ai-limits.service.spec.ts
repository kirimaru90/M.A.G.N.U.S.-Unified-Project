import { AiLimitsService } from './ai-limits.service';
import { AiUsageService } from './ai-usage.service';
import {
  CAMPAIGN_ID,
  makeLimits,
  makeProfile,
  OTHER_CAMPAIGN_ID,
  PAID_PRICES,
  USER_ID,
} from './ai-test-fixtures';

function setup() {
  const usage = {
    userTokensToday: jest.fn().mockResolvedValue(0),
    campaignMonthSpendMicro: jest.fn().mockResolvedValue(0),
    profileMonthSpendMicro: jest.fn().mockResolvedValue(0),
  };
  return {
    usage,
    limits: new AiLimitsService(usage as unknown as AiUsageService),
  };
}

const paid = makeProfile({ id: 'paid', prices: PAID_PRICES });
const free = makeProfile();

describe('AiLimitsService', () => {
  afterEach(() => jest.useRealTimers());

  describe('per-user limits', () => {
    const check = (
      service: AiLimitsService,
      overrides: Partial<
        Parameters<AiLimitsService['checkUserLimits']>[0]
      > = {},
    ) =>
      service.checkUserLimits({
        campaignId: CAMPAIGN_ID,
        userId: USER_ID,
        isAdmin: false,
        limits: makeLimits({ requestsPerMinutePerUser: 2 }),
        ...overrides,
      });

    it('refuses the request above the rate limit, with retryAfter', async () => {
      const { limits } = setup();
      await expect(check(limits)).resolves.toBeNull();
      await expect(check(limits)).resolves.toBeNull();
      const refused = await check(limits);
      expect(refused?.code).toBe('rate_limited');
      expect(refused).toMatchObject({
        retryAfter: expect.any(Number) as number,
      });
      expect((refused as { retryAfter: number }).retryAfter).toBeGreaterThan(0);
      expect(
        (refused as { retryAfter: number }).retryAfter,
      ).toBeLessThanOrEqual(60);
    });

    it('slides the window', async () => {
      jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
      const { limits } = setup();
      await check(limits);
      jest.advanceTimersByTime(30_000);
      await check(limits);
      expect((await check(limits))?.code).toBe('rate_limited');
      jest.advanceTimersByTime(30_001);
      await expect(check(limits)).resolves.toBeNull();
      expect((await check(limits))?.code).toBe('rate_limited');
    });

    it('does not count a refused request in the window', async () => {
      jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
      const { limits } = setup();
      await check(limits);
      await check(limits);
      jest.advanceTimersByTime(59_000);
      await check(limits);
      jest.advanceTimersByTime(1_001);
      await expect(check(limits)).resolves.toBeNull();
    });

    it('refuses when the daily tokens are reached', async () => {
      const { limits, usage } = setup();
      usage.userTokensToday.mockResolvedValue(50000);
      await expect(check(limits)).resolves.toEqual({
        code: 'tokens_exhausted',
      });
    });

    it('allows just below the daily tokens', async () => {
      const { limits, usage } = setup();
      usage.userTokensToday.mockResolvedValue(49999);
      await expect(check(limits)).resolves.toBeNull();
    });

    it('keeps limits separate per campaign', async () => {
      const { limits } = setup();
      await check(limits);
      await check(limits);
      expect((await check(limits))?.code).toBe('rate_limited');
      await expect(
        check(limits, { campaignId: OTHER_CAMPAIGN_ID }),
      ).resolves.toBeNull();
    });

    it('exempts admins, without even reading the ledger', async () => {
      const { limits, usage } = setup();
      usage.userTokensToday.mockResolvedValue(10_000_000);
      for (let i = 0; i < 5; i++) {
        await expect(check(limits, { isAdmin: true })).resolves.toBeNull();
      }
      expect(usage.userTokensToday).not.toHaveBeenCalled();
    });
  });

  describe('budget and cap', () => {
    const reserve = (
      service: AiLimitsService,
      overrides: Partial<Parameters<AiLimitsService['reserve']>[0]> = {},
    ) =>
      service.reserve({
        campaignId: CAMPAIGN_ID,
        profile: paid,
        limits: makeLimits({ monthlyBudgetUsd: 1 }),
        amountMicro: 600_000,
        ...overrides,
      });

    it('blocks a paid profile on a zero budget', async () => {
      const { limits } = setup();
      await expect(
        reserve(limits, { limits: makeLimits(), amountMicro: 1 }),
      ).resolves.toBeNull();
    });

    it('lets a free profile through on a zero budget, without reading the ledger', async () => {
      const { limits, usage } = setup();
      await expect(
        reserve(limits, {
          profile: free,
          limits: makeLimits(),
          amountMicro: 0,
        }),
      ).resolves.not.toBeNull();
      expect(usage.campaignMonthSpendMicro).not.toHaveBeenCalled();
    });

    it('ignores the cap on a free profile', async () => {
      const { limits, usage } = setup();
      usage.profileMonthSpendMicro.mockResolvedValue(99_000_000);
      await expect(
        reserve(limits, {
          profile: makeProfile({ monthlyCapUsd: 0 }),
          amountMicro: 0,
        }),
      ).resolves.not.toBeNull();
    });

    it('allows a request that exactly fits', async () => {
      const { limits, usage } = setup();
      usage.campaignMonthSpendMicro.mockResolvedValue(400_000);
      await expect(reserve(limits)).resolves.not.toBeNull();
    });

    it('refuses a request that would pass the budget', async () => {
      const { limits, usage } = setup();
      usage.campaignMonthSpendMicro.mockResolvedValue(400_001);
      await expect(reserve(limits)).resolves.toBeNull();
    });

    it('counts concurrent reservations: one proceeds, the other is refused', async () => {
      const { limits } = setup();
      const results = await Promise.all([reserve(limits), reserve(limits)]);
      expect(results.filter(Boolean)).toHaveLength(1);
    });

    it('frees the room after a release, as after a failed call', async () => {
      const { limits } = setup();
      const first = await reserve(limits);
      await expect(reserve(limits)).resolves.toBeNull();
      first?.release();
      await expect(reserve(limits)).resolves.not.toBeNull();
    });

    it('releases only once', async () => {
      const { limits } = setup();
      const first = await reserve(limits);
      const second = await reserve(limits, { amountMicro: 400_000 });
      first?.release();
      first?.release();
      await expect(
        reserve(limits, { amountMicro: 600_001 }),
      ).resolves.toBeNull();
      second?.release();
    });

    it('applies the cap across campaigns', async () => {
      const { limits, usage } = setup();
      usage.profileMonthSpendMicro.mockResolvedValue(5_000_000);
      await expect(
        reserve(limits, {
          campaignId: OTHER_CAMPAIGN_ID,
          profile: makeProfile({
            id: 'paid',
            prices: PAID_PRICES,
            monthlyCapUsd: 5,
          }),
          limits: makeLimits({ monthlyBudgetUsd: 100 }),
          amountMicro: 1,
        }),
      ).resolves.toBeNull();
    });

    it('counts reservations of other campaigns against the cap', async () => {
      const { limits } = setup();
      const profile = makeProfile({
        id: 'paid',
        prices: PAID_PRICES,
        monthlyCapUsd: 1,
      });
      const roomy = makeLimits({ monthlyBudgetUsd: 100 });
      await expect(
        reserve(limits, { profile, limits: roomy }),
      ).resolves.not.toBeNull();
      await expect(
        reserve(limits, {
          campaignId: OTHER_CAMPAIGN_ID,
          profile,
          limits: roomy,
        }),
      ).resolves.toBeNull();
    });

    it('ignores a null cap', async () => {
      const { limits, usage } = setup();
      usage.profileMonthSpendMicro.mockResolvedValue(99_000_000);
      await expect(reserve(limits)).resolves.not.toBeNull();
    });
  });

  describe('isBudgetExhausted', () => {
    const exhausted = (
      service: AiLimitsService,
      monthlyBudgetUsd: number,
      profile = paid,
    ) =>
      service.isBudgetExhausted({
        campaignId: CAMPAIGN_ID,
        profile,
        limits: makeLimits({ monthlyBudgetUsd }),
      });

    it('is true for a paid profile on a zero budget', async () => {
      await expect(exhausted(setup().limits, 0)).resolves.toBe(true);
    });

    it('is false for a free profile on a zero budget', async () => {
      await expect(exhausted(setup().limits, 0, free)).resolves.toBe(false);
    });

    it('is false with room left, and leaves no reservation behind', async () => {
      const { limits } = setup();
      await expect(exhausted(limits, 1)).resolves.toBe(false);
      await expect(
        limits.reserve({
          campaignId: CAMPAIGN_ID,
          profile: paid,
          limits: makeLimits({ monthlyBudgetUsd: 1 }),
          amountMicro: 1_000_000,
        }),
      ).resolves.not.toBeNull();
    });
  });
});
