import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  Request,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ApiOperation,
  ApiTags,
  ApiBearerAuth,
  ApiResponse,
} from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { MintHandoffDto, RedeemHandoffDto } from './dto/handoff.dto';
import { JwtRequiredGuard } from '../common/guards/jwt-required.guard';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly jwtService: JwtService,
  ) {}

  @Post('login')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Real-user login — returns a 24h JWT (365 days with rememberMe)',
  })
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto.username, dto.password, dto.rememberMe);
  }

  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'Client-side logout (stateless, always 204)' })
  logout() {
    return;
  }

  @Post('handoff')
  @HttpCode(201)
  @UseGuards(JwtRequiredGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Mint a single-use 60s login handoff code (Pip-Boy → terminal emulator)',
  })
  @ApiResponse({ status: 201, description: '{ code, expiresIn: 60 }' })
  @ApiResponse({ status: 401, description: 'Unauthenticated' })
  mintHandoff(
    @Body() dto: MintHandoffDto,
    @Request() req: { user: { id: string } },
    @Headers('authorization') authorization?: string,
  ) {
    // The guard has already verified the token; decode it only to read `exp`.
    const token = authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const payload = this.jwtService.decode<{ exp?: number } | null>(token);
    if (!payload?.exp) throw new UnauthorizedException();
    return this.authService.mintHandoff(
      req.user.id,
      payload.exp,
      dto?.remember ?? false,
    );
  }

  @Post('handoff/redeem')
  @HttpCode(200)
  @ApiOperation({ summary: 'Redeem a login handoff code for a JWT' })
  @ApiResponse({
    status: 200,
    description: '{ accessToken, role, expiresIn, remember }',
  })
  @ApiResponse({ status: 401, description: 'Unknown, used or expired code' })
  redeemHandoff(@Body() dto: RedeemHandoffDto) {
    return this.authService.redeemHandoff(dto.code);
  }

  @Get('me')
  @UseGuards(JwtRequiredGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Current session info' })
  me(@Request() req: { user: { id: string } }) {
    return this.authService.me(req.user.id);
  }
}
