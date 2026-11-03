import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AI_TASKS, AiTask } from '../schemas/ai-campaign-config.schema';
import { AI_STATES, AiState } from '../ai-availability.service';

export const AI_PROBE_STATES = [
  'available',
  'starting',
  'auth_error',
  'unreachable',
] as const;

export class AiTrialDto {
  @ApiProperty({ enum: AI_TASKS })
  @IsIn(AI_TASKS)
  task: AiTask;

  @ApiProperty({ maxLength: 2000 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  prompt: string;
}

export class AiUsageTokensDto {
  @ApiProperty()
  inputTokens: number;

  @ApiProperty()
  outputTokens: number;

  @ApiProperty()
  cacheReadTokens: number;

  @ApiProperty()
  cacheWriteTokens: number;
}

export class AiTrialResponseDto {
  @ApiProperty()
  text: string;

  @ApiProperty()
  profileName: string;

  @ApiProperty()
  model: string;

  @ApiProperty({ type: AiUsageTokensDto })
  usage: AiUsageTokensDto;

  @ApiProperty()
  costUsd: number;

  @ApiProperty()
  latencyMs: number;

  @ApiProperty()
  usageEstimated: boolean;
}

export class AiConnectionTestResponseDto {
  @ApiProperty({ enum: AI_PROBE_STATES })
  state: (typeof AI_PROBE_STATES)[number];

  @ApiProperty()
  latencyMs: number;

  @ApiProperty()
  modelFound: boolean;

  @ApiPropertyOptional()
  reason?: string;
}

export class AiTaskAvailabilityDto {
  @ApiProperty({ enum: AI_TASKS })
  task: AiTask;

  @ApiProperty({ enum: AI_STATES })
  state: AiState;

  @ApiProperty({ type: String, nullable: true })
  profileId: string | null;

  @ApiProperty({ type: String, nullable: true })
  profileName: string | null;
}

export class AiAvailabilityResponseDto {
  @ApiProperty({ type: [AiTaskAvailabilityDto] })
  tasks: AiTaskAvailabilityDto[];
}
