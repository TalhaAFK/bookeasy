import {
  allowedTransitions,
  canReschedule,
  bookingListQuerySchema,
  manualBookingSchema,
} from './manage-bookings.js';

const NOW = new Date('2027-03-10T10:00:00Z');
const PAST = '2027-03-10T09:00:00Z';
const FUTURE = '2027-03-10T11:00:00Z';

describe('booking lifecycle', () => {
  it('lets a pending booking be confirmed or cancelled before it starts', () => {
    expect(allowedTransitions({ status: 'PENDING', start: FUTURE }, NOW)).toEqual([
      'CONFIRMED',
      'CANCELLED',
    ]);
  });

  it('records outcomes only once the appointment has started', () => {
    expect(allowedTransitions({ status: 'CONFIRMED', start: FUTURE }, NOW)).toEqual(['CANCELLED']);
    expect(allowedTransitions({ status: 'CONFIRMED', start: PAST }, NOW)).toEqual([
      'CANCELLED',
      'COMPLETED',
      'NO_SHOW',
    ]);
  });

  it('treats the exact start time as started', () => {
    expect(allowedTransitions({ status: 'CONFIRMED', start: NOW }, NOW)).toContain('NO_SHOW');
  });

  it('allows correcting completed ↔ no-show, and nothing else', () => {
    expect(allowedTransitions({ status: 'COMPLETED', start: PAST }, NOW)).toEqual(['NO_SHOW']);
    expect(allowedTransitions({ status: 'NO_SHOW', start: PAST }, NOW)).toEqual(['COMPLETED']);
  });

  it('never reopens a cancelled booking', () => {
    expect(allowedTransitions({ status: 'CANCELLED', start: FUTURE }, NOW)).toEqual([]);
  });

  it('reschedules only active bookings that have not started', () => {
    expect(canReschedule({ status: 'CONFIRMED', start: FUTURE }, NOW)).toBe(true);
    expect(canReschedule({ status: 'PENDING', start: FUTURE }, NOW)).toBe(true);
    expect(canReschedule({ status: 'CONFIRMED', start: PAST }, NOW)).toBe(false);
    expect(canReschedule({ status: 'CANCELLED', start: FUTURE }, NOW)).toBe(false);
  });
});

describe('manualBookingSchema', () => {
  const base = {
    serviceId: '01900000-0000-7000-8000-000000000001',
    start: '2027-03-10T05:00:00Z',
  };

  it('accepts a phone-only walk-in and drops blank fields', () => {
    const parsed = manualBookingSchema.parse({
      ...base,
      customer: { name: 'Bilal', email: '', phone: ' 0300 1234567 ' },
      notes: '',
    });
    expect(parsed.customer).toEqual({ name: 'Bilal', phone: '0300 1234567' });
    expect(parsed.notes).toBeUndefined();
  });

  it('requires a phone number or an email', () => {
    const result = manualBookingSchema.safeParse({ ...base, customer: { name: 'Bilal' } });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['customer', 'phone']);
  });

  it('still validates an email when one is given', () => {
    expect(
      manualBookingSchema.safeParse({ ...base, customer: { name: 'Bilal', email: 'nope' } })
        .success,
    ).toBe(false);
  });
});

describe('bookingListQuerySchema', () => {
  it('coerces the limit from the query string and applies defaults', () => {
    expect(bookingListQuerySchema.parse({ limit: '50' })).toEqual({ limit: 50, order: 'asc' });
  });

  it('rejects timestamps without an offset', () => {
    expect(bookingListQuerySchema.safeParse({ from: '2027-03-10T00:00:00' }).success).toBe(false);
  });
});
