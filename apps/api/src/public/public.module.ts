import { Module } from '@nestjs/common';
import { SlotsModule } from '../slots/slots.module';
import { BookingsService } from './bookings.service';
import { DirectoryController } from './directory.controller';
import { DirectoryService } from './directory.service';
import { ManageBookingController } from './manage-booking.controller';
import { ManageBookingService } from './manage-booking.service';
import { PublicController } from './public.controller';

@Module({
  imports: [SlotsModule],
  controllers: [PublicController, ManageBookingController, DirectoryController],
  providers: [BookingsService, ManageBookingService, DirectoryService],
})
export class PublicModule {}
