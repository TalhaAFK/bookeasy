import { availabilityQuerySchema, createBookingSchema, localDateSchema } from './booking.js';

const id = '01a260f0-e5f1-719a-bae4-1fdad3b83700';

describe('booking schemas', () => {
  it('accepts real calendar dates only', () => {
    expect(localDateSchema.safeParse('2027-02-28').success).toBe(true);
    expect(localDateSchema.safeParse('2027-02-30').success).toBe(false);
    expect(localDateSchema.safeParse('28/02/2027').success).toBe(false);
  });

  it('treats a missing staffId as "any staff"', () => {
    expect(availabilityQuerySchema.parse({ serviceId: id, date: '2027-01-04' })).toEqual({
      serviceId: id,
      date: '2027-01-04',
    });
  });

  it('requires an explicit offset on the start time', () => {
    const base = { serviceId: id, customer: { name: 'Sana', email: 'sana@example.com' } };
    expect(createBookingSchema.safeParse({ ...base, start: '2027-01-04T05:00:00Z' }).success).toBe(
      true,
    );
    expect(createBookingSchema.safeParse({ ...base, start: '2027-01-04T10:00:00' }).success).toBe(
      false,
    );
  });

  it('normalises the customer: lowercased email, empty optional fields dropped', () => {
    const parsed = createBookingSchema.parse({
      serviceId: id,
      start: '2027-01-04T05:00:00.000Z',
      customer: { name: ' Sana ', email: ' Sana@Example.com ', phone: '' },
      notes: '   ',
    });
    expect(parsed.customer).toEqual({ name: 'Sana', email: 'sana@example.com', phone: undefined });
    expect(parsed.notes).toBeUndefined();
  });
});
