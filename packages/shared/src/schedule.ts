import { z } from 'zod';
import { timeOfDaySchema, timeToMinutes } from './time.js';

/**
 * One working interval on a weekday, in the business's local wall-clock time.
 * Breaks are the gaps between intervals: 09:00–13:00 + 14:00–18:00 = lunch 13:00–14:00.
 * A weekday with no intervals is a day off.
 */
export const workingIntervalSchema = z
  .object({
    weekday: z.number().int().min(1).max(7),
    start: timeOfDaySchema,
    end: timeOfDaySchema,
  })
  .refine((i) => timeToMinutes(i.start) < timeToMinutes(i.end), {
    message: 'End time must be after start time',
    path: ['end'],
  });

export const weeklyHoursSchema = z
  .object({ intervals: z.array(workingIntervalSchema).max(7 * 6) })
  .superRefine(({ intervals }, ctx) => {
    for (let weekday = 1; weekday <= 7; weekday++) {
      const day = intervals
        .map((interval, index) => ({ ...interval, index }))
        .filter((i) => i.weekday === weekday)
        .sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start));
      for (let k = 1; k < day.length; k++) {
        const previous = day[k - 1]!;
        const current = day[k]!;
        // Touching is fine (13:00–14:00 then 14:00–18:00); overlapping is not.
        if (timeToMinutes(current.start) < timeToMinutes(previous.end)) {
          ctx.addIssue({
            code: 'custom',
            message: `Overlaps ${previous.start}–${previous.end}`,
            path: ['intervals', current.index, 'start'],
          });
        }
      }
    }
  });
export type WeeklyHoursInput = z.input<typeof weeklyHoursSchema>;
export type WorkingInterval = z.infer<typeof workingIntervalSchema>;

export const createTimeOffSchema = z
  .object({
    /** Omit for the whole business (e.g. a public holiday). */
    staffId: z.uuid().optional(),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    reason: z.string().trim().max(200).optional(),
  })
  .refine((t) => new Date(t.startsAt) < new Date(t.endsAt), {
    message: 'End must be after start',
    path: ['endsAt'],
  });
export type CreateTimeOffInput = z.input<typeof createTimeOffSchema>;

export interface TimeOffDto {
  id: string;
  staffId: string | null;
  startsAt: string;
  endsAt: string;
  reason: string | null;
}
