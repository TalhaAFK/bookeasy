/**
 * Demo data for local development and the live demo: `pnpm --filter @bookeasy/api db:seed`.
 * Idempotent — it deletes the demo business and demo users first, so re-running resets them.
 * The demo credentials are deliberately public (they're printed in the README).
 */
import { createHash, randomBytes } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { argon2id, hash } from 'argon2';
import { config } from 'dotenv';
import { DateTime } from 'luxon';
import { PrismaClient } from '../src/generated/prisma/client';

config({ path: '../../.env', quiet: true });

export const DEMO = {
  slug: 'glow-salon',
  /** The owner's second business, to show the business switcher. */
  secondSlug: 'fade-barbers',
  owner: { email: 'demo@bookeasy.app', password: 'demo-password', name: 'Ayesha Khan' },
  staff: { email: 'hamza@bookeasy.app', password: 'demo-password', name: 'Hamza Ali' },
};

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const hm = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return h! * 60 + m!;
};

/** Mon–Thu and Sat: 10:00–14:00 and 15:00–20:00. Friday: break for Jumu'ah prayers. Sunday off. */
const SALON_WEEK = [
  ...[1, 2, 3, 4, 6].flatMap((weekday) => [
    { weekday, start: '10:00', end: '14:00' },
    { weekday, start: '15:00', end: '20:00' },
  ]),
  { weekday: 5, start: '10:00', end: '12:30' },
  { weekday: 5, start: '14:30', end: '20:00' },
];

const ZONE = 'Asia/Karachi';
const today = () => DateTime.now().setZone(ZONE).startOf('day');

const CUSTOMERS = [
  'Fatima Noor',
  'Usman Tariq',
  'Hira Shah',
  'Bilal Ahmed',
  'Sana Malik',
  'Ali Raza',
  'Mehwish Iqbal',
  'Omar Farooq',
  'Ayesha Siddiqui',
  'Kamran Javed',
  'Nida Hussain',
  'Saad Qureshi',
];

/** A small seeded random generator, so every reset produces the same demo history. */
function random(seed: number): () => number {
  return () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
    return seed / 2 ** 31;
  };
}

type Tx = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];
interface SeedService {
  id: string;
  durationMinutes: number;
  bufferAfterMinutes: number;
  priceMinor: number;
}

/**
 * Eight weeks of history and the next ten days, so the dashboard and stats have something to
 * show. Appointments start two hours apart (longest service + buffer is 105 minutes), so no two
 * overlap for the same stylist, and about half the near-future times stay free to book.
 */
async function seedBookings(
  tx: Tx,
  businessId: string,
  team: { staff: { id: string }; services: SeedService[] }[],
): Promise<void> {
  const rand = random(42);
  const pick = <T>(items: T[]): T => items[Math.floor(rand() * items.length)]!;
  const now = DateTime.now();

  const customers = [];
  for (const name of CUSTOMERS) {
    const first = name.split(' ')[0]!.toLowerCase();
    customers.push(
      await tx.customer.create({
        data: {
          businessId,
          name,
          email: `${first}@example.com`,
          phone: `+92 300 ${String(1_000_000 + customers.length * 7919).slice(0, 7)}`,
        },
      }),
    );
  }
  // Someone who booked by phone and gave no email.
  customers.push(
    await tx.customer.create({
      data: { businessId, name: 'Rashid Mehmood', phone: '+92 321 5550000' },
    }),
  );

  for (let offset = -56; offset <= 10; offset++) {
    const day = today().plus({ days: offset });
    if (day.weekday === 7) continue; // closed on Sundays
    // Friday's midday slot falls in the Jumu'ah break.
    const hours = day.weekday === 5 ? [10, 15, 17] : [10, 12, 15, 17];
    for (const { staff, services } of team) {
      for (const hour of hours) {
        // Busier in the past (that's what the stats show), quieter ahead (room to book).
        if (rand() > (offset < 0 ? 0.6 : 0.35)) continue;
        const service = pick(services);
        const start = day.set({ hour });
        const end = start.plus({ minutes: service.durationMinutes });
        const status = statusFor(start < now, rand());
        await tx.booking.create({
          data: {
            businessId,
            staffId: staff.id,
            serviceId: service.id,
            customerId: pick(customers).id,
            startAt: start.toJSDate(),
            endAt: end.toJSDate(),
            blockedUntil: end.plus({ minutes: service.bufferAfterMinutes }).toJSDate(),
            status,
            cancelledAt: status === 'CANCELLED' ? start.minus({ days: 1 }).toJSDate() : null,
            source: rand() < 0.25 ? 'DASHBOARD' : 'WEB',
            priceMinor: service.priceMinor,
            manageTokenHash: createHash('sha256').update(randomBytes(32)).digest('hex'),
          },
        });
      }
    }
  }
}

function statusFor(past: boolean, r: number) {
  if (past) {
    if (r < 0.08) return 'NO_SHOW' as const;
    if (r < 0.18) return 'CANCELLED' as const;
    if (r < 0.22) return 'CONFIRMED' as const; // outcome not recorded yet
    return 'COMPLETED' as const;
  }
  if (r < 0.15) return 'PENDING' as const;
  if (r < 0.2) return 'CANCELLED' as const;
  return 'CONFIRMED' as const;
}

