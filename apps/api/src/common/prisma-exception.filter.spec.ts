import { Prisma } from '../generated/prisma/client';
import { isOverlapViolation, mapPrismaError } from './prisma-exception.filter';

/** The shape Prisma 7 + @prisma/adapter-pg produced for a real overlapping insert. */
function exclusionError(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('conflicting key value', {
    code: 'P2039',
    clientVersion: '7.10.1',
    meta: {
      modelName: 'Booking',
      driverAdapterError: {
        name: 'DriverAdapterError',
        cause: { originalCode: '23P01', code: '23P01', kind: 'postgres' },
      },
    },
  });
}

describe('isOverlapViolation', () => {
  it('recognises an exclusion-constraint violation by its SQLSTATE', () => {
    expect(isOverlapViolation(exclusionError())).toBe(true);
  });

  it('ignores other database errors and non-Prisma errors', () => {
    const unique = new Prisma.PrismaClientKnownRequestError('unique', {
      code: 'P2002',
      clientVersion: '7.10.1',
    });
    expect(isOverlapViolation(unique)).toBe(false);
    expect(isOverlapViolation(new Error('23P01'))).toBe(false);
  });

  it('maps an overlap to 409 Conflict', () => {
    expect(mapPrismaError(exclusionError())).toEqual({
      statusCode: 409,
      message: 'That time is no longer available',
    });
  });
});
