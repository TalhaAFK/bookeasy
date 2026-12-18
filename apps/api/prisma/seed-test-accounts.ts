/**
 * TEMP(test-accounts): quick logins for local testing and debugging. Remove this file, the
 * `db:test-accounts` script, its step in run.sh and the other TEMP(test-accounts) notes when done.
 *
 *   pnpm --filter @bookeasy/api db:test-accounts           create the accounts if missing
 *   pnpm --filter @bookeasy/api db:test-accounts --reset   delete and recreate them
 *   pnpm --filter @bookeasy/api db:test-accounts --payments
 *       give both businesses a ready payment account in the payments sandbox and let customers
 *       choose card or pay at the business (run.sh does this once the sandbox is up)
 *
 * Two businesses, each with an owner and two staff logins, all with a blank password:
 *   Test Business 1   owner b1   staff b1_s1, b1_s2
 *   Test Business 2   owner b2   staff b2_s1, b2_s2
 *
 * A test business with no bookings gets random ones (four weeks back, ten days ahead), so
 * re-running never touches bookings you made while testing.
 *
 * Logins aren't email addresses, so notifications go to <login>@bookeasy.test instead (the
 * business email and each staff profile's email). See them all in Mailpit, localhost:8025.
 */
import { createHash, randomBytes } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { argon2id, hash } from 'argon2';
import { config } from 'dotenv';
import { DateTime } from 'luxon';
import Stripe from 'stripe';
import { PrismaClient } from '../src/generated/prisma/client';

config({ path: '../../.env', quiet: true });

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to create blank-password test accounts in production.');
  process.exit(1);
}

const PASSWORD = '';
const ZONE = 'Asia/Karachi';
const BUSINESSES = [1, 2].map((n) => ({
  slug: `test-b${n}`,
  name: `Test Business ${n}`,
  owner: `b${n}`,
  staff: [`b${n}_s1`, `b${n}_s2`],
}));
const ALL_LOGINS = BUSINESSES.flatMap((b) => [b.owner, ...b.staff]);
const inbox = (login: string) => `${login}@bookeasy.test`;

/** Mon–Sat 09:00–18:00. */
const WEEK = [1, 2, 3, 4, 5, 6].map((weekday) => ({
  weekday,
  startMinute: 9 * 60,
  endMinute: 18 * 60,
}));

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const CUSTOMERS = [
  'Fatima Noor',
  'Usman Tariq',
  'Hira Shah',
  'Bilal Ahmed',
  'Sana Malik',
  'Ali Raza',
  'Mehwish Iqbal',
  'Omar Farooq',
];

/**
 * Random bookings for every staff member: hourly slots 09:00–17:00, Mon–Sat. Services are at
 * most 30 minutes with no buffer, so hourly starts never overlap for one person.
 */
async function seedBookings(businessId: string): Promise<number> {
  const [staff, services] = await Promise.all([
    prisma.staffMember.findMany({ where: { businessId }, select: { id: true } }),
    prisma.service.findMany({ where: { businessId } }),
  ]);
  const customers = [];
  for (const [i, name] of CUSTOMERS.entries()) {
    const first = name.split(' ')[0]!.toLowerCase();
    customers.push(
      await prisma.customer.create({
        data: {
          businessId,
          name,
          email: `${first}@example.com`,
          phone: `+92 300 ${1_000_000 + i * 7919}`,
        },
      }),
    );
  }

  const pick = <T>(items: T[]): T => items[Math.floor(Math.random() * items.length)]!;
  const now = DateTime.now();
  const today = now.setZone(ZONE).startOf('day');
  const rows = [];
  for (let offset = -28; offset <= 10; offset++) {
    const day = today.plus({ days: offset });
    if (day.weekday === 7) continue; // closed on Sundays
    for (const { id: staffId } of staff) {
      for (let hour = 9; hour <= 17; hour++) {
        // Busier in the past, with free times left ahead to book.
        if (Math.random() > (offset < 0 ? 0.5 : 0.3)) continue;
        const service = pick(services);
        const start = day.set({ hour });
        const end = start.plus({ minutes: service.durationMinutes });
        const status = statusFor(start < now);
        rows.push({
          businessId,
          staffId,
          serviceId: service.id,
          customerId: pick(customers).id,
          startAt: start.toJSDate(),
          endAt: end.toJSDate(),
          blockedUntil: end.plus({ minutes: service.bufferAfterMinutes }).toJSDate(),
          status,
          cancelledAt: status === 'CANCELLED' ? start.minus({ days: 1 }).toJSDate() : null,
          source: Math.random() < 0.25 ? ('DASHBOARD' as const) : ('WEB' as const),
          priceMinor: service.priceMinor,
          ...paymentFor(status, end.toJSDate()),
          manageTokenHash: createHash('sha256').update(randomBytes(32)).digest('hex'),
          // Booked days ahead, so upcoming ones get their 24-hour reminder email.
          createdAt: start.minus({ days: 3 }).toJSDate(),
        });
      }
    }
  }
  await prisma.booking.createMany({ data: rows });
  return rows.length;
}

