import { statsRange, summariseWeeks, weekStarts } from './stats';

describe('weekStarts', () => {
  it('returns Mondays in the business time zone, oldest first, ending with this week', () => {
    // Wednesday 10 March 2027, 12:00 UTC (17:00 in Karachi)
    const now = new Date('2027-03-10T12:00:00Z');
    expect(weekStarts(now, 'Asia/Karachi', 3)).toEqual(['2027-02-22', '2027-03-01', '2027-03-08']);
  });

  it('uses the local date, not the UTC date, near midnight', () => {
    // Sunday 14 March 21:00 UTC is already Monday 15 March 02:00 in Karachi.
    const now = new Date('2027-03-14T21:00:00Z');
    expect(weekStarts(now, 'Asia/Karachi', 1)).toEqual(['2027-03-15']);
    expect(weekStarts(now, 'UTC', 1)).toEqual(['2027-03-08']);
  });

  it('keeps calendar weeks across a daylight-saving change', () => {
    // US clocks spring forward on Sunday 14 March 2027.
    const now = new Date('2027-03-17T12:00:00Z');
    expect(weekStarts(now, 'America/New_York', 2)).toEqual(['2027-03-08', '2027-03-15']);
  });
});

describe('statsRange', () => {
  it('spans from the first local Monday to the Monday after the last week', () => {
    const range = statsRange(['2027-03-01', '2027-03-08'], 'Asia/Karachi');
    expect(range.from.toISOString()).toBe('2027-02-28T19:00:00.000Z');
    expect(range.to.toISOString()).toBe('2027-03-14T19:00:00.000Z');
  });
});

describe('summariseWeeks', () => {
  const week = (weekStart: string, counts: Partial<Record<string, number>> = {}) => ({
    weekStart,
    bookings: 0,
    completed: 0,
    noShows: 0,
    cancelled: 0,
    revenueMinor: 0,
    collectedMinor: 0,
    ...counts,
  });

  it('fills weeks without bookings with zeros, in order', () => {
    const { weeks } = summariseWeeks(
      [week('2027-03-08', { bookings: 2 })],
      ['2027-03-01', '2027-03-08'],
    );
    expect(weeks).toEqual([week('2027-03-01'), week('2027-03-08', { bookings: 2 })]);
  });

  it('computes the no-show rate from recorded outcomes only', () => {
    const { totals } = summariseWeeks(
      [
        week('2027-03-01', {
          bookings: 10,
          completed: 6,
          noShows: 1,
          revenueMinor: 500,
          collectedMinor: 300,
        }),
        week('2027-03-08', { bookings: 5, completed: 2, noShows: 1, cancelled: 3 }),
      ],
      ['2027-03-01', '2027-03-08'],
    );
    expect(totals).toEqual({
      bookings: 15,
      completed: 8,
      noShows: 2,
      cancelled: 3,
      noShowRate: 0.2,
      revenueMinor: 500,
      collectedMinor: 300,
    });
  });

  it('reports no rate, rather than 0%, when no outcome has been recorded', () => {
    const { totals } = summariseWeeks([week('2027-03-08', { bookings: 4 })], ['2027-03-08']);
    expect(totals.noShowRate).toBeNull();
  });
});
