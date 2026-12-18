import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  minutesToTime,
  timeToMinutes,
  type createStaffAccountSchema,
  type createStaffSchema,
  type StaffDto,
  type updateStaffSchema,
  type weeklyHoursSchema,
  type WorkingInterval,
} from '@bookeasy/shared';
import { PasswordService } from '../auth/password.service';
import { PlanLimits } from '../billing/plan-limits.service';
import type { BusinessContext } from '../businesses/business-access.guard';
import { isUniqueViolation } from '../common/prisma-exception.filter';
import type { Parsed } from '../common/zod';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const staffInclude = { services: { select: { serviceId: true } } } as const;
type StaffWithServices = Prisma.StaffMemberGetPayload<{ include: typeof staffInclude }>;

@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly limits: PlanLimits,
  ) {}

  async list(ctx: BusinessContext, includeInactive: boolean): Promise<StaffDto[]> {
    const staff = await this.prisma.staffMember.findMany({
      where: { businessId: ctx.businessId, ...(includeInactive ? {} : { isActive: true }) },
      include: staffInclude,
      orderBy: [{ isActive: 'desc' }, { displayName: 'asc' }],
    });
    return staff.map((s) => toStaffDto(s, ctx.userId));
  }

  async get(ctx: BusinessContext, staffId: string): Promise<StaffDto> {
    return toStaffDto(await this.findOwned(ctx.businessId, staffId), ctx.userId);
  }

  async create(ctx: BusinessContext, input: Parsed<typeof createStaffSchema>): Promise<StaffDto> {
    const { serviceIds, ...fields } = input;
    await this.assertServicesBelong(ctx.businessId, serviceIds);
    await this.limits.assertCanAddStaff(ctx.businessId);
    const staff = await this.prisma.staffMember.create({
      data: {
        ...fields,
        businessId: ctx.businessId,
        services: { create: serviceIds.map((serviceId) => ({ serviceId })) },
      },
      include: staffInclude,
    });
    return toStaffDto(staff, ctx.userId);
  }

  async update(
    ctx: BusinessContext,
    staffId: string,
    input: Parsed<typeof updateStaffSchema>,
  ): Promise<StaffDto> {
    const existing = await this.findOwned(ctx.businessId, staffId);
    if (input.isActive && !existing.isActive) await this.limits.assertCanAddStaff(ctx.businessId);
    const staff = await this.prisma.staffMember.update({
      where: { id: staffId },
      data: input,
      include: staffInclude,
    });
    return toStaffDto(staff, ctx.userId);
  }

  /** Soft delete; a deactivated staff member also loses dashboard access (see the guard). */
  async deactivate(ctx: BusinessContext, staffId: string): Promise<void> {
    await this.findOwned(ctx.businessId, staffId);
    await this.prisma.staffMember.update({ where: { id: staffId }, data: { isActive: false } });
  }

  /** Replaces the set of services this person performs. */
  async setServices(
    ctx: BusinessContext,
    staffId: string,
    serviceIds: string[],
  ): Promise<StaffDto> {
    await this.findOwned(ctx.businessId, staffId);
    const unique = [...new Set(serviceIds)];
    await this.assertServicesBelong(ctx.businessId, unique);
    const staff = await this.prisma.$transaction(async (tx) => {
      await tx.staffService.deleteMany({ where: { staffId } });
      await tx.staffService.createMany({
        data: unique.map((serviceId) => ({ staffId, serviceId })),
      });
      return tx.staffMember.findUniqueOrThrow({ where: { id: staffId }, include: staffInclude });
    });
    return toStaffDto(staff, ctx.userId);
  }

  /**
   * Gives a staff member their own login. The owner sets a temporary password and shares
   * it; an emailed invite link replaces this once the email queue exists (M5).
   */
  async createAccount(
    ctx: BusinessContext,
    staffId: string,
    input: Parsed<typeof createStaffAccountSchema>,
  ): Promise<StaffDto> {
    const existing = await this.findOwned(ctx.businessId, staffId);
    if (existing.userId) throw new ConflictException('This staff member already has a login');

    const passwordHash = await this.passwords.hash(input.password);
    try {
      const staff = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { email: input.email, name: existing.displayName, passwordHash },
        });
        await tx.membership.create({
          data: { userId: user.id, businessId: ctx.businessId, role: 'STAFF' },
        });
        return tx.staffMember.update({
          where: { id: staffId },
          data: { userId: user.id, email: input.email },
          include: staffInclude,
        });
      });
      return toStaffDto(staff, ctx.userId);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('An account with this email already exists');
      }
      throw error;
    }
  }

  async getHours(ctx: BusinessContext, staffId: string): Promise<WorkingInterval[]> {
    await this.findOwned(ctx.businessId, staffId);
    const rows = await this.prisma.workingHours.findMany({
      where: { staffId },
      orderBy: [{ weekday: 'asc' }, { startMinute: 'asc' }],
    });
    return rows.map((r) => ({
      weekday: r.weekday,
      start: minutesToTime(r.startMinute),
      end: minutesToTime(r.endMinute),
    }));
  }

  /**
   * PUT semantics: the request is the whole week. Delete-and-insert in one transaction is
   * simpler and safer than diffing individual intervals, and the week is at most ~40 rows.
   */
  async setHours(
    ctx: BusinessContext,
    staffId: string,
    input: Parsed<typeof weeklyHoursSchema>,
  ): Promise<WorkingInterval[]> {
    this.assertCanManageSchedule(ctx, staffId);
    await this.findOwned(ctx.businessId, staffId);
    await this.prisma.$transaction([
      this.prisma.workingHours.deleteMany({ where: { staffId } }),
      this.prisma.workingHours.createMany({
        data: input.intervals.map((i) => ({
          staffId,
          weekday: i.weekday,
          startMinute: timeToMinutes(i.start),
          endMinute: timeToMinutes(i.end),
        })),
      }),
    ]);
    return this.getHours(ctx, staffId);
  }

  /** Owners manage everyone's schedule; staff manage only their own. */
  assertCanManageSchedule(ctx: BusinessContext, staffId: string): void {
    if (ctx.role !== 'OWNER' && ctx.staffId !== staffId) {
      throw new ForbiddenException('You can only change your own schedule');
    }
  }

  async findOwned(businessId: string, staffId: string): Promise<StaffWithServices> {
    const staff = await this.prisma.staffMember.findFirst({
      where: { id: staffId, businessId },
      include: staffInclude,
    });
    if (!staff) throw new NotFoundException('Staff member not found');
    return staff;
  }

  /** Rejects service ids from another business (or that don't exist). */
  private async assertServicesBelong(businessId: string, serviceIds: string[]): Promise<void> {
    if (serviceIds.length === 0) return;
    const unique = [...new Set(serviceIds)];
    const count = await this.prisma.service.count({ where: { businessId, id: { in: unique } } });
    if (count !== unique.length) throw new BadRequestException('Unknown service id');
  }
}

function toStaffDto(s: StaffWithServices, currentUserId: string): StaffDto {
  return {
    id: s.id,
    displayName: s.displayName,
    email: s.email,
    isActive: s.isActive,
    hasAccount: s.userId !== null,
    isYou: s.userId === currentUserId,
    serviceIds: s.services.map((x) => x.serviceId),
  };
}
