import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { AI_TASKS, AiTask } from './ai-campaign-config.schema';

export const AI_OUTCOMES = [
  'success',
  'provider_error',
  'timeout',
  'unavailable',
  'rate_limited',
  'tokens_exhausted',
  'budget_exhausted',
  'context_exceeded',
  'queue_full',
  'too_many_pending',
] as const;
export type AiOutcome = (typeof AI_OUTCOMES)[number];

/**
 * One gateway attempt. Facts are denormalised and the cost is stored, so a
 * later rename or price edit leaves history alone. It never holds prompt text,
 * generated text or credentials.
 */
@Schema({
  timestamps: { createdAt: true, updatedAt: false },
  collection: 'ai_usage_events',
})
export class AiUsageEvent {
  @Prop({ required: true, type: Types.ObjectId })
  campaignId: Types.ObjectId;

  @Prop({ required: true })
  profileId: string;

  @Prop({ required: true })
  profileName: string;

  @Prop({ required: true })
  model: string;

  @Prop({ type: String, enum: AI_TASKS, required: true })
  task: AiTask;

  @Prop({ required: true, type: Types.ObjectId })
  userId: Types.ObjectId;

  @Prop({ type: String, default: null })
  characterId: string | null;

  @Prop({ type: String, default: null })
  personalityId: string | null;

  @Prop({ default: 0 })
  inputTokens: number;

  @Prop({ default: 0 })
  outputTokens: number;

  @Prop({ default: 0 })
  cacheReadTokens: number;

  @Prop({ default: 0 })
  cacheWriteTokens: number;

  /** Integer USD micro-units, so sums do not drift. */
  @Prop({ default: 0 })
  costMicroUsd: number;

  @Prop({ default: 0 })
  latencyMs: number;

  @Prop({ default: false })
  usageEstimated: boolean;

  @Prop({ type: String, enum: AI_OUTCOMES, required: true })
  outcome: AiOutcome;

  createdAt: Date;
}

export const AiUsageEventSchema = SchemaFactory.createForClass(AiUsageEvent);
AiUsageEventSchema.index({ campaignId: 1, createdAt: 1 });
AiUsageEventSchema.index({ campaignId: 1, userId: 1, createdAt: 1 });
AiUsageEventSchema.index({ profileId: 1, createdAt: 1 });
