import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  loginSchema,
  registerSchema,
  type AuthResponse,
  type LoginInput,
  type MeResponse,
  type RegisterInput,
} from '@bookeasy/shared';
import type { Request, Response } from 'express';
import { ApiZodBody, zod } from '../common/zod';
import type { Env } from '../config/env';
import { CurrentUser, Public, type RequestUser } from './auth.decorators';
import { AuthService, type Session } from './auth.service';

export const REFRESH_COOKIE = 'bookeasy_rt';
const REFRESH_COOKIE_PATH = '/api/v1/auth';

/** Stricter than the global limit: slows down password guessing and mass sign-ups. */
const AUTH_RATE_LIMIT = { default: { limit: 10, ttl: 60_000 } };

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Public()
  @Throttle(AUTH_RATE_LIMIT)
  @Post('register')
  @ApiZodBody(registerSchema)
  async register(
    @Body(zod(registerSchema)) body: RegisterInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    return this.respondWithSession(res, await this.auth.register(body));
  }

  @Public()
  @Throttle(AUTH_RATE_LIMIT)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(loginSchema)
  async login(
    @Body(zod(loginSchema)) body: LoginInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    return this.respondWithSession(res, await this.auth.login(body));
  }

  /** Exchanges the httpOnly refresh cookie for a new access token (and a rotated cookie). */
  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResponse> {
    try {
      return this.respondWithSession(res, await this.auth.refresh(readRefreshCookie(req)));
    } catch (error) {
      this.clearRefreshCookie(res);
      throw error;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout(readRefreshCookie(req));
    this.clearRefreshCookie(res);
  }

  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() user: RequestUser): Promise<MeResponse> {
    return this.auth.me(user.id);
  }

  private respondWithSession(res: Response, session: Session): AuthResponse {
    // httpOnly: JavaScript (including injected scripts) can't read it.
    // SameSite=Lax: not sent on cross-site POSTs, which blocks CSRF against /refresh.
    // Path: only sent to the auth endpoints, not on every API call.
    res.cookie(REFRESH_COOKIE, session.refreshToken, {
      httpOnly: true,
      secure: this.config.get('NODE_ENV', { infer: true }) === 'production',
      sameSite: 'lax',
      path: REFRESH_COOKIE_PATH,
      expires: session.refreshExpiresAt,
    });
    return { accessToken: session.accessToken, user: session.user };
  }

  private clearRefreshCookie(res: Response): void {
    res.clearCookie(REFRESH_COOKIE, { path: REFRESH_COOKIE_PATH });
  }
}

function readRefreshCookie(req: Request): string | undefined {
  const cookies = req.cookies as Record<string, string | undefined> | undefined;
  return cookies?.[REFRESH_COOKIE];
}
