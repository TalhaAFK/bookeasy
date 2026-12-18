import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiConflictResponse, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  bookingListQuerySchema,
  dashboardAvailabilityQuerySchema,
  manualBookingSchema,
  recordPaymentSchema,
  rescheduleBookingSchema,
  statsQuerySchema,
  updateBookingStatusSchema,
  type AvailabilityDto,
  type BookingDto,
  type StatsDto,
} from '@bookeasy/shared';
import {
  BusinessScoped,
  CurrentBusiness,
  Roles,
  type BusinessContext,
} from '../businesses/business-access.guard';
import { UuidParamPipe } from '../common/uuid-param.pipe';
import { ApiZodBody, zod, type Parsed } from '../common/zod';
import { ManageBookingsService } from './manage-bookings.service';
import { StatsService } from './stats.service';

/** Owners manage every booking; staff only their own (enforced in the service). */
@ApiTags('bookings')
@BusinessScoped()
@Controller('businesses/:businessId/bookings')
export class BookingsController {
  constructor(private readonly bookings: ManageBookingsService) {}

  @Get()
  @ApiQuery({ name: 'from', required: false, description: 'ISO instant with offset' })
  @ApiQuery({ name: 'to', required: false, description: 'ISO instant with offset' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'staffId', required: false, format: 'uuid' })
  @ApiQuery({ name: 'order', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  list(
    @CurrentBusiness() ctx: BusinessContext,
    @Query(zod(bookingListQuerySchema)) query: Parsed<typeof bookingListQuerySchema>,
  ): Promise<BookingDto[]> {
    return this.bookings.list(ctx, query);
  }

  @Get(':bookingId')
  get(
    @CurrentBusiness() ctx: BusinessContext,
    @Param('bookingId', UuidParamPipe) bookingId: string,
  ): Promise<BookingDto> {
    return this.bookings.get(ctx, bookingId);
  }

  @Post()
  @ApiZodBody(manualBookingSchema)
  @ApiConflictResponse({ description: 'The time is not free' })
  create(
    @CurrentBusiness() ctx: BusinessContext,
    @Body(zod(manualBookingSchema)) body: Parsed<typeof manualBookingSchema>,
  ): Promise<BookingDto> {
    return this.bookings.createManual(ctx, body);
  }

  @Patch(':bookingId/status')
  @ApiZodBody(updateBookingStatusSchema)
  @ApiConflictResponse({ description: 'Not allowed from the current status' })
  setStatus(
    @CurrentBusiness() ctx: BusinessContext,
    @Param('bookingId', UuidParamPipe) bookingId: string,
    @Body(zod(updateBookingStatusSchema)) body: Parsed<typeof updateBookingStatusSchema>,
  ): Promise<BookingDto> {
    return this.bookings.setStatus(ctx, bookingId, body);
  }

  @Post(':bookingId/reschedule')
  @ApiZodBody(rescheduleBookingSchema)
  @ApiConflictResponse({ description: 'The new time is not free, or the booking is not active' })
  reschedule(
    @CurrentBusiness() ctx: BusinessContext,
    @Param('bookingId', UuidParamPipe) bookingId: string,
    @Body(zod(rescheduleBookingSchema)) body: Parsed<typeof rescheduleBookingSchema>,
  ): Promise<BookingDto> {
    return this.bookings.reschedule(ctx, bookingId, body);
  }

  /** Records an in-person payment (cash, card machine, bank transfer), or undoes it. */
  @Patch(':bookingId/payment')
  @ApiZodBody(recordPaymentSchema)
  @ApiConflictResponse({ description: 'Paid online, or cancelled' })
  recordPayment(
    @CurrentBusiness() ctx: BusinessContext,
    @Param('bookingId', UuidParamPipe) bookingId: string,
    @Body(zod(recordPaymentSchema)) body: Parsed<typeof recordPaymentSchema>,
  ): Promise<BookingDto> {
    return this.bookings.recordPayment(ctx, bookingId, body);
  }

  /** Refunds a cancelled booking paid online whose automatic refund didn't go through. */
  @Post(':bookingId/refund')
  @Roles('OWNER')
  @HttpCode(200)
  @ApiConflictResponse({ description: 'Not a cancelled booking paid online' })
  refund(
    @CurrentBusiness() ctx: BusinessContext,
    @Param('bookingId', UuidParamPipe) bookingId: string,
  ): Promise<BookingDto> {
    return this.bookings.refund(ctx, bookingId);
  }
}

@ApiTags('bookings')
@BusinessScoped()
@Controller('businesses/:businessId/availability')
export class DashboardAvailabilityController {
  constructor(private readonly bookings: ManageBookingsService) {}

  /** Like the public endpoint, without the minimum notice; can ignore one booking. */
  @Get()
  @ApiQuery({ name: 'serviceId', format: 'uuid' })
  @ApiQuery({ name: 'staffId', format: 'uuid', required: false })
  @ApiQuery({ name: 'date', example: '2027-01-04' })
  @ApiQuery({ name: 'excludeBookingId', format: 'uuid', required: false })
  availability(
    @CurrentBusiness() ctx: BusinessContext,
    @Query(zod(dashboardAvailabilityQuerySchema))
    query: Parsed<typeof dashboardAvailabilityQuerySchema>,
  ): Promise<AvailabilityDto> {
    return this.bookings.availableTimes(ctx, query);
  }
}

@ApiTags('stats')
@BusinessScoped()
@Roles('OWNER')
@Controller('businesses/:businessId/stats')
export class StatsController {
  constructor(private readonly stats: StatsService) {}

  @Get()
  @ApiQuery({ name: 'weeks', required: false, type: Number, description: '1–26, default 8' })
  get(
    @CurrentBusiness() ctx: BusinessContext,
    @Query(zod(statsQuerySchema)) query: Parsed<typeof statsQuerySchema>,
  ): Promise<StatsDto> {
    return this.stats.stats(ctx.businessId, query.weeks);
  }
}
