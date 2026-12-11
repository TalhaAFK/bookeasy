import { Module } from '@nestjs/common';
import { SlotsModule } from '../slots/slots.module';
import { BookingsService } from './bookings.service';
import { PublicController } from './public.controller';

@Module({
  imports: [SlotsModule],
  controllers: [PublicController],
  providers: [BookingsService],
})
export class PublicModule {}
