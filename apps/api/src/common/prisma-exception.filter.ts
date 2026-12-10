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
