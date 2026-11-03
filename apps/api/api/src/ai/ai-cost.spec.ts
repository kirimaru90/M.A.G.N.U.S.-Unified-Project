import {
  costMicroUsd,
  estimatePromptTokens,
  estimateTokens,
  isPaid,
  microToUsd,
  nextUtcMonthStart,
  reservationMicroUsd,
  usdToMicro,
  utcDayStart,
  utcMonthStart,
} from './ai-cost';

const FREE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const PRICED = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };
const USAGE = {
  inputTokens: 1000,
  outputTokens: 200,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

describe('ai-cost', () => {
  describe('costMicroUsd', () => {
    it('computes the worked example of the spec', () => {
      expect(costMicroUsd(USAGE, PRICED)).toBe(6000);
    });

    it('prices cached tokens at their own price and not again as input', () => {
      const cost = costMicroUsd(
        {
          inputTokens: 100,
          outputTokens: 0,
          cacheReadTokens: 1000,
          cacheWriteTokens: 0,
        },
        PRICED,
      );
      expect(cost).toBe(100 * 3 + 1000 * 0.3);
    });

    it('prices cache writes', () => {
      expect(
        costMicroUsd(
          {
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 1000,
          },
          PRICED,
        ),
      ).toBe(3750);
    });

    it('costs nothing on zero prices', () => {
      expect(costMicroUsd(USAGE, FREE)).toBe(0);
    });

    it('always yields an integer', () => {
      const cost = costMicroUsd(
        { ...USAGE, inputTokens: 7 },
        { ...FREE, input: 0.123 },
      );
      expect(Number.isInteger(cost)).toBe(true);
    });

    it('prices estimated usage like reported usage', () => {
      const inputTokens = estimateTokens('x'.repeat(3000));
      expect(
        costMicroUsd({ ...USAGE, inputTokens, outputTokens: 0 }, PRICED),
      ).toBe(3000);
    });
  });

  describe('estimates', () => {
    it('divides characters by 3 and rounds up', () => {
      expect(estimateTokens('')).toBe(0);
      expect(estimateTokens('abc')).toBe(1);
      expect(estimateTokens('abcd')).toBe(2);
    });

    it('sums the characters of all messages before rounding', () => {
      expect(
        estimatePromptTokens([
          { role: 'system', content: 'ab' },
          { role: 'user', content: 'cd' },
        ]),
      ).toBe(2);
    });
  });

  describe('reservationMicroUsd', () => {
    it('covers the estimated input and the output limit', () => {
      expect(reservationMicroUsd(1000, 200, PRICED)).toBe(6000);
    });

    it('is zero on a free profile', () => {
      expect(reservationMicroUsd(1000, 200, FREE)).toBe(0);
    });

    it('is at least 1 on a profile with only cache prices', () => {
      expect(reservationMicroUsd(1000, 200, { ...FREE, cacheRead: 1 })).toBe(1);
    });
  });

  it.each([
    [FREE, false],
    [{ ...FREE, input: 1 }, true],
    [{ ...FREE, output: 1 }, true],
    [{ ...FREE, cacheRead: 1 }, true],
    [{ ...FREE, cacheWrite: 1 }, true],
  ])('isPaid(%j) is %s', (prices, expected) => {
    expect(isPaid(prices)).toBe(expected);
  });

  it('converts between USD and micro-USD', () => {
    expect(usdToMicro(1.5)).toBe(1_500_000);
    expect(microToUsd(6000)).toBe(0.006);
  });

  it('uses UTC day and month boundaries', () => {
    const now = new Date('2026-12-31T23:30:00.000-02:00');
    expect(utcDayStart(now).toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(utcMonthStart(now).toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(nextUtcMonthStart(now).toISOString()).toBe(
      '2027-02-01T00:00:00.000Z',
    );
  });
});
