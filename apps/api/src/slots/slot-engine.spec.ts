import {
  computeSlots,
  localDayRange,
  type SlotEngineInput,
  type StaffSchedule,
} from './slot-engine';

/** 2027-01-04 is a Monday (ISO weekday 1). Karachi is UTC+5 all year. */
const MONDAY = '2027-01-04';
const KARACHI = 'Asia/Karachi';

const hm = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return h! * 60 + m!;
};

/** Monday working interval in local time. */
const mon = (start: string, end: string) => ({
  weekday: 1,
  startMinute: hm(start),
  endMinute: hm(end),
});

/** A local Karachi wall-clock time on MONDAY, as a UTC instant. */
const pk = (time: string, date = MONDAY) => new Date(`${date}T${time}:00+05:00`);

const busy = (from: string, to: string) => ({ start: pk(from), end: pk(to) });

function input(staff: StaffSchedule[], overrides: Partial<SlotEngineInput> = {}): SlotEngineInput {
  return {
    date: MONDAY,
    now: new Date('2027-01-01T00:00:00Z'),
    timezone: KARACHI,
    slotStepMinutes: 15,
    minLeadMinutes: 0,
    maxAdvanceDays: 60,
    durationMinutes: 30,
    bufferAfterMinutes: 0,
    staff,
    ...overrides,
  };
}

/** Slot start times as local Karachi "HH:mm" for readable assertions. */
function localTimes(slots: { start: string }[], zone = KARACHI): string[] {
  return slots.map((s) =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(s.start)),
  );
}

const alone = (intervals: StaffSchedule['intervals'], busyList: StaffSchedule['busy'] = []) => [
  { id: 'a', intervals, busy: busyList },
];