/** Most completed appointments were paid at the business; a few weren't recorded yet. */
function paymentFor(status: string, end: Date) {
  if (status !== 'COMPLETED' || Math.random() < 0.15) return {};
  const ways = ['CASH', 'CASH', 'CASH', 'CARD', 'BANK_TRANSFER'] as const;
  const paidVia = ways[Math.floor(Math.random() * ways.length)]!;
  return { paymentStatus: 'PAID' as const, paidVia, paidAt: end };
}

function statusFor(past: boolean) {
  const r = Math.random();
  if (past) {
    if (r < 0.1) return 'NO_SHOW' as const;
    if (r < 0.2) return 'CANCELLED' as const;
    if (r < 0.3) return 'CONFIRMED' as const; // outcome not recorded yet
    return 'COMPLETED' as const;
  }
  if (r < 0.2) return 'PENDING' as const;
  if (r < 0.3) return 'CANCELLED' as const;
  return 'CONFIRMED' as const;
}

/** Gives accounts made before email notifications an address to receive them at. */
async function ensureInboxes(): Promise<void> {
  for (const spec of BUSINESSES) {
    await prisma.business.updateMany({
      where: { slug: spec.slug, email: null },
      data: { email: inbox(spec.owner) },
    });
    // Listed on the home page, so customers can find them there.
    await prisma.business.updateMany({ where: { slug: spec.slug }, data: { listed: true } });
    for (const login of spec.staff) {
      await prisma.staffMember.updateMany({
        where: { business: { slug: spec.slug }, email: login },
        data: { email: inbox(login) },
      });
    }
  }
}

/** Adds random bookings to each test business that has none yet. */
async function ensureBookings(): Promise<void> {
  for (const { slug, name } of BUSINESSES) {
    const business = await prisma.business.findUnique({
      where: { slug },
      select: { id: true, _count: { select: { bookings: true } } },
    });
    if (!business || business._count.bookings > 0) continue;
    const count = await seedBookings(business.id);
    console.log(`  ${name}: added ${count} random bookings`);
  }
}

/**
 * Card payments for the test businesses, in the payments sandbox only: creates each one's
 * connected account, finishes the sandbox's onboarding form, and sets "Customer chooses".
 * Businesses whose account is already working are left alone (so is their payment setting).
 */
async function connectPayments(): Promise<void> {
  const apiUrl = process.env.STRIPE_API_URL;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!apiUrl || !key) {
    console.log('Card payments: not using the payments sandbox (STRIPE_API_URL empty); skipped.');
    return;
  }
  const target = new URL(apiUrl);
  const stripe = new Stripe(key, {
    host: target.hostname,
    port: target.port || 80,
    protocol: target.protocol === 'https:' ? 'https' : 'http',
    maxNetworkRetries: 2,
  });
  for (const spec of BUSINESSES) {
    const business = await prisma.business.findUnique({ where: { slug: spec.slug } });
    if (!business) continue;
    if (business.stripeAccountId && business.stripeAccountReady) {
      // Still there? (The sandbox forgets everything on ./run.sh --reset.)
      const existing = await stripe.accounts.retrieve(business.stripeAccountId).catch(() => null);
      if (existing?.charges_enabled) continue;
    }
    const account = await stripe.accounts.create({
      type: 'express',
      email: inbox(spec.owner),
      business_profile: { name: spec.name },
      metadata: { businessId: business.id },
    });
    const link = await stripe.accountLinks.create({
      account: account.id,
      type: 'account_onboarding',
      refresh_url: 'http://localhost:3000/dashboard/settings',
      return_url: 'http://localhost:3000/dashboard/settings',
    });
    // The sandbox's onboarding page, submitted as the owner would.
    const done = await fetch(link.url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ name: spec.name, email: inbox(spec.owner) }),
      redirect: 'manual',
    });
    if (done.status !== 303) throw new Error(`Sandbox onboarding failed (${done.status})`);
    await prisma.business.update({
      where: { id: business.id },
      data: { stripeAccountId: account.id, stripeAccountReady: true, onlinePayments: 'OPTIONAL' },
    });
    console.log(`  ${spec.name}: card payments on (customers choose card or pay at the business)`);
  }
}

async function main(): Promise<void> {
  if (process.argv.includes('--payments')) {
    await connectPayments();
    return;
  }
  const reset = process.argv.includes('--reset');
  const existing = await prisma.user.count({ where: { email: { in: ALL_LOGINS } } });
  if (existing === ALL_LOGINS.length && !reset) {
    console.log('Test accounts already exist (pass --reset to recreate them).');
    await ensureInboxes();
    await ensureBookings();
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
          email: inbox(spec.owner),
          listed: true,
          timezone: ZONE,
          // Free, so upgrading can be tried with the payments sandbox (Dashboard → Billing).
          // Their two staff stay; Free only stops adding more.
          plan: 'FREE',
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
            email: inbox(user.email),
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
  await ensureBookings();
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
