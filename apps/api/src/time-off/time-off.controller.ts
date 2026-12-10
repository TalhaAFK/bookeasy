import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { createTimeOffSchema, type TimeOffDto } from '@bookeasy/shared';
import {
  BusinessScoped,
  CurrentBusiness,
  type BusinessContext,
} from '../businesses/business-access.guard';
import { UuidParamPipe } from '../common/uuid-param.pipe';
import { ApiZodBody, zod, type Parsed } from '../common/zod';
import { TimeOffService } from './time-off.service';

@ApiTags('time-off')
@BusinessScoped()
@Controller('businesses/:businessId/time-off')
export class TimeOffController {
  constructor(private readonly timeOff: TimeOffService) {}

  @Get()
  @ApiQuery({ name: 'from', required: false, description: 'ISO date-time' })
  @ApiQuery({ name: 'to', required: false, description: 'ISO date-time' })
  list(
    @CurrentBusiness() ctx: BusinessContext,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<TimeOffDto[]> {
    return this.timeOff.list(ctx.businessId, parseOptionalDate(from), parseOptionalDate(to));
  }

  /** Owner for anyone (or the whole business); staff for themselves. */
  @Post()
  @ApiZodBody(createTimeOffSchema)
  create(
    @CurrentBusiness() ctx: BusinessContext,
    @Body(zod(createTimeOffSchema)) body: Parsed<typeof createTimeOffSchema>,
  ): Promise<TimeOffDto> {
    return this.timeOff.create(ctx, body);
  }

  @Delete(':timeOffId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentBusiness() ctx: BusinessContext,
    @Param('timeOffId', UuidParamPipe) id: string,
  ): Promise<void> {
    return this.timeOff.remove(ctx, id);
  }
}

function parseOptionalDate(value: string | undefined): Date | undefined {
  if (value === undefined) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new BadRequestException(`Invalid date: ${value}`);
  return date;
}
