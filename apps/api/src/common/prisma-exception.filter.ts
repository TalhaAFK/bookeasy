import { ArgumentsHost, Catch, HttpStatus, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '../generated/prisma/client';

/**
 * Turns database errors that reach the HTTP layer into meaningful status codes instead
 * of a generic 500. Services handle the cases where they can give a better message.
 */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  catch(error: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const mapped = mapPrismaError(error);
    if (!mapped) throw error; // let Nest's default handler log it and return 500
    response.status(mapped.statusCode).json(mapped);
  }
}

export function mapPrismaError(
  error: Prisma.PrismaClientKnownRequestError,
): { statusCode: number; message: string } | null {
  if (isOverlapViolation(error)) {
    return { statusCode: HttpStatus.CONFLICT, message: 'That time is no longer available' };
  }
  switch (error.code) {
    case 'P2002': // unique constraint
      return { statusCode: HttpStatus.CONFLICT, message: 'This already exists' };
    case 'P2025': // record required by the operation not found
      return { statusCode: HttpStatus.NOT_FOUND, message: 'Not found' };
    case 'P2003': // foreign key
      return {
        statusCode: HttpStatus.BAD_REQUEST,
        message: 'Refers to something that does not exist',
      };
    default:
      return null;
  }
}

export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/** Postgres SQLSTATE for an exclusion constraint violation. */
const EXCLUSION_VIOLATION = '23P01';

/**
 * True when an insert/update hit an exclusion constraint — in this schema, only
 * `bookings_no_overlap` (a staff member double-booked). Prisma 7 with the pg adapter reports it
 * as a known request error with a generic code (P2039), so match the underlying SQLSTATE.
 */
export function isOverlapViolation(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  const cause = (
    error.meta?.driverAdapterError as { cause?: { originalCode?: string; code?: string } }
  )?.cause;
  return cause?.originalCode === EXCLUSION_VIOLATION || cause?.code === EXCLUSION_VIOLATION;
}
