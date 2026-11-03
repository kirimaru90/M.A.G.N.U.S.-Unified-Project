import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Model, Types } from 'mongoose';
import { AiProfilesService } from './ai-profiles.service';
import { AiAvailabilityService } from './ai-availability.service';
import { AiProfile, AiProfileSchema } from './schemas/ai-profile.schema';
import {
  AiCampaignConfig,
  AiCampaignConfigSchema,
} from './schemas/ai-campaign-config.schema';
import { Campaign, CampaignSchema } from '../campaigns/schemas/campaign.schema';
import { CreateAiProfileDto } from './dto/ai-profile.dto';

const KEY = Buffer.alloc(32, 7).toString('base64');
const API_KEY = 'sk-abcdefghijkl1234';

const LOCAL: CreateAiProfileDto = {
  name: 'GPU casa',
  type: 'openai-compat',
  baseUrl: 'http://100.64.0.2:8080/v1',
  model: 'gemma',
  contextTokens: 16384,
  maxOutputTokens: 1024,
};

describe('AiProfilesService', () => {
  let mongod: MongoMemoryServer;
  let module: TestingModule;
  let service: AiProfilesService;
  let profileModel: Model<AiProfile>;
  let configModel: Model<AiCampaignConfig>;
  let campaignModel: Model<Campaign>;
  let secretsKey: string | undefined;
  const availability = { invalidate: jest.fn() };

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    module = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongod.getUri()),
        MongooseModule.forFeature([
          { name: AiProfile.name, schema: AiProfileSchema },
          { name: AiCampaignConfig.name, schema: AiCampaignConfigSchema },
          { name: Campaign.name, schema: CampaignSchema },
        ]),
      ],
      providers: [
        AiProfilesService,
        { provide: AiAvailabilityService, useValue: availability },
        { provide: ConfigService, useValue: { get: () => secretsKey } },
      ],
    }).compile();
    service = module.get(AiProfilesService);
    profileModel = module.get(getModelToken(AiProfile.name));
    configModel = module.get(getModelToken(AiCampaignConfig.name));
    campaignModel = module.get(getModelToken(Campaign.name));
    await profileModel.init();
  }, 120000);

  afterAll(async () => {
    await module?.close();
    await mongod?.stop();
  });

  beforeEach(async () => {
    secretsKey = KEY;
    availability.invalidate.mockClear();
    await profileModel.deleteMany({});
    await configModel.deleteMany({});
    await campaignModel.deleteMany({});
  });

  const storedRaw = (id: string) =>
    profileModel.collection.findOne({ id }) as Promise<Record<string, unknown>>;

  /** The most direct check there is: the serialized object holds no trace of the key. */
  const expectNoKeyMaterial = async (id: string, returned: unknown) => {
    const { encryptedApiKey } = await storedRaw(id);
    const json = JSON.stringify(returned);
    expect(json).not.toContain(API_KEY);
    expect(json).not.toContain('encryptedApiKey');
    if (encryptedApiKey) expect(json).not.toContain(encryptedApiKey as string);
  };

  describe('create', () => {
    it('applies the defaults of a local profile', async () => {
      const created = await service.create(LOCAL);
      expect(created).toMatchObject({
        id: expect.any(String) as string,
        name: 'GPU casa',
        prices: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        maxConcurrent: 1,
        maxQueued: 10,
        timeoutMs: 120000,
        isEnabled: true,
        monthlyCapUsd: null,
        hasApiKey: false,
      });
      expect(created).not.toHaveProperty('_id');
      expect(created).not.toHaveProperty('__v');
    });

    it('requires a baseUrl for openai-compat', async () => {
      await expect(
        service.create({ ...LOCAL, baseUrl: undefined }),
      ).rejects.toMatchObject({ status: 400 });
    });

    it('does not require a baseUrl for anthropic', async () => {
      const created = await service.create({
        ...LOCAL,
        type: 'anthropic',
        baseUrl: undefined,
      });
      expect(created.baseUrl).toBeNull();
    });

    it('requires maxOutputTokens lower than contextTokens', async () => {
      await expect(
        service.create({ ...LOCAL, maxOutputTokens: LOCAL.contextTokens }),
      ).rejects.toMatchObject({ status: 400 });
    });

    it('answers 409 on a duplicate name', async () => {
      await service.create(LOCAL);
      await expect(service.create(LOCAL)).rejects.toMatchObject({
        status: 409,
      });
    });
  });

  describe('key handling', () => {
    it('stores a key encrypted and returns only its indicators', async () => {
      const created = await service.create({ ...LOCAL, apiKey: API_KEY });
      expect(created.hasApiKey).toBe(true);
      expect(created.apiKeyLast4).toBe('1234');

      const raw = await storedRaw(created.id);
      expect(JSON.stringify(raw)).not.toContain(API_KEY);
      expect(raw.encryptedApiKey).toEqual(expect.any(String) as string);
      await expectNoKeyMaterial(created.id, created);
    });

    it('omits the last four of a key under 12 characters', async () => {
      const created = await service.create({ ...LOCAL, apiKey: 'short-key' });
      expect(created.hasApiKey).toBe(true);
      expect(created).not.toHaveProperty('apiKeyLast4');
    });

    it('returns no key material from any read', async () => {
      const { id } = await service.create({ ...LOCAL, apiKey: API_KEY });
      await expectNoKeyMaterial(id, await service.get(id));
      await expectNoKeyMaterial(id, await service.list());
      await expectNoKeyMaterial(
        id,
        await service.update(id, { name: 'Altro' }),
      );
    });

    it('keeps ciphertext out of toJSON and of default queries', async () => {
      const { id } = await service.create({ ...LOCAL, apiKey: API_KEY });
      const byDefault = await profileModel.findOne({ id });
      expect(byDefault?.encryptedApiKey).toBeUndefined();
      const selected = await profileModel
        .findOne({ id })
        .select('+encryptedApiKey');
      const json = selected?.toJSON() as Record<string, unknown>;
      expect(selected?.encryptedApiKey).toEqual(expect.any(String) as string);
      expect(json).not.toHaveProperty('encryptedApiKey');
      expect(json).not.toHaveProperty('_id');
      expect(json).not.toHaveProperty('__v');
    });

    it('keeps the same key when apiKey is absent from a PATCH', async () => {
      const { id } = await service.create({ ...LOCAL, apiKey: API_KEY });
      const before = await storedRaw(id);
      const updated = await service.update(id, { name: 'Nuovo nome' });
      expect(updated.hasApiKey).toBe(true);
      expect((await storedRaw(id)).encryptedApiKey).toBe(
        before.encryptedApiKey,
      );
      expect(service.decryptApiKey(await service.getForUse(id))).toBe(API_KEY);
    });

    it('replaces the key when apiKey is a string', async () => {
      const { id } = await service.create({ ...LOCAL, apiKey: API_KEY });
      const updated = await service.update(id, {
        apiKey: 'sk-zzzzzzzzzzzz9999',
      });
      expect(updated.apiKeyLast4).toBe('9999');
      expect(service.decryptApiKey(await service.getForUse(id))).toBe(
        'sk-zzzzzzzzzzzz9999',
      );
    });

    it('clears the key when apiKey is null', async () => {
      const { id } = await service.create({ ...LOCAL, apiKey: API_KEY });
      const updated = await service.update(id, { apiKey: null });
      expect(updated.hasApiKey).toBe(false);
      expect(updated).not.toHaveProperty('apiKeyLast4');
      expect((await storedRaw(id)).encryptedApiKey).toBeUndefined();
      expect(
        service.decryptApiKey(await service.getForUse(id)),
      ).toBeUndefined();
    });

    it.each([
      ['missing', undefined],
      ['malformed', 'not-a-key'],
    ])('answers 503 and stores nothing with a %s secret', async (_l, key) => {
      secretsKey = key;
      await expect(
        service.create({ ...LOCAL, apiKey: API_KEY }),
      ).rejects.toMatchObject({ status: 503 });
      expect(await profileModel.countDocuments()).toBe(0);

      secretsKey = KEY;
      const { id } = await service.create(LOCAL);
      secretsKey = key;
      await expect(
        service.update(id, { name: 'Altro', apiKey: API_KEY }),
      ).rejects.toMatchObject({ status: 503 });
      expect((await service.get(id)).name).toBe('GPU casa');
    });

    it('still saves a profile with no key when the secret is missing', async () => {
      secretsKey = undefined;
      await expect(service.create(LOCAL)).resolves.toMatchObject({
        hasApiKey: false,
      });
    });
  });

  describe('update', () => {
    it('leaves absent fields alone, even as undefined DTO properties', async () => {
      const { id } = await service.create(LOCAL);
      const updated = await service.update(id, {
        name: 'Nuovo',
        model: undefined,
        contextTokens: undefined,
      });
      expect(updated).toMatchObject({
        name: 'Nuovo',
        model: 'gemma',
        contextTokens: 16384,
      });
    });

    it('merges a partial prices object', async () => {
      const { id } = await service.create({
        ...LOCAL,
        prices: { input: 3, output: 15 },
      });
      const updated = await service.update(id, { prices: { input: 5 } });
      expect(updated.prices).toEqual({
        input: 5,
        output: 15,
        cacheRead: 0,
        cacheWrite: 0,
      });
    });

    it('checks the rules against the resulting profile', async () => {
      const { id } = await service.create(LOCAL);
      await expect(
        service.update(id, { contextTokens: 1024 }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(service.update(id, { baseUrl: null })).rejects.toMatchObject(
        { status: 400 },
      );
    });

    it('invalidates the cached probe', async () => {
      const { id } = await service.create(LOCAL);
      await service.update(id, { baseUrl: 'http://100.64.0.3:8080/v1' });
      expect(availability.invalidate).toHaveBeenCalledWith(id);
    });

    it('answers 404 on an unknown profile', async () => {
      await expect(service.update('nope', { name: 'x' })).rejects.toMatchObject(
        { status: 404 },
      );
    });

    it('answers 409 on a name in use', async () => {
      await service.create(LOCAL);
      const other = await service.create({ ...LOCAL, name: 'Altro' });
      await expect(
        service.update(other.id, { name: LOCAL.name }),
      ).rejects.toMatchObject({ status: 409 });
    });
  });

  describe('delete', () => {
    it('deletes an unlinked profile', async () => {
      const { id } = await service.create(LOCAL);
      await service.delete(id);
      await expect(service.get(id)).rejects.toMatchObject({ status: 404 });
      expect(availability.invalidate).toHaveBeenCalledWith(id);
    });

    it('answers 404 on an unknown profile', async () => {
      await expect(service.delete('nope')).rejects.toMatchObject({
        status: 404,
      });
    });

    it('answers 409 naming the campaigns, and keeps the profile', async () => {
      const { id } = await service.create(LOCAL);
      const campaign = await campaignModel.create({ name: 'Mojave' });
      await configModel.create({
        campaignId: campaign._id,
        linkedProfileIds: [id],
      });
      await expect(service.delete(id)).rejects.toMatchObject({
        status: 409,
        response: {
          campaigns: [{ id: String(campaign._id), name: 'Mojave' }],
        },
      });
      await expect(service.get(id)).resolves.toMatchObject({ id });
    });

    it('is not blocked by a config whose campaign no longer exists', async () => {
      const { id } = await service.create(LOCAL);
      await configModel.create({
        campaignId: new Types.ObjectId(),
        linkedProfileIds: [id],
      });
      await expect(service.delete(id)).resolves.toBeUndefined();
    });
  });
});
