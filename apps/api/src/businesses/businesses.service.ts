import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import type { BusinessDto, createBusinessSchema, updateBusinessSchema } from '@bookeasy/shared';
import { isUniqueViolation } from '../common/prisma-exception.filter';
import type { Parsed } from '../common/zod';
import type { Business } from '../generated/prisma/client';
import { CustomerPayments } from '../billing/customer-payments.service';
import { PrismaService } from '../prisma/prisma.service';

const SLUG_TAKEN = 'This booking page address is already taken';

@Injectable()
export class BusinessesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: CustomerPayments,
  ) {}

  /**
   * Creates the business, makes the caller its owner and (for solo businesses) their staff
   * profile — in one transaction, so a failure never leaves a business without an owner.
   *
   * Only owners add businesses: a new sign-up (no business yet) creates their first one, and an
   * owner can add more, but a login that is only staff somewhere can't open businesses.
   */
  async create(userId: string, input: Parsed<typeof createBusinessSchema>): Promise<BusinessDto> {
    const roles = await this.prisma.membership.findMany({
      where: { userId },
      select: { role: true },
    });
    if (roles.length > 0 && !roles.some((m) => m.role === 'OWNER')) {
      throw new ForbiddenException('Only business owners can add a business');
    }
    const { ownerIsStaff, ...fields } = input;
    try {
      const business = await this.prisma.$transaction(async (tx) => {
        const owner = await tx.user.findUniqueOrThrow({ where: { id: userId } });
        // New-booking emails go to the owner until they set a business email in Settings.
        const email = fields.email ?? (looksLikeEmail(owner.email) ? owner.email : null);
        const created = await tx.business.create({ data: { ...fields, email } });
        await tx.membership.create({
          data: { userId, businessId: created.id, role: 'OWNER' },
        });
        if (ownerIsStaff) {
          await tx.staffMember.create({
            data: {
              businessId: created.id,
              userId,
              displayName: owner.name,
              email: owner.email,
            },
          });
        }
        return created;
      });
      return this.toDto(business);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(SLUG_TAKEN);
      throw error;
    }
  }

  async get(businessId: string): Promise<BusinessDto> {
    return this.toDto(await this.prisma.business.findUniqueOrThrow({ where: { id: businessId } }));
  }

  async update(
    businessId: string,
    input: Parsed<typeof updateBusinessSchema>,
  ): Promise<BusinessDto> {
    if (input.onlinePayments && input.onlinePayments !== 'OFF') {
      const current = await this.prisma.business.findUniqueOrThrow({ where: { id: businessId } });
      if (
        this.payments.account(current).status !== 'ACTIVE' ||
        !this.payments.account(current).available
      ) {
        throw new ConflictException('Set up a payment account before turning on card payments');
      }
    }
    try {
      const business = await this.prisma.business.update({
        where: { id: businessId },
        data: input,
      });
      return this.toDto(business);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(SLUG_TAKEN);
      throw error;
    }
  }

  private toDto(b: Business): BusinessDto {
    return toBusinessDto(b, this.payments.account(b));
  }
}

export function toBusinessDto(
  b: Business,
  paymentsAccount: BusinessDto['paymentsAccount'],
): BusinessDto {
  return {
    id: b.id,
    name: b.name,
    slug: b.slug,
    timezone: b.timezone,
    currency: b.currency,
    phone: b.phone,
    email: b.email,
    address: b.address,
    autoConfirm: b.autoConfirm,
    listed: b.listed,
    slotStepMinutes: b.slotStepMinutes,
    minLeadMinutes: b.minLeadMinutes,
    maxAdvanceDays: b.maxAdvanceDays,
    plan: b.plan,
    onlinePayments: b.onlinePayments,
    paymentsAccount,
  };
}

// TEMP(test-accounts): logins like "b1" aren't email addresses.
function looksLikeEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
