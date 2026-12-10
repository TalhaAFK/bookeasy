import { registerSchema } from './auth.js';
import { slugify, slugSchema } from './business.js';
import { formatMoney, toMinorUnits } from './money.js';
import { isValidTimeZone, minutesToTime, timeToMinutes } from './time.js';

describe('time helpers', () => {
  it('converts between HH:mm and minutes after midnight', () => {
    expect(timeToMinutes('00:00')).toBe(0);
    expect(timeToMinutes('09:30')).toBe(570);
    expect(timeToMinutes('24:00')).toBe(1440);
    expect(minutesToTime(570)).toBe('09:30');
    expect(minutesToTime(1440)).toBe('24:00');
  });

  it('validates IANA time zones', () => {
    expect(isValidTimeZone('Asia/Karachi')).toBe(true);
    expect(isValidTimeZone('America/New_York')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });
});

describe('slugs', () => {
  it('derives a URL-safe slug from a business name', () => {
    expect(slugify('Glow Salon & Spa')).toBe('glow-salon-spa');
    expect(slugify('  Dr. Ayesha’s Clinic  ')).toBe('dr-ayesha-s-clinic');
  });

  it('rejects reserved and malformed slugs', () => {
    expect(slugSchema.safeParse('glow-salon').success).toBe(true);
    expect(slugSchema.safeParse('dashboard').success).toBe(false);
    expect(slugSchema.safeParse('glow--salon').success).toBe(false);
    expect(slugSchema.safeParse('-glow').success).toBe(false);
    expect(slugSchema.safeParse('ab').success).toBe(false);
  });
});

describe('money', () => {
  it('stores rupees as integer paisa without floating-point drift', () => {
    expect(toMinorUnits(0.1 + 0.2)).toBe(30);
    expect(toMinorUnits(1500)).toBe(150_000);
  });

  it('formats PKR amounts', () => {
    expect(formatMoney(150_000)).toContain('1,500');
  });
});

describe('registerSchema', () => {
  it('normalises email to lowercase and trims the name', () => {
    const parsed = registerSchema.parse({
      name: '  Talha  ',
      email: '  Owner@Example.COM ',
      password: 'correct-horse',
    });
    expect(parsed).toEqual({
      name: 'Talha',
      email: 'owner@example.com',
      password: 'correct-horse',
    });
  });

  it('enforces password length bounds', () => {
    const base = { name: 'Talha', email: 'a@b.co' };
    expect(registerSchema.safeParse({ ...base, password: 'short' }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, password: 'x'.repeat(129) }).success).toBe(false);
  });
});
