import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtRequiredGuard } from '../common/guards/jwt-required.guard';
import { AdminGuard } from '../common/guards/admin.guard';
import { AiProfilesService } from './ai-profiles.service';
import { AiAvailabilityService } from './ai-availability.service';
import { AiUsageService } from './ai-usage.service';
import {
  AiProfileResponseDto,
  CreateAiProfileDto,
  UpdateAiProfileDto,
} from './dto/ai-profile.dto';
import { AiConnectionTestResponseDto } from './dto/ai-gateway.dto';
import { AiProfileUsageDto } from './dto/ai-usage.dto';

/** The global registry of LLM sources. A profile serves a campaign only once linked. */
@ApiTags('ai')
@ApiBearerAuth()
@Controller('ai')
@UseGuards(JwtRequiredGuard, AdminGuard)
export class AiProfilesController {
  constructor(
    private readonly profiles: AiProfilesService,
    private readonly availability: AiAvailabilityService,
    private readonly usage: AiUsageService,
  ) {}

  @Get('profiles')
  @ApiOperation({ summary: 'List LLM profiles (admin)' })
  @ApiOkResponse({ type: [AiProfileResponseDto] })
  list() {
    return this.profiles.list();
  }

  @Post('profiles')
  @ApiOperation({ summary: 'Create an LLM profile (admin)' })
  @ApiCreatedResponse({ type: AiProfileResponseDto })
  @ApiResponse({ status: 409, description: 'Name already in use' })
  @ApiResponse({ status: 503, description: 'AI_SECRETS_KEY not configured' })
  create(@Body() dto: CreateAiProfileDto) {
    return this.profiles.create(dto);
  }

  @Get('profiles/:profileId')
  @ApiOperation({ summary: 'Get an LLM profile (admin)' })
  @ApiOkResponse({ type: AiProfileResponseDto })
  get(@Param('profileId') profileId: string) {
    return this.profiles.get(profileId);
  }

  @Patch('profiles/:profileId')
  @ApiOperation({ summary: 'Update an LLM profile (admin)' })
  @ApiOkResponse({ type: AiProfileResponseDto })
  @ApiResponse({ status: 409, description: 'Name already in use' })
  @ApiResponse({ status: 503, description: 'AI_SECRETS_KEY not configured' })
  update(
    @Param('profileId') profileId: string,
    @Body() dto: UpdateAiProfileDto,
  ) {
    return this.profiles.update(profileId, dto);
  }

  @Delete('profiles/:profileId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete an LLM profile (admin)' })
  @ApiResponse({ status: 409, description: 'Linked to the named campaigns' })
  delete(@Param('profileId') profileId: string) {
    return this.profiles.delete(profileId);
  }

  @Post('profiles/:profileId/test')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Test a connection: spends no tokens, records no usage (admin)',
  })
  @ApiOkResponse({ type: AiConnectionTestResponseDto })
  async test(@Param('profileId') profileId: string) {
    const profile = await this.profiles.getForUse(profileId);
    const { state, latencyMs, modelFound, reason } =
      await this.availability.test(profile);
    return { state, latencyMs, modelFound, ...(reason ? { reason } : {}) };
  }

  @Get('usage/profiles')
  @ApiOperation({ summary: "Each profile's month spend and cap (admin)" })
  @ApiOkResponse({ type: [AiProfileUsageDto] })
  usageByProfile() {
    return this.usage.profilesReport();
  }
}