describe('computeSlots', () => {
  it('offers every step within a working interval where the service fits', () => {
    const slots = computeSlots(input(alone([mon('10:00', '12:00')])));
    expect(localTimes(slots)).toEqual([
      '10:00',
      '10:15',
      '10:30',
      '10:45',
      '11:00',
      '11:15',
      '11:30',
    ]);
  });

  it('returns UTC instants converted from the business time zone', () => {
    const [first] = computeSlots(input(alone([mon('10:00', '11:00')])));
    expect(first).toEqual({ start: '2027-01-04T05:00:00.000Z', staffIds: ['a'] });
  });

  it('respects breaks between intervals', () => {
    const slots = computeSlots(
      input(alone([mon('09:00', '11:00'), mon('12:00', '13:00')]), {
        durationMinutes: 60,
        slotStepMinutes: 30,
      }),
    );
    expect(localTimes(slots)).toEqual(['09:00', '09:30', '10:00', '12:00']);
  });

  it('drops start times where the service would run past the end of the interval', () => {
    const slots = computeSlots(
      input(alone([mon('10:00', '11:00')]), { durationMinutes: 45, slotStepMinutes: 30 }),
    );
    expect(localTimes(slots)).toEqual(['10:00']);
  });

  it('is empty on a day without working hours', () => {
    const tuesdayOnly = [{ weekday: 2, startMinute: hm('09:00'), endMinute: hm('17:00') }];
    expect(computeSlots(input(alone(tuesdayOnly)))).toEqual([]);
  });

  it('supports an interval ending at midnight (24:00)', () => {
    const slots = computeSlots(
      input(alone([mon('23:00', '24:00')]), { durationMinutes: 60, slotStepMinutes: 60 }),
    );
    expect(localTimes(slots)).toEqual(['23:00']);
  });

  describe('busy time', () => {
    it('removes starts that overlap an existing booking', () => {
      const slots = computeSlots(
        input(alone([mon('10:00', '12:00')], [busy('10:30', '11:00')]), { slotStepMinutes: 30 }),
      );
      expect(localTimes(slots)).toEqual(['10:00', '11:00', '11:30']);
    });

    it('allows a booking that ends exactly when another starts', () => {
      const slots = computeSlots(
        input(alone([mon('10:00', '11:00')], [busy('10:30', '11:00')]), { slotStepMinutes: 30 }),
      );
      expect(localTimes(slots)).toEqual(['10:00']);
    });

    it('counts the buffer as busy, but lets the buffer run past closing time', () => {
      // 30 min service + 15 min buffer = 45 min blocked per booking.
      const slots = computeSlots(
        input(alone([mon('10:00', '11:00')], [busy('10:45', '11:00')]), {
          bufferAfterMinutes: 15,
        }),
      );
      // 10:00 blocks until 10:45 (touching, fine); 10:15 would block until 11:00 (overlaps).
      expect(localTimes(slots)).toEqual(['10:00']);

      const lastOfDay = computeSlots(
        input(alone([mon('10:00', '11:00')]), { bufferAfterMinutes: 15, slotStepMinutes: 30 }),
      );
      // 10:30–11:00 ends at closing; its buffer to 11:15 is allowed.
      expect(localTimes(lastOfDay)).toEqual(['10:00', '10:30']);
    });

    it('removes starts during time off', () => {
      const slots = computeSlots(
        input(alone([mon('09:00', '13:00')], [busy('10:00', '12:00')]), { slotStepMinutes: 60 }),
      );
      expect(localTimes(slots)).toEqual(['09:00', '12:00']);
    });
  });

  describe('booking window', () => {
    it('skips starts sooner than the minimum lead time', () => {
      const slots = computeSlots(
        input(alone([mon('10:00', '13:00')]), {
          now: pk('10:20'),
          minLeadMinutes: 60, // earliest start 11:20
          slotStepMinutes: 30,
        }),
      );
      expect(localTimes(slots)).toEqual(['11:30', '12:00', '12:30']);
    });

    it('is empty for past dates and dates beyond the advance window', () => {
      const staff = alone([mon('10:00', '11:00')]);
      expect(computeSlots(input(staff, { now: pk('09:00', '2027-01-05') }))).toEqual([]);
      // 2027-01-04 is 3 days after 2027-01-01.
      expect(computeSlots(input(staff, { maxAdvanceDays: 2 }))).toEqual([]);
      expect(computeSlots(input(staff, { maxAdvanceDays: 3 }))).not.toEqual([]);
    });

    it('measures "today" in the business time zone, not UTC', () => {
      // 2027-01-03T20:00Z is already 01:00 on Monday 4 Jan in Karachi: Monday is "today".
      const slots = computeSlots(
        input(alone([mon('10:00', '11:00')]), {
          now: new Date('2027-01-03T20:00:00Z'),
          maxAdvanceDays: 1,
        }),
      );
      expect(slots).not.toEqual([]);
    });
  });

  describe('daylight saving time (America/New_York)', () => {
    const NY = 'America/New_York';
    const nineToTen = (weekday: number) => [
      {
        id: 'a',
        intervals: [{ weekday, startMinute: hm('09:00'), endMinute: hm('10:00') }],
        busy: [],
      },
    ];
    const ny = (date: string, weekday: number) =>
      computeSlots(
        input(nineToTen(weekday), {
          date,
          timezone: NY,
          now: new Date('2027-01-01T00:00:00Z'),
          maxAdvanceDays: 365,
          slotStepMinutes: 60,
          durationMinutes: 60,
        }),
      );

    it('keeps 09:00 local on both sides of spring forward (14 Mar 2027)', () => {
      expect(ny('2027-03-13', 6)).toEqual([{ start: '2027-03-13T14:00:00.000Z', staffIds: ['a'] }]); // EST
      expect(ny('2027-03-14', 7)).toEqual([{ start: '2027-03-14T13:00:00.000Z', staffIds: ['a'] }]); // EDT
    });

    it('keeps 09:00 local after fall back (7 Nov 2027)', () => {
      expect(ny('2027-11-06', 6)).toEqual([{ start: '2027-11-06T13:00:00.000Z', staffIds: ['a'] }]); // EDT
      expect(ny('2027-11-07', 7)).toEqual([{ start: '2027-11-07T14:00:00.000Z', staffIds: ['a'] }]); // EST
    });

    it('offers only real instants across the skipped hour', () => {
      // 01:00–04:00 local on spring-forward day is only two real hours (02:00–03:00 doesn't exist).
      const slots = computeSlots(
        input(
          [
            {
              id: 'a',
              intervals: [{ weekday: 7, startMinute: hm('01:00'), endMinute: hm('04:00') }],
              busy: [],
            },
          ],
          {
            date: '2027-03-14',
            timezone: NY,
            maxAdvanceDays: 365,
            slotStepMinutes: 60,
            durationMinutes: 60,
          },
        ),
      );
      expect(slots.map((s) => s.start)).toEqual([
        '2027-03-14T06:00:00.000Z', // 01:00 EST
        '2027-03-14T07:00:00.000Z', // 03:00 EDT
      ]);
    });
  });

  it('merges staff into one list, naming who is free at each start ("any staff")', () => {
    const slots = computeSlots(
      input(
        [
          { id: 'a', intervals: [mon('10:00', '11:00')], busy: [] },
          { id: 'b', intervals: [mon('10:30', '11:30')], busy: [] },
        ],
        { slotStepMinutes: 30 },
      ),
    );
    expect(slots.map((s) => [localTimes([s])[0], s.staffIds])).toEqual([
      ['10:00', ['a']],
      ['10:30', ['a', 'b']],
      ['11:00', ['b']],
    ]);
  });

  it('rejects a malformed date', () => {
    expect(() => computeSlots(input(alone([]), { date: '2027-02-30' }))).toThrow(RangeError);
  });
});

describe('localDayRange', () => {
  it('is local midnight to midnight as UTC instants', () => {
    expect(localDayRange(MONDAY, KARACHI)).toEqual({
      start: new Date('2027-01-03T19:00:00.000Z'),
      end: new Date('2027-01-04T19:00:00.000Z'),
    });
  });
});
