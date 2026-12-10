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
  Query,
} from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { createServiceSchema, updateServiceSchema, type ServiceDto } from '@bookeasy/shared';
import {
  BusinessScoped,
  CurrentBusiness,
  Roles,
  type BusinessContext,
} from '../businesses/business-access.guard';
import { UuidParamPipe } from '../common/uuid-param.pipe';
import { ApiZodBody, zod, type Parsed } from '../common/zod';
import { ServicesService } from './services.service';

@ApiTags('services')
@BusinessScoped()
@Controller('businesses/:businessId/services')
export class ServicesController {
  constructor(private readonly services: ServicesService) {}

  @Get()
  @ApiQuery({ name: 'includeInactive', required: false, type: Boolean })
  list(
    @CurrentBusiness() ctx: BusinessContext,
    @Query('includeInactive') includeInactive?: string,
  ): Promise<ServiceDto[]> {
    return this.services.list(ctx.businessId, includeInactive === 'true');
  }

  @Get(':serviceId')
  get(
    @CurrentBusiness() ctx: BusinessContext,
    @Param('serviceId', UuidParamPipe) serviceId: string,
  ): Promise<ServiceDto> {
    return this.services.get(ctx.businessId, serviceId);
  }

  @Roles('OWNER')
  @Post()
  @ApiZodBody(createServiceSchema)
  create(
    @CurrentBusiness() ctx: BusinessContext,
    @Body(zod(createServiceSchema)) body: Parsed<typeof createServiceSchema>,
  ): Promise<ServiceDto> {
    return this.services.create(ctx.businessId, body);
  }

  @Roles('OWNER')
  @Patch(':serviceId')
  @ApiZodBody(updateServiceSchema)
  update(
    @CurrentBusiness() ctx: BusinessContext,
    @Param('serviceId', UuidParamPipe) serviceId: string,
    @Body(zod(updateServiceSchema)) body: Parsed<typeof updateServiceSchema>,
  ): Promise<ServiceDto> {
    return this.services.update(ctx.businessId, serviceId, body);
  }

  @Roles('OWNER')
  @Delete(':serviceId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentBusiness() ctx: BusinessContext,
    @Param('serviceId', UuidParamPipe) serviceId: string,
  ): Promise<void> {
    return this.services.deactivate(ctx.businessId, serviceId);
  }
}
