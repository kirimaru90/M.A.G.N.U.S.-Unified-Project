import { IsIn, IsISO8601, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AI_USAGE_GROUPS, AiUsageGroup } from '../ai-usage.service';

export class AiUsageQueryDto {
  @ApiPropertyOptional({ description: 'Inclusive. Defaults to the UTC month' })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({ description: 'Exclusive. Defaults to the UTC month' })
  @IsOptional()
  @IsISO8601()
  to?: string;

  @ApiPropertyOptional({ enum: AI_USAGE_GROUPS, default: 'day' })
  @IsOptional()
  @IsIn(AI_USAGE_GROUPS)
  groupBy?: AiUsageGroup;
}

export class AiUsageTotalsDto {
  @ApiProperty()
  requests: number;

  @ApiProperty()
  inputTokens: number;

  @ApiProperty()
  outputTokens: number;

  @ApiProperty()
  cacheReadTokens: number;

  @ApiProperty()
  cacheWriteTokens: number;

  @ApiProperty({
    description: 'An estimate: the provider bill is authoritative',
  })
  costUsd: number;

  @ApiProperty({ description: 'Over successful calls only' })
  avgLatencyMs: number;

  @ApiProperty({ description: 'Failed or refused attempts' })
  failed: number;
}

export class AiUsageRowDto extends AiUsageTotalsDto {
  @ApiProperty({ description: 'Day, profile id, task or user id' })
  key: string;

  @ApiPropertyOptional({ description: 'With groupBy=profile' })
  profileName?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'With groupBy=user',
  })
  username?: string | null;
}

export class AiUsageBudgetDto {
  @ApiProperty()
  monthSpendUsd: number;

  @ApiProperty()
  monthlyBudgetUsd: number;
}

export class AiUsageReportDto {
  @ApiProperty()
  from: Date;

  @ApiProperty()
  to: Date;

  @ApiProperty({ enum: AI_USAGE_GROUPS })
  groupBy: AiUsageGroup;

  @ApiProperty({ type: AiUsageTotalsDto })
  totals: AiUsageTotalsDto;

  @ApiProperty({ type: [AiUsageRowDto] })
  rows: AiUsageRowDto[];

  @ApiProperty({ type: AiUsageBudgetDto })
  budget: AiUsageBudgetDto;
}

export class AiProfileUsageDto {
  @ApiProperty()
  profileId: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  monthSpendUsd: number;

  @ApiProperty({ type: Number, nullable: true })
  monthlyCapUsd: number | null;
}
