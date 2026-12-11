import { Module } from '@nestjs/common';
import { SlotsModule } from '../slots/slots.module';
import {
  BookingsController,
  DashboardAvailabilityController,
  StatsController,
} from './bookings.controller';
import { ManageBookingsService } from './manage-bookings.service';
import { StatsService } from './stats.service';

@Module({
  imports: [SlotsModule],
  controllers: [BookingsController, DashboardAvailabilityController, StatsController],
  providers: [ManageBookingsService, StatsService],
})
export class BookingsModule {}
