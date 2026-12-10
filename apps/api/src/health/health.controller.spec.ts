import type { Response } from 'express';
import type { Redis } from 'ioredis';
import type { PrismaService } from '../prisma/prisma.service';
import { HealthController } from './health.controller';

function setup(opts: { dbUp: boolean; redisUp: boolean }) {
  const prisma = {
    $queryRaw: jest.fn(() =>
      opts.dbUp ? Promise.resolve([1]) : Promise.reject(new Error('down')),
    ),
  } as unknown as PrismaService;
  const redis = {
    ping: jest.fn(() =>
      opts.redisUp ? Promise.resolve('PONG') : Promise.reject(new Error('down')),
    ),
  } as unknown as Redis;
  const res = { status: jest.fn() } as unknown as Response;
  return { controller: new HealthController(prisma, redis), res };
}

describe('HealthController', () => {
  it('liveness is ok without touching dependencies', () => {
    const { controller } = setup({ dbUp: false, redisUp: false });
    expect(controller.liveness()).toEqual({ status: 'ok' });
  });

  it('readiness is ok when database and redis respond', async () => {
    const { controller, res } = setup({ dbUp: true, redisUp: true });
    await expect(controller.readiness(res)).resolves.toEqual({
      status: 'ok',
      checks: { database: 'ok', redis: 'ok' },
    });
    expect(res.status).not.toHaveBeenCalled();
  });

  it('readiness returns 503 and names the failing dependency', async () => {
    const { controller, res } = setup({ dbUp: false, redisUp: true });
    await expect(controller.readiness(res)).resolves.toEqual({
      status: 'error',
      checks: { database: 'error', redis: 'ok' },
    });
    expect(res.status).toHaveBeenCalledWith(503);
  });
});
