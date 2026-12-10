import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  createStaffAccountSchema,
  createStaffSchema,
  staffServicesSchema,
  updateStaffSchema,
  weeklyHoursSchema,
  type StaffDto,
  type WorkingInterval,
} from '@bookeasy/shared';
import {
  BusinessScoped,
  CurrentBusiness,
  Roles,
  type BusinessContext,
} from '../businesses/business-access.guard';
import { UuidParamPipe } from '../common/uuid-param.pipe';
import { ApiZodBody, zod, type Parsed } from '../common/zod';
import { StaffService } from './staff.service';

@ApiTags('staff')
@BusinessScoped()
@Controller('businesses/:businessId/staff')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  @ApiQuery({ name: 'includeInactive', required: false, type: Boolean })
  list(
    @CurrentBusiness() ctx: BusinessContext,
    @Query('includeInactive') includeInactive?: string,
  ): Promise<StaffDto[]> {
    return this.staff.list(ctx, includeInactive === 'true');
  }

  @Get(':staffId')
  get(
    @CurrentBusiness() ctx: BusinessContext,
    @Param('staffId', UuidParamPipe) staffId: string,
  ): Promise<StaffDto> {
    return this.staff.get(ctx, staffId);
  }

  @Roles('OWNER')
  @Post()
  @ApiZodBody(createStaffSchema)
  create(
    @CurrentBusiness() ctx: BusinessContext,
    @Body(zod(createStaffSchema)) body: Parsed<typeof createStaffSchema>,
  ): Promise<StaffDto> {
    return this.staff.create(ctx, body);
  }

  @Roles('OWNER')
  @Patch(':staffId')
  @ApiZodBody(updateStaffSchema)
  update(
    @CurrentBusiness() ctx: BusinessContext,
    @Param('staffId', UuidParamPipe) staffId: string,
    @Body(zod(updateStaffSchema)) body: Parsed<typeof updateStaffSchema>,
  ): Promise<StaffDto> {
    return this.staff.update(ctx, staffId, body);
  }

  @Roles('OWNER')
  @Delete(':staffId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentBusiness() ctx: BusinessContext,
    @Param('staffId', UuidParamPipe) staffId: string,
  ): Promise<void> {
    return this.staff.deactivate(ctx, staffId);
  }

  @Roles('OWNER')
  @Put(':staffId/services')
  @ApiZodBody(staffServicesSchema)
  setServices(
    @CurrentBusiness() ctx: BusinessContext,
    @Param('staffId', UuidParamPipe) staffId: string,
    @Body(zod(staffServicesSchema)) body: Parsed<typeof staffServicesSchema>,
  ): Promise<StaffDto> {
    return this.staff.setServices(ctx, staffId, body.serviceIds);
  }

  @Roles('OWNER')
  @Post(':staffId/account')
  @ApiZodBody(createStaffAccountSchema)
  createAccount(
    @CurrentBusiness() ctx: BusinessContext,
    @Param('staffId', UuidParamPipe) staffId: string,
    @Body(zod(createStaffAccountSchema)) body: Parsed<typeof createStaffAccountSchema>,
  ): Promise<StaffDto> {
    return this.staff.createAccount(ctx, staffId, body);
  }

  @Get(':staffId/hours')
  getHours(
    @CurrentBusiness() ctx: BusinessContext,
    @Param('staffId', UuidParamPipe) staffId: string,
  ): Promise<WorkingInterval[]> {
    return this.staff.getHours(ctx, staffId);
  }

  /** Owner, or the staff member themselves. */
  @Put(':staffId/hours')
  @ApiZodBody(weeklyHoursSchema)
  setHours(
    @CurrentBusiness() ctx: BusinessContext,
    @Param('staffId', UuidParamPipe) staffId: string,
    @Body(zod(weeklyHoursSchema)) body: Parsed<typeof weeklyHoursSchema>,
  ): Promise<WorkingInterval[]> {
    return this.staff.setHours(ctx, staffId, body);
  }
}
