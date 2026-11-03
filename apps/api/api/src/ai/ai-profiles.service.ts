import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { MongoServerError } from 'mongodb';
import { nanoid } from 'nanoid';
import { AiProfile } from './schemas/ai-profile.schema';
import {
  AiCampaignConfig,
  AiCampaignConfigDocument,
} from './schemas/ai-campaign-config.schema';
import {
  Campaign,
  CampaignDocument,
} from '../campaigns/schemas/campaign.schema';
import { CreateAiProfileDto, UpdateAiProfileDto } from './dto/ai-profile.dto';
import { AiSecretsKeyError, decryptSecret, encryptSecret } from './ai-crypto';
import { AiAvailabilityService } from './ai-availability.service';

const LAST4_MIN_KEY_LENGTH = 12;

/** Explicit whitelist: neither the key nor its ciphertext can reach a response. */
function toResponse(p: AiProfile) {
  return {
    id: p.id,
    name: p.name,
    type: p.type,
    baseUrl: p.baseUrl ?? null,
    model: p.model,
    contextTokens: p.contextTokens,
    maxOutputTokens: p.maxOutputTokens,
    maxConcurrent: p.maxConcurrent,
    maxQueued: p.maxQueued,
    timeoutMs: p.timeoutMs,
    isEnabled: p.isEnabled,
    prices: {
      input: p.prices.input,
      output: p.prices.output,
      cacheRead: p.prices.cacheRead,
      cacheWrite: p.prices.cacheWrite,
    },
    monthlyCapUsd: p.monthlyCapUsd ?? null,
    hasApiKey: !!p.encryptedApiKey,
    ...(p.apiKeyLast4 ? { apiKeyLast4: p.apiKeyLast4 } : {}),
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

/** DTO instances carry every declared field, as `undefined` when it was absent. */
function definedOnly<T extends object>(dto: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(dto).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
}

function assertProfileRules(p: {
  type: AiProfile['type'];
  baseUrl?: string | null;
  contextTokens: number;
  maxOutputTokens: number;
}) {
  if (p.type === 'openai-compat' && !p.baseUrl) {
    throw new BadRequestException('baseUrl is required for openai-compat');
  }
  if (p.maxOutputTokens >= p.contextTokens) {
    throw new BadRequestException(
      'maxOutputTokens must be lower than contextTokens',
    );
  }
}

@Injectable()
export class AiProfilesService {
  constructor(
    @InjectModel(AiProfile.name)
    private profileModel: Model<AiProfile>,
    @InjectModel(AiCampaignConfig.name)
    private configModel: Model<AiCampaignConfigDocument>,
    @InjectModel(Campaign.name)
    private campaignModel: Model<CampaignDocument>,
    private readonly config: ConfigService,
    private readonly availability: AiAvailabilityService,
  ) {}

  async list() {
    const profiles = await this.profileModel
      .find()
      .select('+encryptedApiKey')
      .sort({ name: 1 })
      .lean();
    return profiles.map(toResponse);
  }

  async get(profileId: string) {
    return toResponse(await this.getForUse(profileId));
  }

  /** Internal shape holding the ciphertext. Never return it from a controller. */
  async getForUse(profileId: string): Promise<AiProfile> {
    const profile = await this.findForUse(profileId);
    if (!profile) throw new NotFoundException('AI profile not found');
    return profile;
  }

  /** As `getForUse`, for callers where a missing profile is not an error. */
  async findForUse(profileId: string): Promise<AiProfile | null> {
    return this.profileModel
      .findOne({ id: profileId })
      .select('+encryptedApiKey')
      .lean();
  }

  /** The plaintext key for a provider call. Throws if it cannot be decrypted. */
  decryptApiKey(profile: AiProfile): string | undefined {
    if (!profile.encryptedApiKey) return undefined;
    return decryptSecret(profile.encryptedApiKey, this.secretsKey());
  }

  async create(dto: CreateAiProfileDto) {
    const { apiKey, prices, ...fields } = dto;
    assertProfileRules(fields);
    try {
      const created = await this.profileModel.create({
        ...definedOnly(fields),
        prices: definedOnly(prices ?? {}),
        id: nanoid(8),
        ...(apiKey ? this.encryptedFields(apiKey) : {}),
      });
      return toResponse(created.toObject());
    } catch (err) {
      throw this.mapDuplicateName(err);
    }
  }

  async update(profileId: string, dto: UpdateAiProfileDto) {
    const { apiKey, prices, ...rest } = dto;
    const fields = definedOnly(rest);
    const current = await this.getForUse(profileId);
    assertProfileRules({ ...current, ...fields });

    const $set: Record<string, unknown> = { ...fields };
    const $unset: Record<string, ''> = {};
    for (const [price, value] of Object.entries(definedOnly(prices ?? {}))) {
      $set[`prices.${price}`] = value;
    }
    if (typeof apiKey === 'string') {
      Object.assign($set, this.encryptedFields(apiKey));
    } else if (apiKey === null) {
      $set.apiKeyLast4 = null;
      $unset.encryptedApiKey = '';
    }

    try {
      const updated = await this.profileModel
        .findOneAndUpdate(
          { id: profileId },
          { $set, ...(Object.keys($unset).length ? { $unset } : {}) },
          { returnDocument: 'after' },
        )
        .select('+encryptedApiKey')
        .lean();
      if (!updated) throw new NotFoundException('AI profile not found');
      // URL, key or model may have changed: the cached probe no longer applies.
      this.availability.invalidate(profileId);
      return toResponse(updated);
    } catch (err) {
      throw this.mapDuplicateName(err);
    }
  }

  async delete(profileId: string) {
    await this.getForUse(profileId);
    const linked = await this.configModel
      .find({ linkedProfileIds: profileId })
      .select('campaignId')
      .lean();
    if (linked.length > 0) {
      const campaigns = await this.campaignModel
        .find({ _id: { $in: linked.map((c) => c.campaignId) } })
        .select('name')
        .lean<{ _id: Types.ObjectId; name: string }[]>();
      if (campaigns.length > 0) {
        throw new ConflictException({
          statusCode: 409,
          message: 'AI profile is linked to campaigns',
          campaigns: campaigns.map((c) => ({
            id: String(c._id),
            name: c.name,
          })),
        });
      }
    }
    await this.profileModel.deleteOne({ id: profileId });
    this.availability.invalidate(profileId);
  }

  private encryptedFields(apiKey: string) {
    try {
      return {
        encryptedApiKey: encryptSecret(apiKey, this.secretsKey()),
        apiKeyLast4:
          apiKey.length >= LAST4_MIN_KEY_LENGTH ? apiKey.slice(-4) : null,
      };
    } catch (err) {
      if (err instanceof AiSecretsKeyError) {
        throw new ServiceUnavailableException(err.message);
      }
      throw err;
    }
  }

  private secretsKey() {
    return this.config.get<string>('ai.secretsKey');
  }

  private mapDuplicateName(err: unknown) {
    if (err instanceof MongoServerError && err.code === 11000) {
      return new ConflictException('An AI profile with this name exists');
    }
    return err;
  }
}
