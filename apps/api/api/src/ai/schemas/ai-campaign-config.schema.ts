import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type AiCampaignConfigDocument = AiCampaignConfig & Document;

export const AI_TASKS = [
  'assistant',
  'chronicler',
  'personality_meta',
  'personality_ingame',
  'guardian',
  'public_lore',
] as const;
export type AiTask = (typeof AI_TASKS)[number];

export type AiAssignments = Partial<Record<AiTask, string>>;

/** A zero budget blocks paid profiles until the master sets one; free ones keep working. */
export const DEFAULT_AI_LIMITS = {
  requestsPerMinutePerUser: 10,
  tokensPerDayPerUser: 50000,
  maxPendingPerUser: 1,
  monthlyBudgetUsd: 0,
};

export type AiLimits = typeof DEFAULT_AI_LIMITS;

@Schema({ _id: false })
export class AiCampaignLimits implements AiLimits {
  @Prop({ default: DEFAULT_AI_LIMITS.requestsPerMinutePerUser })
  requestsPerMinutePerUser: number;

  @Prop({ default: DEFAULT_AI_LIMITS.tokensPerDayPerUser })
  tokensPerDayPerUser: number;

  @Prop({ default: DEFAULT_AI_LIMITS.maxPendingPerUser })
  maxPendingPerUser: number;

  @Prop({ default: DEFAULT_AI_LIMITS.monthlyBudgetUsd })
  monthlyBudgetUsd: number;
}

export const AiCampaignLimitsSchema =
  SchemaFactory.createForClass(AiCampaignLimits);

/**
 * A campaign's AI setup. A missing document means no links, no assignments
 * and default limits, so existing campaigns need no migration.
 */
@Schema({
  timestamps: true,
  collection: 'ai_campaign_configs',
  minimize: false,
})
export class AiCampaignConfig {
  @Prop({ required: true, unique: true, type: Types.ObjectId })
  campaignId: Types.ObjectId;

  @Prop({ type: [String], default: [] })
  linkedProfileIds: string[];

  @Prop({ type: Object, default: {} })
  assignments: AiAssignments;

  @Prop({ type: AiCampaignLimitsSchema, default: () => ({}) })
  limits: AiCampaignLimits;

  createdAt: Date;
  updatedAt: Date;
}

export const AiCampaignConfigSchema =
  SchemaFactory.createForClass(AiCampaignConfig);
AiCampaignConfigSchema.index({ linkedProfileIds: 1 });
