import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import {
  AuthHandoff,
  AuthHandoffDocument,
} from './schemas/auth-handoff.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import {
  Campaign,
  CampaignDocument,
} from '../campaigns/schemas/campaign.schema';
import {
  Character,
  CharacterDocument,
} from '../characters/schemas/character.schema';

const INVALID_CREDENTIALS = 'Invalid credentials';
const DEFAULT_TTL_SECONDS = 86400;
const REMEMBERED_TTL_SECONDS = 365 * 86400;
export const HANDOFF_TTL_SECONDS = 60;
const INVALID_HANDOFF = 'Invalid or expired handoff code';

function hashCode(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

@Injectable()
export class AuthService {
  constructor(
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    @InjectModel(Campaign.name) private campaignModel: Model<CampaignDocument>,
    @InjectModel(Character.name)
    private characterModel: Model<CharacterDocument>,
    private jwtService: JwtService,
    @InjectModel(AuthHandoff.name)
    private handoffModel?: Model<AuthHandoffDocument>,
  ) {}

  async login(username: string, password: string, rememberMe = false) {
    const user = await this.userModel.findOne({ username }).lean();
    if (!user) throw new UnauthorizedException(INVALID_CREDENTIALS);

    const match = await bcrypt.compare(password, user.passwordHash);
    if (!match) throw new UnauthorizedException(INVALID_CREDENTIALS);

    const expiresIn = rememberMe ? REMEMBERED_TTL_SECONDS : DEFAULT_TTL_SECONDS;
    const token = this.jwtService.sign(
      { sub: String(user._id), role: user.role },
      { expiresIn: rememberMe ? '365d' : '24h' },
    );
    return { accessToken: token, role: user.role, expiresIn };
  }

  /**
   * Mint a single-use, 60-second login handoff code for the caller.
   * `jwtExp` is the source token's `exp` (seconds since epoch).
   */
  async mintHandoff(userId: string, jwtExp: number, remember = false) {
    const code = randomBytes(32).toString('base64url');
    await this.handoffModel!.create({
      codeHash: hashCode(code),
      userId,
      remember,
      notAfter: new Date(jwtExp * 1000),
      expiresAt: new Date(Date.now() + HANDOFF_TTL_SECONDS * 1000),
    });
    return { code, expiresIn: HANDOFF_TTL_SECONDS };
  }

  /**
   * Exchange a handoff code for a JWT. The code is consumed atomically, so it
   * redeems at most once. Every failure is the same generic 401.
   */
  async redeemHandoff(code: string) {
    const now = Date.now();
    const record = await this.handoffModel!.findOneAndDelete({
      codeHash: hashCode(code),
      expiresAt: { $gt: new Date(now) },
    }).lean();
    if (!record) throw new UnauthorizedException(INVALID_HANDOFF);

    const user = await this.userModel.findById(record.userId).lean();
    if (!user) throw new UnauthorizedException(INVALID_HANDOFF);

    const nowSec = Math.floor(now / 1000);
    const lifetime = record.remember
      ? REMEMBERED_TTL_SECONDS
      : DEFAULT_TTL_SECONDS;
    const notAfterSec = Math.floor(new Date(record.notAfter).getTime() / 1000);
    const exp = Math.min(nowSec + lifetime, notAfterSec);
    const expiresIn = exp - nowSec;
    if (expiresIn <= 0) throw new UnauthorizedException(INVALID_HANDOFF);

    const accessToken = this.jwtService.sign(
      { sub: String(user._id), role: user.role },
      { expiresIn },
    );
    return {
      accessToken,
      role: user.role,
      expiresIn,
      remember: record.remember,
    };
  }

  async me(userId: string) {
    const user = await this.userModel
      .findById(userId)
      .select('-passwordHash')
      .lean();
    if (!user) throw new UnauthorizedException(INVALID_CREDENTIALS);

    let lastCampaignId = user.lastCampaignId ?? null;
    if (lastCampaignId !== null) {
      const exists = await this.campaignModel.exists({ _id: lastCampaignId });
      if (!exists) {
        await this.userModel.updateOne(
          { _id: user._id },
          { $set: { lastCampaignId: null } },
        );
        lastCampaignId = null;
      }
    }

    let lastCharacterId = user.lastCharacterId ?? null;
    if (lastCharacterId !== null) {
      const character = await this.characterModel
        .findById(lastCharacterId)
        .lean()
        .catch(() => null);
      const stillValid =
        character &&
        !character.isDeleted &&
        String(character.campaignId) === lastCampaignId;
      if (!stillValid) {
        await this.userModel.updateOne(
          { _id: user._id },
          { $set: { lastCharacterId: null } },
        );
        lastCharacterId = null;
      }
    }

    const rawUnlocks = user.unlockedHiddenIds;
    const unlockedHiddenIds: Record<string, string[]> =
      rawUnlocks instanceof Map
        ? Object.fromEntries(rawUnlocks)
        : (rawUnlocks ?? {});

    return {
      id: String(user._id),
      username: user.username,
      role: user.role,
      lastCampaignId,
      lastCharacterId,
      unlockedHiddenIds,
    };
  }
}
