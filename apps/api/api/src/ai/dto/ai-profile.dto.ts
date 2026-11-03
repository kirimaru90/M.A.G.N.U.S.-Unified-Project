import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AI_PROFILE_TYPES, AiProfileType } from '../schemas/ai-profile.schema';

/** Tailscale and local addresses have no TLD; `disallow_auth` keeps credentials out of a readable field. */
const BASE_URL_OPTIONS = {
  protocols: ['http', 'https'],
  require_protocol: true,
  require_tld: false,
  disallow_auth: true,
};

/** Absent is allowed, `null` is not: unlike `@IsOptional`, for non-nullable fields of a PATCH. */
const IfDefined = () => ValidateIf((_o, value) => value !== undefined);

const Trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

export class AiProfilePricesDto {
  @ApiPropertyOptional({ default: 0, description: 'USD per million tokens' })
  @IfDefined()
  @IsNumber()
  @Min(0)
  input?: number;

  @ApiPropertyOptional({ default: 0, description: 'USD per million tokens' })
  @IfDefined()
  @IsNumber()
  @Min(0)
  output?: number;

  @ApiPropertyOptional({ default: 0, description: 'USD per million tokens' })
  @IfDefined()
  @IsNumber()
  @Min(0)
  cacheRead?: number;

  @ApiPropertyOptional({ default: 0, description: 'USD per million tokens' })
  @IfDefined()
  @IsNumber()
  @Min(0)
  cacheWrite?: number;
}

/** The rule across `type`/`baseUrl` and `contextTokens`/`maxOutputTokens` is enforced by the service. */
export class CreateAiProfileDto {
  @ApiProperty()
  @Trim()
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ enum: AI_PROFILE_TYPES })
  @IsIn(AI_PROFILE_TYPES)
  type: AiProfileType;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Required for openai-compat, e.g. http://100.64.0.2:8080/v1',
  })
  @IsOptional()
  @IsUrl(BASE_URL_OPTIONS)
  baseUrl?: string | null;

  @ApiProperty()
  @Trim()
  @IsString()
  @IsNotEmpty()
  model: string;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  contextTokens: number;

  @ApiProperty({ minimum: 1, description: 'Lower than contextTokens' })
  @IsInt()
  @Min(1)
  maxOutputTokens: number;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IfDefined()
  @IsInt()
  @Min(1)
  maxConcurrent?: number;

  @ApiPropertyOptional({ minimum: 0, default: 10 })
  @IfDefined()
  @IsInt()
  @Min(0)
  maxQueued?: number;

  @ApiPropertyOptional({ minimum: 1, default: 120000 })
  @IfDefined()
  @IsInt()
  @Min(1)
  timeoutMs?: number;

  @ApiPropertyOptional({ default: true })
  @IfDefined()
  @IsBoolean()
  isEnabled?: boolean;

  @ApiPropertyOptional({ type: AiProfilePricesDto })
  @IfDefined()
  @ValidateNested()
  @Type(() => AiProfilePricesDto)
  prices?: AiProfilePricesDto;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  monthlyCapUsd?: number | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Write-only. Stored encrypted and never returned.',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  apiKey?: string | null;
}

/** Partial update. `apiKey`: absent keeps the key, a string replaces it, `null` clears it. */
export class UpdateAiProfileDto {
  @ApiPropertyOptional()
  @IfDefined()
  @Trim()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @ApiPropertyOptional({ enum: AI_PROFILE_TYPES })
  @IfDefined()
  @IsIn(AI_PROFILE_TYPES)
  type?: AiProfileType;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsUrl(BASE_URL_OPTIONS)
  baseUrl?: string | null;

  @ApiPropertyOptional()
  @IfDefined()
  @Trim()
  @IsString()
  @IsNotEmpty()
  model?: string;

  @ApiPropertyOptional({ minimum: 1 })
  @IfDefined()
  @IsInt()
  @Min(1)
  contextTokens?: number;

  @ApiPropertyOptional({ minimum: 1 })
  @IfDefined()
  @IsInt()
  @Min(1)
  maxOutputTokens?: number;

  @ApiPropertyOptional({ minimum: 1 })
  @IfDefined()
  @IsInt()
  @Min(1)
  maxConcurrent?: number;

  @ApiPropertyOptional({ minimum: 0 })
  @IfDefined()
  @IsInt()
  @Min(0)
  maxQueued?: number;

  @ApiPropertyOptional({ minimum: 1 })
  @IfDefined()
  @IsInt()
  @Min(1)
  timeoutMs?: number;

  @ApiPropertyOptional()
  @IfDefined()
  @IsBoolean()
  isEnabled?: boolean;

  @ApiPropertyOptional({ type: AiProfilePricesDto })
  @IfDefined()
  @ValidateNested()
  @Type(() => AiProfilePricesDto)
  prices?: AiProfilePricesDto;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  monthlyCapUsd?: number | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Absent keeps the key, a string replaces it, null clears it.',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  apiKey?: string | null;
}

export class AiProfilePricesResponseDto {
  @ApiProperty()
  input: number;

  @ApiProperty()
  output: number;

  @ApiProperty()
  cacheRead: number;

  @ApiProperty()
  cacheWrite: number;
}

export class AiProfileResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: AI_PROFILE_TYPES })
  type: AiProfileType;

  @ApiProperty({ type: String, nullable: true })
  baseUrl: string | null;

  @ApiProperty()
  model: string;

  @ApiProperty()
  contextTokens: number;

  @ApiProperty()
  maxOutputTokens: number;

  @ApiProperty()
  maxConcurrent: number;

  @ApiProperty()
  maxQueued: number;

  @ApiProperty()
  timeoutMs: number;

  @ApiProperty()
  isEnabled: boolean;

  @ApiProperty({ type: AiProfilePricesResponseDto })
  prices: AiProfilePricesResponseDto;

  @ApiProperty({ type: Number, nullable: true })
  monthlyCapUsd: number | null;

  @ApiProperty()
  hasApiKey: boolean;

  @ApiPropertyOptional()
  apiKeyLast4?: string;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}
