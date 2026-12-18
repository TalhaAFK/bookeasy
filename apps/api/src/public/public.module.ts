import { Module } from '@nestjs/common';
import { SlotsModule } from '../slots/slots.module';
import { BookingsService } from './bookings.service';
import { ManageBookingController } from './manage-booking.controller';
import { ManageBookingService } from './manage-booking.service';
import { PublicController } from './public.controller';

@Module({
  imports: [SlotsModule],
  controllers: [PublicController, ManageBookingController],
  providers: [BookingsService, ManageBookingService],
})
export class PublicModule {}
