import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Model, Types } from 'mongoose';
import { AiCampaignConfigService } from './ai-campaign-config.service';
import { AiProfilesService } from './ai-profiles.service';
import {
  AiCampaignConfig,
  AiCampaignConfigSchema,
  DEFAULT_AI_LIMITS,
} from './schemas/ai-campaign-config.schema';
import { CAMPAIGN_ID, OTHER_CAMPAIGN_ID } from './ai-test-fixtures';

describe('AiCampaignConfigService', () => {
  let mongod: MongoMemoryServer;
  let module: TestingModule;
  let service: AiCampaignConfigService;
  let configModel: Model<AiCampaignConfig>;
  const profiles = {
    getForUse: jest.fn((id: string) =>
      id === 'unknown'
        ? Promise.reject(new NotFoundException())
        : Promise.resolve({ id }),
    ),
  };

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    module = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongod.getUri()),
        MongooseModule.forFeature([
          { name: AiCampaignConfig.name, schema: AiCampaignConfigSchema },
        ]),
      ],
      providers: [
        AiCampaignConfigService,
        { provide: AiProfilesService, useValue: profiles },
      ],
    }).compile();
    service = module.get(AiCampaignConfigService);
    configModel = module.get(getModelToken(AiCampaignConfig.name));
    await configModel.init();
  }, 120000);

  afterAll(async () => {
    await module?.close();
    await mongod?.stop();
  });

  beforeEach(() => configModel.deleteMany({}));

  describe('defaults', () => {
    it('reads as no links, no assignments and default limits with no document', async () => {
      await expect(service.get(CAMPAIGN_ID)).resolves.toEqual({
        linkedProfileIds: [],
        assignments: {},
        limits: DEFAULT_AI_LIMITS,
      });
      expect(await configModel.countDocuments()).toBe(0);
    });

    it('has a zero budget and the specified limits by default', () => {
      expect(DEFAULT_AI_LIMITS).toEqual({
        requestsPerMinutePerUser: 10,
        tokensPerDayPerUser: 50000,
        maxPendingPerUser: 1,
        monthlyBudgetUsd: 0,
      });
    });
  });

  describe('links', () => {
    it('links once, however many times it is asked', async () => {
      await service.link(CAMPAIGN_ID, 'p');
      const config = await service.link(CAMPAIGN_ID, 'p');
      expect(config.linkedProfileIds).toEqual(['p']);
      expect(await configModel.countDocuments()).toBe(1);
    });

    it('stores default limits on the document a link creates', async () => {
      await service.link(CAMPAIGN_ID, 'p');
      const doc = await configModel
        .findOne({ campaignId: new Types.ObjectId(CAMPAIGN_ID) })
        .lean();
      expect(doc?.limits).toEqual(DEFAULT_AI_LIMITS);
    });

    it('rejects an unknown profile', async () => {
      await expect(service.link(CAMPAIGN_ID, 'unknown')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('does not spread a link to another campaign', async () => {
      await service.link(CAMPAIGN_ID, 'p');
      const other = await service.get(OTHER_CAMPAIGN_ID);
      expect(other.linkedProfileIds).toEqual([]);
    });

    it('unlinks idempotently, even with no document', async () => {
      await expect(service.unlink(CAMPAIGN_ID, 'p')).resolves.toBeUndefined();
      await service.link(CAMPAIGN_ID, 'p');
      await service.unlink(CAMPAIGN_ID, 'p');
      await service.unlink(CAMPAIGN_ID, 'p');
      expect((await service.get(CAMPAIGN_ID)).linkedProfileIds).toEqual([]);
    });

    it('removes only the assignments of the unlinked profile', async () => {
      await service.link(CAMPAIGN_ID, 'a');
      await service.link(CAMPAIGN_ID, 'b');
      await service.updateAssignments(CAMPAIGN_ID, {
        assistant: 'a',
        guardian: 'a',
        chronicler: 'b',
      });
      await service.unlink(CAMPAIGN_ID, 'a');
      const config = await service.get(CAMPAIGN_ID);
      expect(config.assignments).toEqual({ chronicler: 'b' });
      expect(config.linkedProfileIds).toEqual(['b']);
    });
  });

  describe('assignments', () => {
    beforeEach(() => service.link(CAMPAIGN_ID, 'p'));

    it('assigns a linked profile', async () => {
      const config = await service.updateAssignments(CAMPAIGN_ID, {
        assistant: 'p',
      });
      expect(config.assignments).toEqual({ assistant: 'p' });
    });

    it('removes an assignment on null', async () => {
      await service.updateAssignments(CAMPAIGN_ID, { assistant: 'p' });
      const config = await service.updateAssignments(CAMPAIGN_ID, {
        assistant: null,
      });
      expect(config.assignments).toEqual({});
    });

    it('rejects an unlinked profile and changes nothing', async () => {
      await service.updateAssignments(CAMPAIGN_ID, { assistant: 'p' });
      await expect(
        service.updateAssignments(CAMPAIGN_ID, {
          chronicler: 'p',
          assistant: 'other',
        }),
      ).rejects.toMatchObject({ status: 400 });
      expect((await service.get(CAMPAIGN_ID)).assignments).toEqual({
        assistant: 'p',
      });
    });

    it('rejects an unknown task and changes nothing', async () => {
      await expect(
        service.updateAssignments(CAMPAIGN_ID, {
          assistant: 'p',
          oracolo: 'p',
        }),
      ).rejects.toMatchObject({ status: 400 });
      expect((await service.get(CAMPAIGN_ID)).assignments).toEqual({});
    });

    it('ignores absent tasks, which a DTO carries as undefined', async () => {
      await service.updateAssignments(CAMPAIGN_ID, { assistant: 'p' });
      const config = await service.updateAssignments(CAMPAIGN_ID, {
        assistant: undefined,
        guardian: 'p',
      });
      expect(config.assignments).toEqual({ assistant: 'p', guardian: 'p' });
    });

    it('accepts an empty body', async () => {
      await expect(
        service.updateAssignments(CAMPAIGN_ID, {}),
      ).resolves.toMatchObject({ assignments: {} });
    });
  });

  describe('limits', () => {
    it('updates only what is sent', async () => {
      const config = await service.updateLimits(CAMPAIGN_ID, {
        monthlyBudgetUsd: 10,
        requestsPerMinutePerUser: undefined,
      });
      expect(config.limits).toEqual({
        ...DEFAULT_AI_LIMITS,
        monthlyBudgetUsd: 10,
      });
    });

    it('accepts an empty body', async () => {
      await expect(
        service.updateLimits(CAMPAIGN_ID, {}),
      ).resolves.toMatchObject({ limits: DEFAULT_AI_LIMITS });
    });
  });
});
