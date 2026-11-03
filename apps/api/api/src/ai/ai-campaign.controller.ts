import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtRequiredGuard } from '../common/guards/jwt-required.guard';
import { CampaignAccessGuard } from '../common/guards/campaign-access.guard';
import { AdminGuard } from '../common/guards/admin.guard';
import { AuthenticatedUser } from '../auth/jwt.strategy';
import { AiCampaignConfigService } from './ai-campaign-config.service';
import { AiGatewayService } from './ai-gateway.service';
import { AiUsageService } from './ai-usage.service';
import {
  AiCampaignConfigResponseDto,
  UpdateAiAssignmentsDto,
  UpdateAiLimitsDto,
} from './dto/ai-campaign-config.dto';
import {
  AiAvailabilityResponseDto,
  AiTrialDto,
  AiTrialResponseDto,
} from './dto/ai-gateway.dto';
import { AiUsageQueryDto, AiUsageReportDto } from './dto/ai-usage.dto';

/** Enough to prove the path without a trial spending much of a budget. */
const TRIAL_MAX_OUTPUT_TOKENS = 256;

/** A campaign's links, assignments, limits, availability, trial and usage. */
@ApiTags('ai')
@ApiBearerAuth()
@Controller('campaigns/:campaignId/ai')
@UseGuards(JwtRequiredGuard, CampaignAccessGuard, AdminGuard)
export class AiCampaignController {
  constructor(
    private readonly configs: AiCampaignConfigService,
    private readonly gateway: AiGatewayService,
    private readonly usage: AiUsageService,
  ) {}

  @Get('config')
  @ApiOperation({ summary: 'Links, assignments and limits (admin)' })
  @ApiOkResponse({ type: AiCampaignConfigResponseDto })
  getConfig(@Param('campaignId') campaignId: string) {
    return this.configs.get(campaignId);
  }

  @Put('config/profiles/:profileId')
  @ApiOperation({ summary: 'Link a profile, idempotent (admin)' })
  @ApiOkResponse({ type: AiCampaignConfigResponseDto })
  @ApiResponse({ status: 404, description: 'Unknown profile' })
  link(
    @Param('campaignId') campaignId: string,
    @Param('profileId') profileId: string,
  ) {
    return this.configs.link(campaignId, profileId);
  }

  @Delete('config/profiles/:profileId')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Unlink a profile and drop its assignments, idempotent (admin)',
  })
  unlink(
    @Param('campaignId') campaignId: string,
    @Param('profileId') profileId: string,
  ) {
    return this.configs.unlink(campaignId, profileId);
  }

  @Patch('config/assignments')
  @ApiOperation({ summary: 'Assign tasks to linked profiles (admin)' })
  @ApiOkResponse({ type: AiCampaignConfigResponseDto })
  @ApiResponse({ status: 400, description: 'Unlinked profile or unknown task' })
  updateAssignments(
    @Param('campaignId') campaignId: string,
    @Body() dto: UpdateAiAssignmentsDto,
  ) {
    return this.configs.updateAssignments(campaignId, { ...dto });
  }

  @Patch('config/limits')
  @ApiOperation({ summary: 'Update per-user limits and budget (admin)' })
  @ApiOkResponse({ type: AiCampaignConfigResponseDto })
  updateLimits(
    @Param('campaignId') campaignId: string,
    @Body() dto: UpdateAiLimitsDto,
  ) {
    return this.configs.updateLimits(campaignId, dto);
  }

  @Get('availability')
  @ApiOperation({ summary: 'The state of every task (admin)' })
  @ApiOkResponse({ type: AiAvailabilityResponseDto })
  availability(@Param('campaignId') campaignId: string) {
    return this.gateway.availabilityOf(campaignId);
  }

  @Post('trial')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Run a generation through the whole gateway (admin)',
  })
  @ApiOkResponse({ type: AiTrialResponseDto })
  @ApiResponse({ status: 422, description: 'code: context_exceeded' })
  @ApiResponse({ status: 429, description: 'code: queue_full' })
  @ApiResponse({ status: 502, description: 'code: ai_provider_error' })
  @ApiResponse({ status: 503, description: 'code: ai_unavailable, with state' })
  @ApiResponse({ status: 504, description: 'code: ai_timeout' })
  trial(
    @Param('campaignId') campaignId: string,
    @Body() dto: AiTrialDto,
    @Request() req: { user: AuthenticatedUser },
  ) {
    return this.gateway.generate({
      campaignId,
      task: dto.task,
      userId: req.user.id,
      isAdmin: req.user.role === 'admin',
      messages: [{ role: 'user', content: dto.prompt }],
      maxOutputTokens: TRIAL_MAX_OUTPUT_TOKENS,
    });
  }

  @Get('usage')
  @ApiOperation({ summary: 'Aggregated usage and budget (admin)' })
  @ApiOkResponse({ type: AiUsageReportDto })
  async usageReport(
    @Param('campaignId') campaignId: string,
    @Query() query: AiUsageQueryDto,
  ) {
    const { limits } = await this.configs.get(campaignId);
    return this.usage.report(campaignId, limits, query);
  }
}
