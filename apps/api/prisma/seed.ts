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

/** The first day at least `daysAhead` from today that isn't Sunday (the salon's day off). */
function nextOpenDay(daysAhead: number): DateTime {
  let day = today().plus({ days: daysAhead });
  if (day.weekday === 7) day = day.plus({ days: 1 });
  return day;
}

async function main(): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // Cascades remove memberships, staff, services, hours, time off and refresh tokens.
    await tx.business.deleteMany({ where: { slug: DEMO.slug } });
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

    // A few upcoming appointments so the booking page shows some times as taken.
    const day1 = nextOpenDay(1);
    const day2 = nextOpenDay(day1.diff(today(), 'days').days + 1);
    const bookings = [
      { staff: hamza, service: haircut, at: day1.set({ hour: 11 }), who: 'Fatima Noor' },
      { staff: zara, service: facial, at: day1.set({ hour: 15 }), who: 'Usman Tariq' },
      {
        staff: ayesha,
        service: colour,
        at: day2.set({ hour: 12 }),
        who: 'Hira Shah',
        status: 'PENDING' as const,
      },
    ];
    for (const b of bookings) {
      const email = `${b.who.split(' ')[0]!.toLowerCase()}@example.com`;
      const customer = await tx.customer.create({
        data: { businessId: business.id, name: b.who, email },
      });
      const startAt = b.at.toJSDate();
      const endAt = b.at.plus({ minutes: b.service.durationMinutes }).toJSDate();
      await tx.booking.create({
        data: {
          businessId: business.id,
          staffId: b.staff.id,
          serviceId: b.service.id,
          customerId: customer.id,
          startAt,
          endAt,
          blockedUntil: new Date(endAt.getTime() + b.service.bufferAfterMinutes * 60_000),
          status: b.status ?? 'CONFIRMED',
          manageTokenHash: createHash('sha256').update(randomBytes(32)).digest('hex'),
        },
      });
    }
  });

  console.log(`Seeded "${DEMO.slug}".`);
  console.log(`  Owner: ${DEMO.owner.email} / ${DEMO.owner.password}`);
  console.log(`  Staff: ${DEMO.staff.email} / ${DEMO.staff.password}`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
