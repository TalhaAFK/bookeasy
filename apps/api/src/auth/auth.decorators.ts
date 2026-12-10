import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

/** The authenticated caller, attached to the request by JwtAuthGuard. */
export interface RequestUser {
  id: string;
  email: string;
}

export interface AuthenticatedRequest extends Request {
  user: RequestUser;
}

export const IS_PUBLIC_KEY = 'isPublic';

/**
 * Every route requires a valid access token unless marked @Public(). Secure by default:
 * forgetting a decorator fails closed (401), not open.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): RequestUser =>
    ctx.switchToHttp().getRequest<AuthenticatedRequest>().user,
);
