import { Controller, Get, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { directoryQuerySchema, type DirectoryBusinessDto } from '@bookeasy/shared';
import { Public } from '../auth/auth.decorators';
import { zod, type Parsed } from '../common/zod';
import { DirectoryService } from './directory.service';

@ApiTags('public')
@Public()
@Controller('public/businesses')
export class DirectoryController {
  constructor(private readonly directory: DirectoryService) {}

  /** Businesses that opted in to the home page list and can take bookings (at most 50). */
  @Get()
  @ApiQuery({ name: 'q', required: false, description: 'Search name, address or service' })
  list(
    @Query(zod(directoryQuerySchema)) query: Parsed<typeof directoryQuerySchema>,
  ): Promise<DirectoryBusinessDto[]> {
    return this.directory.list(query);
  }
}
