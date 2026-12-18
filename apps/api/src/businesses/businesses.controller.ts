import { Body, Controller, Get, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createBusinessSchema, updateBusinessSchema, type BusinessDto } from '@bookeasy/shared';
import { CurrentUser, type RequestUser } from '../auth/auth.decorators';
import { ApiZodBody, zod, type Parsed } from '../common/zod';
import {
  BusinessScoped,
  CurrentBusiness,
  Roles,
  type BusinessContext,
} from './business-access.guard';
import { BusinessesService } from './businesses.service';

@ApiTags('businesses')
@Controller('businesses')
export class BusinessesController {
  constructor(private readonly businesses: BusinessesService) {}

  /** A new user (no business yet) or an owner can create a business and becomes its owner. */
  @ApiBearerAuth()
  @Post()
  @ApiZodBody(createBusinessSchema)
  create(
    @CurrentUser() user: RequestUser,
    @Body(zod(createBusinessSchema)) body: Parsed<typeof createBusinessSchema>,
  ): Promise<BusinessDto> {
    return this.businesses.create(user.id, body);
  }

  @BusinessScoped()
  @Get(':businessId')
  get(@CurrentBusiness() ctx: BusinessContext): Promise<BusinessDto> {
    return this.businesses.get(ctx.businessId);
  }

  @BusinessScoped()
  @Roles('OWNER')
  @Patch(':businessId')
  @ApiZodBody(updateBusinessSchema)
  update(
    @CurrentBusiness() ctx: BusinessContext,
    @Body(zod(updateBusinessSchema)) body: Parsed<typeof updateBusinessSchema>,
  ): Promise<BusinessDto> {
    return this.businesses.update(ctx.businessId, body);
  }
}
