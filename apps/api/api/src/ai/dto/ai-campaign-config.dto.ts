import {
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateIf,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const IfDefined = () => ValidateIf((_o, value) => value !== undefined);

const assignmentProperty = {
  type: String,
  nullable: true,
  description: 'A linked profile id, or null to remove the assignment',
};

/**
 * Maps tasks to a profile id or `null`. The global ValidationPipe forbids
 * unknown properties, so an unknown task is a 400 before reaching the service.
 */
export class UpdateAiAssignmentsDto {
  @ApiPropertyOptional(assignmentProperty)
  @IsOptional()
  @IsString()
  assistant?: string | null;

  @ApiPropertyOptional(assignmentProperty)
  @IsOptional()
  @IsString()
  chronicler?: string | null;

  @ApiPropertyOptional(assignmentProperty)
  @IsOptional()
  @IsString()
  personality_meta?: string | null;

  @ApiPropertyOptional(assignmentProperty)
  @IsOptional()
  @IsString()
  personality_ingame?: string | null;

  @ApiPropertyOptional(assignmentProperty)
  @IsOptional()
  @IsString()
  guardian?: string | null;

  @ApiPropertyOptional(assignmentProperty)
  @IsOptional()
  @IsString()
  public_lore?: string | null;
}

export class UpdateAiLimitsDto {
  @ApiPropertyOptional({ minimum: 1 })
  @IfDefined()
  @IsInt()
  @Min(1)
  requestsPerMinutePerUser?: number;

  @ApiPropertyOptional({ minimum: 1 })
  @IfDefined()
  @IsInt()
  @Min(1)
  tokensPerDayPerUser?: number;

  @ApiPropertyOptional({ minimum: 1 })
  @IfDefined()
  @IsInt()
  @Min(1)
  maxPendingPerUser?: number;

  @ApiPropertyOptional({ minimum: 0 })
  @IfDefined()
  @IsNumber()
  @Min(0)
  monthlyBudgetUsd?: number;
}

export class AiLimitsResponseDto {
  @ApiProperty()
  requestsPerMinutePerUser: number;

  @ApiProperty()
  tokensPerDayPerUser: number;

  @ApiProperty()
  maxPendingPerUser: number;

  @ApiProperty()
  monthlyBudgetUsd: number;
}

export class AiAssignmentsResponseDto {
  @ApiPropertyOptional()
  assistant?: string;

  @ApiPropertyOptional()
  chronicler?: string;

  @ApiPropertyOptional()
  personality_meta?: string;

  @ApiPropertyOptional()
  personality_ingame?: string;

  @ApiPropertyOptional()
  guardian?: string;

  @ApiPropertyOptional()
  public_lore?: string;
}

export class AiCampaignConfigResponseDto {
  @ApiProperty({ type: [String] })
  linkedProfileIds: string[];

  @ApiProperty({ type: AiAssignmentsResponseDto })
  assignments: AiAssignmentsResponseDto;

  @ApiProperty({ type: AiLimitsResponseDto })
  limits: AiLimitsResponseDto;
}
