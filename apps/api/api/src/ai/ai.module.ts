import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AiProfile, AiProfileSchema } from './schemas/ai-profile.schema';
import {
  AiCampaignConfig,
  AiCampaignConfigSchema,
} from './schemas/ai-campaign-config.schema';
import {
  AiUsageEvent,
  AiUsageEventSchema,
} from './schemas/ai-usage-event.schema';
import { Campaign, CampaignSchema } from '../campaigns/schemas/campaign.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { CampaignAccessGuard } from '../common/guards/campaign-access.guard';
import { LLM_ADAPTER_FACTORY, LlmAdapterFactory } from './adapters/llm-adapter';
import { AnthropicAdapter } from './adapters/anthropic.adapter';
import { OpenAiCompatAdapter } from './adapters/openai-compat.adapter';
import { AiProfilesService } from './ai-profiles.service';
import { AiCampaignConfigService } from './ai-campaign-config.service';
import { AiAvailabilityService } from './ai-availability.service';
import { AiUsageService } from './ai-usage.service';
import { AiLimitsService } from './ai-limits.service';
import { AiQueue } from './ai-queue';
import { AiGatewayService } from './ai-gateway.service';
import { AiProfilesController } from './ai-profiles.controller';
import { AiCampaignController } from './ai-campaign.controller';

const anthropic = new AnthropicAdapter();
const openAiCompat = new OpenAiCompatAdapter();
const adapterFactory: LlmAdapterFactory = (type) =>
  type === 'anthropic' ? anthropic : openAiCompat;

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AiProfile.name, schema: AiProfileSchema },
      { name: AiCampaignConfig.name, schema: AiCampaignConfigSchema },
      { name: AiUsageEvent.name, schema: AiUsageEventSchema },
      // CampaignAccessGuard injects the Campaign model, so it has to resolve here.
      { name: Campaign.name, schema: CampaignSchema },
      // Usage rows grouped by user carry the username.
      { name: User.name, schema: UserSchema },
    ]),
  ],
  providers: [
    { provide: LLM_ADAPTER_FACTORY, useValue: adapterFactory },
    AiProfilesService,
    AiCampaignConfigService,
    AiAvailabilityService,
    AiUsageService,
    AiLimitsService,
    AiQueue,
    AiGatewayService,
    CampaignAccessGuard,
  ],
  controllers: [AiProfilesController, AiCampaignController],
  exports: [AiGatewayService],
})
export class AiModule {}
