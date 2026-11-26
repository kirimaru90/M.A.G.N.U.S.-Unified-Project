import { IsBoolean, IsOptional, IsString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class MintHandoffDto {
  @ApiPropertyOptional({
    description:
      'Carry the "Ricordami" choice to the target app (365-day cap instead of 24h)',
  })
  @IsOptional()
  @IsBoolean()
  remember?: boolean;
}

export class RedeemHandoffDto {
  @ApiProperty({ description: 'Single-use code from POST /auth/handoff' })
  @IsString()
  code: string;
}
