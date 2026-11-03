import type { Mock } from 'vitest';
import type { AiApiService } from '../../core/ai/ai-api.service';
import type {
  AiCampaignConfig,
  AiProfile,
  AiUsageReport,
  AiUsageRow,
} from '../../core/ai/ai.types';

/** One mock per method of the service; a spec fills in those it uses. */
export type AiApiMock = { [K in keyof AiApiService]: Mock };

export function makeProfile(overrides: Partial<AiProfile> = {}): AiProfile {
  return {
    id: 'p1',
    name: 'GPU casa',
    type: 'openai-compat',
    baseUrl: 'http://100.64.0.2:8080/v1',
    model: 'gemma',
    contextTokens: 16384,
    maxOutputTokens: 1024,
    maxConcurrent: 1,
    maxQueued: 10,
    timeoutMs: 120000,
    isEnabled: true,
    prices: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    monthlyCapUsd: null,
    hasApiKey: false,
    createdAt: '2026-01-01T00:00:00Z' as unknown as string,
    updatedAt: '2026-01-01T00:00:00Z' as unknown as string,
    ...overrides,
  };
}

export function makeConfig(overrides: Partial<AiCampaignConfig> = {}): AiCampaignConfig {
  return {
    linkedProfileIds: [],
    assignments: {},
    limits: {
      requestsPerMinutePerUser: 10,
      tokensPerDayPerUser: 50000,
      maxPendingPerUser: 1,
      monthlyBudgetUsd: 0,
    },
    ...overrides,
  };
}

export function makeRow(overrides: Partial<AiUsageRow> = {}): AiUsageRow {
  return {
    key: 'assistant',
    requests: 2,
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 10,
    cacheWriteTokens: 5,
    costUsd: 0.5,
    avgLatencyMs: 200,
    failed: 1,
    ...overrides,
  };
}

export function makeReport(overrides: Partial<AiUsageReport> = {}): AiUsageReport {
  return {
    from: '2026-11-01T00:00:00Z' as unknown as string,
    to: '2026-12-01T00:00:00Z' as unknown as string,
    groupBy: 'task',
    totals: {
      requests: 2,
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 10,
      cacheWriteTokens: 5,
      costUsd: 0.5,
      avgLatencyMs: 200,
      failed: 1,
    },
    rows: [makeRow()],
    budget: { monthSpendUsd: 4, monthlyBudgetUsd: 10 },
    ...overrides,
  };
}

export const EMPTY_TOTALS: AiUsageReport['totals'] = {
  requests: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0,
  avgLatencyMs: 0,
  failed: 0,
};
