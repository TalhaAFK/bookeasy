import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiConflictResponse, ApiNotFoundResponse, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  availabilityQuerySchema,
  createBookingSchema,
  type AvailabilityDto,
  type BookingConfirmationDto,
  type PublicBusinessDto,
} from '@bookeasy/shared';
import { Public } from '../auth/auth.decorators';
import { zod, ApiZodBody, type Parsed } from '../common/zod';
import { AvailabilityService } from '../slots/availability.service';
import { BookingsService } from './bookings.service';

/** Limits automated mass booking from one address; a real customer books a handful at most. */
const BOOKING_RATE_LIMIT = { default: { limit: 10, ttl: 60_000 } };

/** The customer-facing booking page's API. No login: everything here is public by design. */
@ApiTags('public')
@Public()
@ApiNotFoundResponse({ description: 'Unknown booking page, service or staff member' })
@Controller('public/b/:slug')
export class PublicController {
  constructor(
    private readonly availability: AvailabilityService,
    private readonly bookings: BookingsService,
  ) {}

  @Get()
  business(@Param('slug') slug: string): Promise<PublicBusinessDto> {
    return this.availability.getPublicBusiness(slug);
  }

  @Get('availability')
  @ApiQuery({ name: 'serviceId', format: 'uuid' })
  @ApiQuery({ name: 'staffId', format: 'uuid', required: false, description: 'Omit for any' })
  @ApiQuery({ name: 'date', example: '2027-01-04', description: "Local date, business's zone" })
  getAvailability(
    @Param('slug') slug: string,
    @Query(zod(availabilityQuerySchema)) query: Parsed<typeof availabilityQuerySchema>,
  ): Promise<AvailabilityDto> {
    return this.availability.availability(slug, query);
  }

  @Post('bookings')
  @Throttle(BOOKING_RATE_LIMIT)
  @ApiZodBody(createBookingSchema)
  @ApiConflictResponse({ description: 'The slot was taken or is not bookable' })
  create(
    @Param('slug') slug: string,
    @Body(zod(createBookingSchema)) body: Parsed<typeof createBookingSchema>,
  ): Promise<BookingConfirmationDto> {
    return this.bookings.create(slug, body);
  }
}
