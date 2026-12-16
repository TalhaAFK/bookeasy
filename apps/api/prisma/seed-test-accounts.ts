/**
 * TEMP(test-accounts): quick logins for local testing and debugging. Remove this file, the
 * `db:test-accounts` script, its step in run.sh and the other TEMP(test-accounts) notes when done.
 *
 *   pnpm --filter @bookeasy/api db:test-accounts           create the accounts if missing
 *   pnpm --filter @bookeasy/api db:test-accounts --reset   delete and recreate them
 *
 * Two businesses, each with an owner and two staff logins, all with a blank password:
 *   Test Business 1   owner b1   staff b1_s1, b1_s2
 *   Test Business 2   owner b2   staff b2_s1, b2_s2
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { argon2id, hash } from 'argon2';
import { config } from 'dotenv';
import { PrismaClient } from '../src/generated/prisma/client';

config({ path: '../../.env', quiet: true });

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to create blank-password test accounts in production.');
  process.exit(1);
}

const PASSWORD = '';
const BUSINESSES = [1, 2].map((n) => ({
  slug: `test-b${n}`,
  name: `Test Business ${n}`,
  owner: `b${n}`,
  staff: [`b${n}_s1`, `b${n}_s2`],
}));
const ALL_LOGINS = BUSINESSES.flatMap((b) => [b.owner, ...b.staff]);

/** Mon–Sat 09:00–18:00. */
const WEEK = [1, 2, 3, 4, 5, 6].map((weekday) => ({
  weekday,
  startMinute: 9 * 60,
  endMinute: 18 * 60,
}));

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

async function main(): Promise<void> {
  const reset = process.argv.includes('--reset');
  const existing = await prisma.user.count({ where: { email: { in: ALL_LOGINS } } });
  if (existing === ALL_LOGINS.length && !reset) {
    console.log('Test accounts already exist (pass --reset to recreate them).');
    return;
  }

  const passwordHash = await hash(PASSWORD, { type: argon2id });
  await prisma.$transaction(async (tx) => {
    // Cascades remove memberships, staff, services, hours, bookings and refresh tokens.
    await tx.business.deleteMany({ where: { slug: { in: BUSINESSES.map((b) => b.slug) } } });
    await tx.user.deleteMany({ where: { email: { in: ALL_LOGINS } } });

    for (const spec of BUSINESSES) {
      const owner = await tx.user.create({
        data: { email: spec.owner, name: spec.owner.toUpperCase(), passwordHash },
      });
      const staffUsers = [];
      for (const login of spec.staff) {
        staffUsers.push(
          await tx.user.create({ data: { email: login, name: login.toUpperCase(), passwordHash } }),
        );
      }

      const business = await tx.business.create({
        data: {
          slug: spec.slug,
          name: spec.name,
          timezone: 'Asia/Karachi',
          // Pro, so the staff limit of the Free plan never gets in the way of testing.
          plan: 'PRO',
          memberships: {
            create: [
              { userId: owner.id, role: 'OWNER' },
              ...staffUsers.map((u) => ({ userId: u.id, role: 'STAFF' as const })),
            ],
          },
        },
      });
      const services = await Promise.all(
        [
          { name: 'Haircut', durationMinutes: 30, priceMinor: 80_000 },
          { name: 'Beard trim', durationMinutes: 20, priceMinor: 50_000 },
        ].map((data) => tx.service.create({ data: { businessId: business.id, ...data } })),
      );
      for (const user of staffUsers) {
        await tx.staffMember.create({
          data: {
            businessId: business.id,
            userId: user.id,
            displayName: user.name,
            email: user.email,
            services: { create: services.map((s) => ({ serviceId: s.id })) },
            workingHours: { create: WEEK },
          },
        });
      }
    }
  });

  console.log('Test accounts ready (password: blank):');
  for (const b of BUSINESSES) {
    console.log(`  ${b.name}  owner ${b.owner}  staff ${b.staff.join(', ')}  /b/${b.slug}`);
  }
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
