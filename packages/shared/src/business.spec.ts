import { createBusinessSchema, updateBusinessSchema } from './business.js';
import { updateServiceSchema } from './catalog.js';

describe('business schemas', () => {
  it('fills in sensible defaults when creating', () => {
    const parsed = createBusinessSchema.parse({ name: 'Glow Salon', slug: 'glow-salon' });
    expect(parsed).toMatchObject({
      timezone: 'Asia/Karachi',
      autoConfirm: true,
      slotStepMinutes: 15,
      ownerIsStaff: true,
    });
  });

  it('a partial update contains only the fields that were sent', () => {
    // If defaults leaked into updates, PATCH {name} would silently reset the time zone.
    expect(updateBusinessSchema.parse({ name: 'New Name' })).toEqual({ name: 'New Name' });
  });

  it('rejects an unknown time zone', () => {
    expect(updateBusinessSchema.safeParse({ timezone: 'Asia/Lahore' }).success).toBe(false);
  });
});

describe('service schemas', () => {
  it('a partial service update does not reset the buffer to its default', () => {
    expect(updateServiceSchema.parse({ priceMinor: 120_000 })).toEqual({ priceMinor: 120_000 });
  });
});