async function main(): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // Cascades remove memberships, staff, services, hours, time off and refresh tokens.
    await tx.business.deleteMany({ where: { slug: { in: [DEMO.slug, DEMO.secondSlug] } } });
    await tx.user.deleteMany({ where: { email: { in: [DEMO.owner.email, DEMO.staff.email] } } });

    const [ownerHash, staffHash] = await Promise.all([
      hash(DEMO.owner.password, { type: argon2id }),
      hash(DEMO.staff.password, { type: argon2id }),
    ]);
    const owner = await tx.user.create({
      data: { email: DEMO.owner.email, name: DEMO.owner.name, passwordHash: ownerHash },
    });
    const staffUser = await tx.user.create({
      data: { email: DEMO.staff.email, name: DEMO.staff.name, passwordHash: staffHash },
    });

    const business = await tx.business.create({
      data: {
        slug: DEMO.slug,
        name: 'Glow Salon & Spa',
        timezone: 'Asia/Karachi',
        phone: '+92 300 1234567',
        address: 'Main Boulevard, Gulberg III, Lahore',
        email: DEMO.owner.email,
        listed: true,
        // Three staff exceeds the Free plan, so the demo runs on Pro.
        plan: 'PRO',
        memberships: {
          create: [
            { userId: owner.id, role: 'OWNER' },
            { userId: staffUser.id, role: 'STAFF' },
          ],
        },
      },
    });

    const service = (name: string, durationMinutes: number, rupees: number, buffer = 0) =>
      tx.service.create({
        data: {
          businessId: business.id,
          name,
          durationMinutes,
          bufferAfterMinutes: buffer,
          priceMinor: rupees * 100,
        },
      });
    const haircut = await service('Haircut', 30, 800, 10);
    const beard = await service('Beard trim', 20, 500);
    const colour = await service('Hair colour', 90, 4500, 15);
    const facial = await service('Facial', 60, 3000, 15);
    const blowDry = await service('Blow dry', 30, 1200);

    const staffMember = (
      displayName: string,
      serviceIds: string[],
      userId?: string,
      email?: string,
    ) =>
      tx.staffMember.create({
        data: {
          businessId: business.id,
          displayName,
          userId,
          email,
          services: { create: serviceIds.map((serviceId) => ({ serviceId })) },
          workingHours: {
            create: SALON_WEEK.map((i) => ({
              weekday: i.weekday,
              startMinute: hm(i.start),
              endMinute: hm(i.end),
            })),
          },
        },
      });
    const ayesha = await staffMember(
      'Ayesha',
      [colour.id, facial.id, blowDry.id],
      owner.id,
      owner.email,
    );
    const hamza = await staffMember('Hamza', [haircut.id, beard.id], staffUser.id, staffUser.email);
    const zara = await staffMember('Zara', [haircut.id, facial.id, blowDry.id]);

    // Zara is on leave for two days starting a week from now (whole days, Karachi time).
    const start = new Date();
    start.setUTCDate(start.getUTCDate() + 7);
    start.setUTCHours(-5, 0, 0, 0); // 00:00 in Karachi (UTC+5) is 19:00 UTC the day before
    const end = new Date(start.getTime() + 2 * 24 * 60 * 60 * 1000);
    await tx.timeOff.create({
      data: {
        businessId: business.id,
        staffId: zara.id,
        startsAt: start,
        endsAt: end,
        reason: 'Annual leave',
      },
    });

    await seedBookings(tx, business.id, [
      { staff: ayesha, services: [colour, facial, blowDry] },
      { staff: hamza, services: [haircut, beard] },
      { staff: zara, services: [haircut, facial, blowDry] },
    ]);

    // The same owner also runs a barber shop: one login, two businesses (switch in the menu).
    // Created second, so the salon stays the default business for the demo login.
    const barbers = await tx.business.create({
      data: {
        slug: DEMO.secondSlug,
        name: 'Fade & Co Barbers',
        timezone: ZONE,
        phone: '+92 321 7654321',
        address: 'MM Alam Road, Lahore',
        email: DEMO.owner.email,
        listed: true,
        plan: 'PRO',
        memberships: { create: { userId: owner.id, role: 'OWNER' } },
      },
    });
    const barberService = (name: string, durationMinutes: number, rupees: number) =>
      tx.service.create({
        data: { businessId: barbers.id, name, durationMinutes, priceMinor: rupees * 100 },
      });
    const cut = await barberService('Haircut', 30, 600);
    const shave = await barberService('Hot towel shave', 30, 500);
    const fade = await barberService('Skin fade', 45, 900);
    const barber = (displayName: string, serviceIds: string[]) =>
      tx.staffMember.create({
        data: {
          businessId: barbers.id,
          displayName,
          services: { create: serviceIds.map((serviceId) => ({ serviceId })) },
          workingHours: {
            create: SALON_WEEK.map((i) => ({
              weekday: i.weekday,
              startMinute: hm(i.start),
              endMinute: hm(i.end),
            })),
          },
        },
      });
    const bilal = await barber('Bilal', [cut.id, shave.id, fade.id]);
    const usman = await barber('Usman', [cut.id, fade.id]);
    await seedBookings(tx, barbers.id, [
      { staff: bilal, services: [cut, shave, fade] },
      { staff: usman, services: [cut, fade] },
    ]);
  });

  console.log(`Seeded "${DEMO.slug}" and "${DEMO.secondSlug}" (same owner).`);
  console.log(`  Owner: ${DEMO.owner.email} / ${DEMO.owner.password}`);
  console.log(`  Staff: ${DEMO.staff.email} / ${DEMO.staff.password}`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
