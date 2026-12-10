import {
  applyDecorators,
  createParamDecorator,
  ForbiddenException,
  Injectable,
  NotFoundException,
  SetMetadata,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiBearerAuth, ApiNotFoundResponse, ApiParam } from '@nestjs/swagger';
import type { Role } from '@bookeasy/shared';
import { z } from 'zod';
import type { AuthenticatedRequest } from '../auth/auth.decorators';
import { PrismaService } from '../prisma/prisma.service';

/** The caller's relationship to the business in the URL, resolved by BusinessAccessGuard. */
export interface BusinessContext {
  businessId: string;
  userId: string;
  role: Role;
  /** The caller's own staff profile in this business, if they take appointments. */
  staffId: string | null;
}

interface BusinessRequest extends AuthenticatedRequest {
  business: BusinessContext;
}

const ROLES_KEY = 'roles';

/** Restricts a route to some roles. Without it, any member of the business may call it. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

export const CurrentBusiness = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): BusinessContext =>
    ctx.switchToHttp().getRequest<BusinessRequest>().business,
);

const uuid = z.uuid();

/**
 * Multi-tenancy boundary. Every business-scoped route has :businessId in its path; this
 * guard confirms the caller is a member and has a permitted role before any handler runs.
 * Handlers then filter every query by businessId, so one tenant can't touch another's data.
 */
@Injectable()
export class BusinessAccessGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<BusinessRequest>();
    const businessId = request.params.businessId;

    // 404, not 403, for businesses you don't belong to: don't confirm that an id exists.
    if (typeof businessId !== 'string' || !uuid.safeParse(businessId).success) {
      throw new NotFoundException('Business not found');
    }
    const membership = await this.prisma.membership.findUnique({
      where: { userId_businessId: { userId: request.user.id, businessId } },
    });
    if (!membership) throw new NotFoundException('Business not found');

    const staff = await this.prisma.staffMember.findFirst({
      where: { businessId, userId: request.user.id },
      select: { id: true, isActive: true },
    });
    // Deactivating a staff member revokes their access without deleting their history.
    if (membership.role === 'STAFF' && !staff?.isActive) {
      throw new NotFoundException('Business not found');
    }

    const allowed = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (allowed && !allowed.includes(membership.role)) {
      throw new ForbiddenException('Only the business owner can do this');
    }

    request.business = {
      businessId,
      userId: request.user.id,
      role: membership.role,
      staffId: staff?.id ?? null,
    };
    return true;
  }
}

/** Applies tenant access control plus the Swagger annotations every scoped controller needs. */
export const BusinessScoped = () =>
  applyDecorators(
    UseGuards(BusinessAccessGuard),
    ApiBearerAuth(),
    ApiParam({ name: 'businessId', format: 'uuid' }),
    ApiNotFoundResponse({ description: 'Business not found, or you are not a member' }),
  );
