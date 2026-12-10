import { Module } from '@nestjs/common';
import { AvailabilityService } from './availability.service';
import { BookingsService } from './bookings.service';
import { PublicController } from './public.controller';

@Module({
  controllers: [PublicController],
  providers: [AvailabilityService, BookingsService],
  exports: [AvailabilityService],
})
export class PublicModule {}
