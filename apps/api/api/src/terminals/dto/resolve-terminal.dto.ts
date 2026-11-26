import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  Validate,
} from 'class-validator';

@ValidatorConstraint({ name: 'exactlyOneTarget', async: false })
class ExactlyOneTarget implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments): boolean {
    const o = args.object as Record<string, unknown>;
    const hasHidden = o.hiddenId !== undefined && o.hiddenId !== null;
    const hasId = o.terminalId !== undefined && o.terminalId !== null;
    return hasHidden !== hasId;
  }

  defaultMessage(): string {
    return 'exactly one of hiddenId or terminalId must be provided';
  }
}

export class ResolveTerminalDto {
  @ApiPropertyOptional({ description: 'Hidden-archive name to unlock' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  hiddenId?: string;

  @ApiPropertyOptional({ description: 'Terminal id (public QR codes)' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  terminalId?: string;

  // Runs regardless of the optional fields, so `{}` is rejected too.
  @Validate(ExactlyOneTarget)
  private readonly _exactlyOne?: never;
}
