import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type AuthHandoffDocument = AuthHandoff & Document;

/**
 * Single-use login handoff from the Pip-Boy to the terminal emulator.
 * Only the SHA-256 hash of the code is stored; the plaintext travels once,
 * in a URL fragment, and is never persisted or logged.
 */
@Schema({ collection: 'auth_handoffs', timestamps: false })
export class AuthHandoff {
  @Prop({ required: true, unique: true })
  codeHash: string;

  @Prop({ type: Types.ObjectId, required: true })
  userId: Types.ObjectId;

  @Prop({ required: true, default: false })
  remember: boolean;

  /** The source JWT's `exp`: the issued token must never outlive it. */
  @Prop({ type: Date, required: true })
  notAfter: Date;

  /** TTL index (expireAfterSeconds: 0) removes the record once it passes. */
  @Prop({ type: Date, required: true, index: { expireAfterSeconds: 0 } })
  expiresAt: Date;
}

export const AuthHandoffSchema = SchemaFactory.createForClass(AuthHandoff);
