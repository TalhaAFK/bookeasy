import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiConflictResponse, ApiNotFoundResponse, ApiParam, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { ManagedBookingDto, PaymentRedirectDto } from '@bookeasy/shared';
import { Public } from '../auth/auth.decorators';
import { ManageBookingService } from './manage-booking.service';

/** Slows down anyone guessing tokens; a customer opens their link a few times at most. */
const LINK_RATE_LIMIT = { default: { limit: 30, ttl: 60_000 } };

/** The customer's manage page. The secret link in their emails is the only credential. */
@ApiTags('public')
@Public()
@Throttle(LINK_RATE_LIMIT)
@ApiParam({ name: 'token', description: 'From the link in the booking emails' })
@ApiNotFoundResponse({ description: 'Unknown or invalid link' })
@Controller('public/bookings/:token')
export class ManageBookingController {
  constructor(private readonly bookings: ManageBookingService) {}

  @Get()
  get(@Param('token') token: string): Promise<ManagedBookingDto> {
    return this.bookings.get(token);
  }

  @Post('cancel')
  @HttpCode(200)
  @ApiConflictResponse({ description: 'The appointment has started or already happened' })
  cancel(@Param('token') token: string): Promise<ManagedBookingDto> {
    return this.bookings.cancel(token);
  }

  /** The payment page for a booking whose card payment isn't finished yet. */
  @Post('pay')
  @HttpCode(200)
  @ApiConflictResponse({ description: 'Not waiting for a payment, or the time to pay ran out' })
  pay(@Param('token') token: string): Promise<PaymentRedirectDto> {
    return this.bookings.pay(token);
  }
}
