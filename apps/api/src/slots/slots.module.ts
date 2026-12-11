import { Module } from '@nestjs/common';
import { AvailabilityService } from './availability.service';
import { BookingWriter } from './booking-writer.service';

/** Scheduling shared by the public booking page and the owner's dashboard. */
@Module({
  providers: [AvailabilityService, BookingWriter],
  exports: [AvailabilityService, BookingWriter],
})
export class SlotsModule {}
