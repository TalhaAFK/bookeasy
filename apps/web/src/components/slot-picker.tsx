'use client';

import type { AvailableSlotDto } from '@bookeasy/shared';
import { DateTime } from 'luxon';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/** A horizontal strip of days; used by the public booking page and the dashboard. */
export function DayStrip({
  days,
  value,
  onChange,
}: {
  days: DateTime[];
  /** Selected local date, "YYYY-MM-DD". */
  value: string;
  onChange: (date: string) => void;
}) {
  return (
    <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2" role="group" aria-label="Day">
      {days.map((d) => {
        const iso = d.toISODate()!;
        return (
          <button
            key={iso}
            type="button"
            aria-pressed={iso === value}
            aria-label={d.toFormat('ccc d LLL')}
            onClick={() => onChange(iso)}
            className={cn(
              'flex w-14 shrink-0 flex-col items-center rounded-lg border py-2 text-sm transition-colors',
              iso === value
                ? 'bg-primary text-primary-foreground border-primary'
                : 'bg-background hover:bg-muted',
            )}
          >
            <span className="text-xs opacity-80">{d.toFormat('ccc')}</span>
            <span className="text-base font-semibold">{d.toFormat('d')}</span>
            <span className="text-xs opacity-80">{d.toFormat('LLL')}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The free times of one day, in the business's time zone. */
export function TimeGrid({
  slots,
  zone,
  value,
  onChange,
  isPending,
  isError,
}: {
  slots: AvailableSlotDto[];
  zone: string;
  /** Selected slot start (UTC ISO). */
  value: string | null;
  onChange: (start: string) => void;
  isPending: boolean;
  isError: boolean;
}) {
  if (isPending) {
    return (
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4" aria-busy="true">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-9" />
        ))}
      </div>
    );
  }
  if (isError) {
    return (
      <p className="text-destructive text-sm">
        Couldn&apos;t load times. Check your connection and try again.
      </p>
    );
  }
  if (slots.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        No free times on this day. Please try another day.
      </p>
    );
  }
  return (
    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4" role="group" aria-label="Time">
      {slots.map((slot) => (
        <Button
          key={slot.start}
          type="button"
          variant={slot.start === value ? 'default' : 'outline'}
          aria-pressed={slot.start === value}
          onClick={() => onChange(slot.start)}
        >
          {DateTime.fromISO(slot.start, { zone }).toFormat('h:mm a')}
        </Button>
      ))}
    </div>
  );
}

/** `count` consecutive local days starting with `first` ("YYYY-MM-DD"). */
export function daysFrom(first: string, zone: string, count: number): DateTime[] {
  const start = DateTime.fromISO(first, { zone });
  return Array.from({ length: count }, (_, i) => start.plus({ days: i }));
}
