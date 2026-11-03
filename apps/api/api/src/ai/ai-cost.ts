import { LlmMessage, LlmUsage } from './adapters/llm-adapter';
import { AiProfilePrices } from './schemas/ai-profile.schema';

const CHARS_PER_TOKEN = 3;

/** Deliberately conservative: a false refusal is visible, a truncation is not. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

export function estimatePromptTokens(messages: LlmMessage[]): number {
  const characters = messages.reduce((sum, m) => sum + m.content.length, 0);
  return Math.ceil(characters / CHARS_PER_TOKEN);
}

export function isPaid(prices: AiProfilePrices): boolean {
  return (
    prices.input > 0 ||
    prices.output > 0 ||
    prices.cacheRead > 0 ||
    prices.cacheWrite > 0
  );
}

/**
 * Tokens times USD per million is already micro-USD. `inputTokens` excludes
 * cached tokens (see `LlmUsage`), so none of them is priced twice.
 */
export function costMicroUsd(usage: LlmUsage, prices: AiProfilePrices): number {
  return Math.round(
    usage.inputTokens * prices.input +
      usage.outputTokens * prices.output +
      usage.cacheReadTokens * prices.cacheRead +
      usage.cacheWriteTokens * prices.cacheWrite,
  );
}

/**
 * The most a request is expected to cost. At least 1 on a paid profile, so a
 * zero budget refuses it even when only its cache prices are set.
 */
export function reservationMicroUsd(
  estimatedInputTokens: number,
  maxOutputTokens: number,
  prices: AiProfilePrices,
): number {
  if (!isPaid(prices)) return 0;
  return Math.max(
    1,
    Math.ceil(
      estimatedInputTokens * prices.input + maxOutputTokens * prices.output,
    ),
  );
}

export function usdToMicro(usd: number): number {
  return Math.round(usd * 1_000_000);
}

export function microToUsd(micro: number): number {
  return micro / 1_000_000;
}

export function utcDayStart(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

export function utcMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export function nextUtcMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}
