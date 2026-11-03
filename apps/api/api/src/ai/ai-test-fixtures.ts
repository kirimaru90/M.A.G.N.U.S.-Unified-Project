import { AiProfile } from './schemas/ai-profile.schema';
import {
  AiLimits,
  DEFAULT_AI_LIMITS,
} from './schemas/ai-campaign-config.schema';

export const CAMPAIGN_ID = '507f1f77bcf86cd799439011';
export const OTHER_CAMPAIGN_ID = '507f1f77bcf86cd799439012';
export const USER_ID = '507f1f77bcf86cd799439021';
export const OTHER_USER_ID = '507f1f77bcf86cd799439022';

/** A free local profile unless a spec says otherwise. Used by specs only. */
export function makeProfile(overrides: Partial<AiProfile> = {}): AiProfile {
  return {
    id: 'local',
    name: 'GPU casa',
    type: 'openai-compat',
    baseUrl: 'http://100.64.0.2:8080/v1',
    model: 'model-a',
    contextTokens: 16384,
    maxOutputTokens: 1024,
    maxConcurrent: 1,
    maxQueued: 10,
    timeoutMs: 120000,
    isEnabled: true,
    prices: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    monthlyCapUsd: null,
    apiKeyLast4: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  };
}

export const PAID_PRICES = {
  input: 3,
  output: 15,
  cacheRead: 0.3,
  cacheWrite: 3.75,
};

export function makeLimits(overrides: Partial<AiLimits> = {}): AiLimits {
  return { ...DEFAULT_AI_LIMITS, ...overrides };
}
