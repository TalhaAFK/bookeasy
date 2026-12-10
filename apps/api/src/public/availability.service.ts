import { Injectable, NotFoundException } from '@nestjs/common';
import type { availabilityQuerySchema, AvailabilityDto, PublicBusinessDto } from '@bookeasy/shared';
import type { Parsed } from '../common/zod';
import type { Business, Service } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { computeSlots, localDayRange, type Slot, type StaffSchedule } from '../slots/slot-engine';

const MINUTE = 60_000;

/** Everything the slot engine needs for one service on one local date. */
export interface SlotContext {
  business: Business;
  service: Service;
  schedules: StaffSchedule[];
  /** UTC bounds of the local date. */
  day: { start: Date; end: Date };
}

/**
 * Loads schedules and busy time from the database and asks the (pure) slot engine for free
 * slots. Used by the public availability endpoint and to validate bookings.
 */
@Injectable()
export class AvailabilityService {
  constructor(private readonly prisma: PrismaService) {}

  async findBusiness(slug: string): Promise<Business> {
    const business = await this.prisma.business.findUnique({ where: { slug } });
    if (!business) throw new NotFoundException('Booking page not found');
    return business;
  }

  async getPublicBusiness(slug: string): Promise<PublicBusinessDto> {
    const business = await this.findBusiness(slug);
    const staff = await this.prisma.staffMember.findMany({
      where: { businessId: business.id, isActive: true },
      include: {
        services: { where: { service: { isActive: true } }, select: { serviceId: true } },
      },
      orderBy: { displayName: 'asc' },
    });
    const bookable = staff.filter((s) => s.services.length > 0);
    const offered = new Set(bookable.flatMap((s) => s.services.map((x) => x.serviceId)));
    const services = await this.prisma.service.findMany({
      where: { businessId: business.id, isActive: true, id: { in: [...offered] } },
      orderBy: { name: 'asc' },
    });

    return {
      name: business.name,
      slug: business.slug,
      timezone: business.timezone,
      currency: business.currency,
      phone: business.phone,
      address: business.address,
      maxAdvanceDays: business.maxAdvanceDays,
      services: services.map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        durationMinutes: s.durationMinutes,
        priceMinor: s.priceMinor,
      })),
      staff: bookable.map((s) => ({
        id: s.id,
        displayName: s.displayName,
        serviceIds: s.services.map((x) => x.serviceId),
      })),
    };
  }

  async availability(
    slug: string,
    query: Parsed<typeof availabilityQuerySchema>,
  ): Promise<AvailabilityDto> {
    const business = await this.findBusiness(slug);
    const context = await this.loadContext(business, query.serviceId, query.staffId, query.date);
    return {
      date: query.date,
      timezone: business.timezone,
      slots: this.slots(context, query.date),
    };
  }

  slots(context: SlotContext, date: string, now = new Date()): Slot[] {
    const { business, service } = context;
    return computeSlots({
      date,
      now,
      timezone: business.timezone,
      slotStepMinutes: business.slotStepMinutes,
      minLeadMinutes: business.minLeadMinutes,
      maxAdvanceDays: business.maxAdvanceDays,
      durationMinutes: service.durationMinutes,
      bufferAfterMinutes: service.bufferAfterMinutes,
      staff: context.schedules,
    });
  }

  /**
   * Active staff who perform the service (optionally one of them), with their hours and every
   * booking or time off that could overlap a slot starting on `date`.
   */
  async loadContext(
    business: Business,
    serviceId: string,
    staffId: string | undefined,
    date: string,
  ): Promise<SlotContext> {
    const service = await this.prisma.service.findFirst({
      where: { id: serviceId, businessId: business.id, isActive: true },
    });
    if (!service) throw new NotFoundException('Service not found');

    const staff = await this.prisma.staffMember.findMany({
      where: {
        businessId: business.id,
        isActive: true,
        services: { some: { serviceId } },
        ...(staffId ? { id: staffId } : {}),
      },
      include: { workingHours: true },
      orderBy: { displayName: 'asc' },
    });
    if (staffId && staff.length === 0) throw new NotFoundException('Staff member not found');

    const day = localDayRange(date, business.timezone);
    // A slot starting late in the day blocks time after midnight, so look that far ahead.
    const windowEnd = new Date(
      day.end.getTime() + (service.durationMinutes + service.bufferAfterMinutes) * MINUTE,
    );
    const staffIds = staff.map((s) => s.id);

    const [bookings, timeOff] = await Promise.all([
      this.prisma.booking.findMany({
        where: {
          staffId: { in: staffIds },
          status: { not: 'CANCELLED' },
          startAt: { lt: windowEnd },
          blockedUntil: { gt: day.start },
        },
        select: { staffId: true, startAt: true, blockedUntil: true },
      }),
      this.prisma.timeOff.findMany({
        where: {
          businessId: business.id,
          OR: [{ staffId: null }, { staffId: { in: staffIds } }],
          startsAt: { lt: windowEnd },
          endsAt: { gt: day.start },
        },
        select: { staffId: true, startsAt: true, endsAt: true },
      }),
    ]);

    const schedules = staff.map((s) => ({
      id: s.id,
      intervals: s.workingHours,
      busy: [
        ...bookings
          .filter((b) => b.staffId === s.id)
          .map((b) => ({ start: b.startAt, end: b.blockedUntil })),
        ...timeOff
          .filter((t) => t.staffId === null || t.staffId === s.id)
          .map((t) => ({ start: t.startsAt, end: t.endsAt })),
      ],
    }));

    return { business, service, schedules, day };
  }
}
