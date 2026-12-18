import { Injectable } from '@nestjs/common';
import type { directoryQuerySchema, DirectoryBusinessDto } from '@bookeasy/shared';
import type { Parsed } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';

const LIMIT = 50;

/** A service a customer can actually book: active, with at least one active staff member. */
const bookableService = {
  isActive: true,
  staff: { some: { staff: { isActive: true } } },
} as const;

/** The home page's "Book an appointment" list: listed businesses that can take bookings. */
@Injectable()
export class DirectoryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: Parsed<typeof directoryQuerySchema>): Promise<DirectoryBusinessDto[]> {
    const q = query.q?.trim();
    const businesses = await this.prisma.business.findMany({
      where: {
        listed: true,
        services: { some: bookableService },
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { address: { contains: q, mode: 'insensitive' } },
                {
                  services: {
                    some: { ...bookableService, name: { contains: q, mode: 'insensitive' } },
                  },
                },
              ],
            }
          : {}),
      },
      select: {
        name: true,
        slug: true,
        address: true,
        services: { where: bookableService, select: { name: true }, orderBy: { name: 'asc' } },
      },
      orderBy: { name: 'asc' },
      take: LIMIT,
    });
    return businesses.map((b) => ({
      name: b.name,
      slug: b.slug,
      address: b.address,
      services: b.services.map((s) => s.name),
    }));
  }
}
