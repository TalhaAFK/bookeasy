import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { createTimeOffSchema, TimeOffDto } from '@bookeasy/shared';
import type { BusinessContext } from '../businesses/business-access.guard';
import type { Parsed } from '../common/zod';
import type { TimeOff } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StaffService } from '../staff/staff.service';

@Injectable()
export class TimeOffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly staff: StaffService,
  ) {}

  /** Entries overlapping [from, to); both optional. */
  async list(businessId: string, from?: Date, to?: Date): Promise<TimeOffDto[]> {
    const rows = await this.prisma.timeOff.findMany({
      where: {
        businessId,
        ...(to ? { startsAt: { lt: to } } : {}),
        ...(from ? { endsAt: { gt: from } } : {}),
      },
      orderBy: { startsAt: 'asc' },
    });
    return rows.map(toTimeOffDto);
  }

  async create(
    ctx: BusinessContext,
    input: Parsed<typeof createTimeOffSchema>,
  ): Promise<TimeOffDto> {
    if (input.staffId) {
      this.staff.assertCanManageSchedule(ctx, input.staffId);
      await this.staff.findOwned(ctx.businessId, input.staffId);
    } else if (ctx.role !== 'OWNER') {
      throw new ForbiddenException('Only the business owner can close the whole business');
    }
    const row = await this.prisma.timeOff.create({
      data: {
        businessId: ctx.businessId,
        staffId: input.staffId ?? null,
        startsAt: new Date(input.startsAt),
        endsAt: new Date(input.endsAt),
        reason: input.reason ?? null,
      },
    });
    return toTimeOffDto(row);
  }

  async remove(ctx: BusinessContext, id: string): Promise<void> {
    const row = await this.prisma.timeOff.findFirst({ where: { id, businessId: ctx.businessId } });
    if (!row) throw new NotFoundException('Time off not found');
    if (row.staffId) this.staff.assertCanManageSchedule(ctx, row.staffId);
    else if (ctx.role !== 'OWNER')
      throw new ForbiddenException('Only the business owner can do this');
    await this.prisma.timeOff.delete({ where: { id } });
  }
}

function toTimeOffDto(t: TimeOff): TimeOffDto {
  return {
    id: t.id,
    staffId: t.staffId,
    startsAt: t.startsAt.toISOString(),
    endsAt: t.endsAt.toISOString(),
    reason: t.reason,
  };
}
