import { Injectable, NotFoundException } from '@nestjs/common';
import type { createServiceSchema, ServiceDto, updateServiceSchema } from '@bookeasy/shared';
import type { Parsed } from '../common/zod';
import type { Service } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ServicesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(businessId: string, includeInactive: boolean): Promise<ServiceDto[]> {
    const services = await this.prisma.service.findMany({
      where: { businessId, ...(includeInactive ? {} : { isActive: true }) },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
    return services.map(toServiceDto);
  }

  async get(businessId: string, serviceId: string): Promise<ServiceDto> {
    return toServiceDto(await this.findOwned(businessId, serviceId));
  }

  async create(businessId: string, input: Parsed<typeof createServiceSchema>): Promise<ServiceDto> {
    return toServiceDto(await this.prisma.service.create({ data: { ...input, businessId } }));
  }

  async update(
    businessId: string,
    serviceId: string,
    input: Parsed<typeof updateServiceSchema>,
  ): Promise<ServiceDto> {
    await this.findOwned(businessId, serviceId);
    return toServiceDto(
      await this.prisma.service.update({ where: { id: serviceId }, data: input }),
    );
  }

  /**
   * Soft delete: bookings (M3) keep pointing at the service for history and stats, so the
   * row stays and simply stops being offered. It can be re-activated with PATCH.
   */
  async deactivate(businessId: string, serviceId: string): Promise<void> {
    await this.findOwned(businessId, serviceId);
    await this.prisma.service.update({ where: { id: serviceId }, data: { isActive: false } });
  }

  /** Looks a service up within the tenant, so ids from another business behave as missing. */
  private async findOwned(businessId: string, serviceId: string): Promise<Service> {
    const service = await this.prisma.service.findFirst({ where: { id: serviceId, businessId } });
    if (!service) throw new NotFoundException('Service not found');
    return service;
  }
}

export function toServiceDto(s: Service): ServiceDto {
  return {
    id: s.id,
    name: s.name,
    description: s.description,
    durationMinutes: s.durationMinutes,
    bufferAfterMinutes: s.bufferAfterMinutes,
    priceMinor: s.priceMinor,
    isActive: s.isActive,
  };
}
