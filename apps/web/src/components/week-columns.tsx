'use client';

import { DateTime } from 'luxon';
import { useState } from 'react';
import { cn } from '@/lib/utils';

interface Props {
  /** What the chart shows, e.g. "Bookings per week". */
  title: string;
  weeks: { weekStart: string; value: number }[];
  format: (value: number) => string;
  /** Shorter labels for the axis (e.g. "Rs 12k"). */
  formatTick?: (value: number) => string;
}

/** Rounds up to 1, 2, 2.5 or 5 × 10ⁿ so gridlines land on readable numbers. */
function niceMax(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * magnitude >= value)!;
  return step * magnitude;
}

const weekLabel = (iso: string) => DateTime.fromISO(iso).toFormat('d LLL');

/**
 * A single-series column chart of weekly values. Plain HTML so it is responsive and accessible
 * without a chart library: each column is focusable and has its value as its accessible name,
 * hover or focus shows a tooltip, and the same numbers are available as a table.
 */
export function WeekColumns({ title, weeks, format, formatTick = format }: Props) {
  const [active, setActive] = useState<number | null>(null);
  const max = niceMax(Math.max(...weeks.map((w) => w.value)));
  const ticks = [max, max / 2, 0];
  const last = weeks.length - 1;

  return (
    <figure className="grid gap-3">
      <figcaption className="text-sm font-medium">{title}</figcaption>
      <div className="flex gap-2">
        {/* Y axis labels, recessive. */}
        <div className="text-muted-foreground flex h-40 flex-col justify-between text-right text-[11px] tabular-nums">
          {ticks.map((t) => (
            <span key={t} className="-my-1.5 leading-3">
              {formatTick(t)}
            </span>
          ))}
        </div>
        <div className="relative flex-1">
          {/* Gridlines */}
          <div
            className="pointer-events-none absolute inset-x-0 top-0 flex h-40 flex-col justify-between"
            aria-hidden
          >
            {ticks.map((t) => (
              <div
                key={t}
                className={cn(
                  'border-t',
                  t === 0 ? 'border-border' : 'border-border/50 border-dashed',
                )}
              />
            ))}
          </div>
          <ol className="relative flex h-40 items-end gap-0.5" aria-label={title}>
            {weeks.map((w, i) => (
              <li
                key={w.weekStart}
                tabIndex={0}
                aria-label={`Week of ${weekLabel(w.weekStart)}${i === last ? ' (this week)' : ''}: ${format(w.value)}`}
                onPointerEnter={() => setActive(i)}
                onPointerLeave={() => setActive(null)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                // The whole column slot is the hit target, not just the painted bar.
                className="group focus-visible:ring-ring/50 relative flex h-full flex-1 flex-col items-center justify-end rounded-sm outline-none focus-visible:ring-2"
              >
                {i === last && w.value > 0 && (
                  <span className="text-foreground mb-1 text-[11px] font-medium tabular-nums">
                    {formatTick(w.value)}
                  </span>
                )}
                <div
                  className={cn(
                    'bg-chart-1 w-full max-w-6 rounded-t-[4px] transition-opacity',
                    active !== null && active !== i && 'opacity-50',
                  )}
                  style={{ height: `${(w.value / max) * 100}%` }}
                />
                {active === i && (
                  <div
                    role="tooltip"
                    className="bg-popover text-popover-foreground absolute bottom-full z-10 mb-1 rounded-md border px-2 py-1 text-xs whitespace-nowrap shadow-md"
                  >
                    <p className="font-semibold tabular-nums">{format(w.value)}</p>
                    <p className="text-muted-foreground">
                      Week of {weekLabel(w.weekStart)}
                      {i === last && ' (this week)'}
                    </p>
                  </div>
                )}
              </li>
            ))}
          </ol>
          {/* Every other week is labelled, so a label can spill into its blank neighbour. */}
          <div className="text-muted-foreground mt-1 flex gap-0.5 text-[11px]" aria-hidden>
            {weeks.map((w, i) => (
              <span
                key={w.weekStart}
                className="flex min-w-0 flex-1 justify-center whitespace-nowrap"
              >
                {i === last ? 'This wk' : i % 2 === last % 2 ? weekLabel(w.weekStart) : ''}
              </span>
            ))}
          </div>
        </div>
      </div>
      <details className="text-sm">
        <summary className="text-muted-foreground cursor-pointer text-xs">Show as table</summary>
        <table className="mt-2 w-full text-xs">
          <thead>
            <tr className="text-muted-foreground text-left">
              <th className="py-1 font-normal">Week of</th>
              <th className="py-1 text-right font-normal">{title}</th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((w, i) => (
              <tr key={w.weekStart} className="border-t">
                <td className="py-1">
                  {weekLabel(w.weekStart)}
                  {i === last && ' (this week)'}
                </td>
                <td className="py-1 text-right tabular-nums">{format(w.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
