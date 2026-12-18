import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AuthModule } from './auth/auth.module';
import { BillingModule } from './billing/billing.module';
import { BookingsModule } from './bookings/bookings.module';
import { BusinessesModule } from './businesses/businesses.module';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { ManageLinksModule } from './manage-links/manage-links.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';
import { validateEnv, type Env } from './config/env';
import { HealthModule } from './health/health.module';
import { PrismaModule } from './prisma/prisma.module';
import { PublicModule } from './public/public.module';
import { RedisModule } from './redis/redis.module';
import { ServicesModule } from './services/services.module';
import { StaffModule } from './staff/staff.module';
import { TimeOffModule } from './time-off/time-off.module';

const MAX_REQUEST_ID_LENGTH = 128;

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // One .env at the repo root serves docker-compose, Prisma and the API.
      envFilePath: ['../../.env'],
      validate: validateEnv,
    }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        pinoHttp: {
          level: config.get('LOG_LEVEL', { infer: true }),
          // Reuse an incoming request id (e.g. from a proxy) or create one, and echo it
          // back so a user-reported error can be traced to its log lines.
          genReqId: (req, res) => {
            const incoming = req.headers['x-request-id'];
            const id =
              typeof incoming === 'string' && incoming.length <= MAX_REQUEST_ID_LENGTH
                ? incoming
                : randomUUID();
            res.setHeader('x-request-id', id);
            return id;
          },
          redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
          autoLogging: { ignore: (req) => req.url?.startsWith('/health') ?? false },
          transport:
            config.get('NODE_ENV', { infer: true }) === 'development'
              ? { target: 'pino-pretty', options: { singleLine: true } }
              : undefined,
        },
      }),
    }),
    // Default limit for every route; auth endpoints set a stricter one with @Throttle.
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    PrismaModule,
    RedisModule,
    ManageLinksModule,
    NotificationsModule,
    BillingModule,
    HealthModule,
    AuthModule,
    BusinessesModule,
    ServicesModule,
    StaffModule,
    TimeOffModule,
    PublicModule,
    BookingsModule,
  ],
  providers: [
    // Global guards run in this order: rate limit first (so brute force is throttled even
    // without a token), then authentication. Routes opt out of auth with @Public().
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_FILTER, useClass: PrismaExceptionFilter },
  ],
})
export class AppModule {}
