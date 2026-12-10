import { createTimeOffSchema, weeklyHoursSchema } from './schedule.js';

const mon = (start: string, end: string) => ({ weekday: 1, start, end });

describe('weeklyHoursSchema', () => {
  it('accepts a day split by a lunch break', () => {
    const result = weeklyHoursSchema.safeParse({
      intervals: [mon('09:00', '13:00'), mon('14:00', '18:00')],
    });
    expect(result.success).toBe(true);
  });

  it('accepts intervals that touch end-to-start', () => {
    expect(
      weeklyHoursSchema.safeParse({ intervals: [mon('09:00', '13:00'), mon('13:00', '18:00')] })
        .success,
    ).toBe(true);
  });

  it('rejects overlapping intervals on the same day, regardless of input order', () => {
    const result = weeklyHoursSchema.safeParse({
      intervals: [mon('12:00', '18:00'), mon('09:00', '13:00')],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('Overlaps 09:00–13:00');
    // Points at the later-starting interval, which is index 0 in the input.
    expect(result.error?.issues[0]?.path).toEqual(['intervals', 0, 'start']);
  });

  it('allows the same times on different days', () => {
    expect(
      weeklyHoursSchema.safeParse({
        intervals: [mon('09:00', '17:00'), { weekday: 2, start: '09:00', end: '17:00' }],
      }).success,
    ).toBe(true);
  });

  it('rejects an interval that ends before it starts', () => {
    expect(weeklyHoursSchema.safeParse({ intervals: [mon('18:00', '09:00')] }).success).toBe(false);
  });

  it('allows 24:00 as an end time but not as a start time', () => {
    expect(weeklyHoursSchema.safeParse({ intervals: [mon('20:00', '24:00')] }).success).toBe(true);
    expect(weeklyHoursSchema.safeParse({ intervals: [mon('24:00', '24:00')] }).success).toBe(false);
  });

  it('rejects malformed times and weekdays', () => {
    expect(weeklyHoursSchema.safeParse({ intervals: [mon('9:00', '17:00')] }).success).toBe(false);
    expect(
      weeklyHoursSchema.safeParse({ intervals: [{ weekday: 0, start: '09:00', end: '17:00' }] })
        .success,
    ).toBe(false);
  });

  it('treats an empty week as all days off', () => {
    expect(weeklyHoursSchema.safeParse({ intervals: [] }).success).toBe(true);
  });
});

describe('createTimeOffSchema', () => {
  it('requires an explicit UTC offset so the instant is unambiguous', () => {
    expect(
      createTimeOffSchema.safeParse({
        startsAt: '2026-12-25T00:00:00',
        endsAt: '2026-12-26T00:00:00',
      }).success,
    ).toBe(false);
    expect(
      createTimeOffSchema.safeParse({
        startsAt: '2026-12-25T00:00:00+05:00',
        endsAt: '2026-12-26T00:00:00+05:00',
      }).success,
    ).toBe(true);
  });

  it('rejects an end before the start', () => {
    expect(
      createTimeOffSchema.safeParse({
        startsAt: '2026-12-26T00:00:00Z',
        endsAt: '2026-12-25T00:00:00Z',
      }).success,
    ).toBe(false);
  });
});
