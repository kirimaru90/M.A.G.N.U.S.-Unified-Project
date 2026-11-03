import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

export const AI_PROFILE_TYPES = ['anthropic', 'openai-compat'] as const;
export type AiProfileType = (typeof AI_PROFILE_TYPES)[number];

/** USD per million tokens. All zero means a free local source. */
@Schema({ _id: false })
export class AiProfilePrices {
  @Prop({ default: 0 })
  input: number;

  @Prop({ default: 0 })
  output: number;

  @Prop({ default: 0 })
  cacheRead: number;

  @Prop({ default: 0 })
  cacheWrite: number;
}

export const AiProfilePricesSchema =
  SchemaFactory.createForClass(AiProfilePrices);

/** A global LLM source. It serves a campaign only once linked to it. */
@Schema({
  timestamps: true,
  collection: 'ai_profiles',
  toJSON: {
    transform: (_doc, ret: Record<string, unknown>) => {
      delete ret._id;
      delete ret.__v;
      delete ret.encryptedApiKey;
      return ret;
    },
  },
})
export class AiProfile {
  @Prop({ required: true, unique: true }) // server-minted nanoid
  id: string;

  @Prop({ required: true, unique: true })
  name: string;

  @Prop({ type: String, enum: AI_PROFILE_TYPES, required: true })
  type: AiProfileType;

  @Prop({ type: String, default: null })
  baseUrl: string | null;

  @Prop({ required: true })
  model: string;

  @Prop({ required: true })
  contextTokens: number;

  @Prop({ required: true })
  maxOutputTokens: number;

  @Prop({ default: 1 })
  maxConcurrent: number;

  @Prop({ default: 10 })
  maxQueued: number;

  @Prop({ default: 120000 })
  timeoutMs: number;

  @Prop({ default: true })
  isEnabled: boolean;

  @Prop({ type: AiProfilePricesSchema, default: () => ({}) })
  prices: AiProfilePrices;

  @Prop({ type: Number, default: null })
  monthlyCapUsd: number | null;

  /** Never selected by default; decrypted only to call the provider. */
  @Prop({ type: String, select: false })
  encryptedApiKey?: string;

  /** Absent for keys under 12 characters, where four would reveal too much. */
  @Prop({ type: String, default: null })
  apiKeyLast4: string | null;

  createdAt: Date;
  updatedAt: Date;
}

export const AiProfileSchema = SchemaFactory.createForClass(AiProfile);
