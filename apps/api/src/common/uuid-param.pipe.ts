import { NotFoundException, type PipeTransform } from '@nestjs/common';
import { z } from 'zod';

const uuid = z.uuid();

/**
 * For :id route params. A malformed id can't match any row, so answer 404 like any other
 * unknown id instead of letting Postgres reject it with a 500.
 */
export class UuidParamPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (!uuid.safeParse(value).success) throw new NotFoundException('Not found');
    return value;
  }
}
