'use client';

import { formatMoney, type StatsDto } from '@bookeasy/shared';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { WeekColumns } from '@/components/week-columns';
import { useBusiness } from '@/lib/auth';
import { useStats } from '@/lib/queries';
import { PageHeader } from '../dashboard-shell';

const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 });
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

export default function StatsPage() {
  const business = useBusiness();
  const { data: stats, isError } = useStats(business.id, business.isOwner);

  if (!business.isOwner) {
    return <p className="text-muted-foreground text-sm">Only the owner can see stats.</p>;
  }

  return (
    <>
      <PageHeader
        title="Stats"
        description={`The last ${stats?.weeks.length ?? 8} weeks, Monday to Sunday${stats ? `, ${stats.timezone.replace('_', ' ')} time` : ''}.`}
      />
      {isError ? (
        <p className="text-destructive text-sm">Couldn&apos;t load stats. Try again.</p>
      ) : !stats ? (
        <div className="grid gap-4" aria-busy="true" aria-label="Loading stats">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : (
        <StatsView stats={stats} />
      )}
    </>
  );
}

function StatsView({ stats }: { stats: StatsDto }) {
  const { totals } = stats;
  const money = (minor: number) => formatMoney(minor, stats.currency);
  const recorded = totals.completed + totals.noShows;

  return (
    <div className="grid gap-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile
          label="Bookings"
          value={String(totals.bookings)}
          note={`${totals.cancelled} cancelled, not counted`}
        />
        <Tile
          label="No-show rate"
          value={totals.noShowRate === null ? '—' : percent.format(totals.noShowRate)}
          note={
            recorded === 0
              ? 'No outcomes recorded yet'
              : `${totals.noShows} of ${recorded} with a recorded outcome`
          }
        />
        <Tile
          label="Revenue estimate"
          value={money(totals.revenueMinor)}
          note={`${money(totals.collectedMinor)} collected so far`}
        />
        <Tile
          label="Today"
          value={String(stats.today)}
          note={
            <>
              {stats.upcoming} upcoming
              {stats.pending > 0 && (
                <>
                  {' · '}
                  <Link href="/dashboard/bookings" className="underline">
                    {stats.pending} to confirm
                  </Link>
                </>
              )}
            </>
          }
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardContent>
            <WeekColumns
              title="Bookings per week"
              weeks={stats.weeks.map((w) => ({ weekStart: w.weekStart, value: w.bookings }))}
              format={(v) => `${v} ${v === 1 ? 'booking' : 'bookings'}`}
              formatTick={(v) => String(v)}
            />
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <WeekColumns
              title="Revenue estimate per week (Rs)"
              weeks={stats.weeks.map((w) => ({ weekStart: w.weekStart, value: w.revenueMinor }))}
              format={money}
              formatTick={(v) => compact.format(v / 100)}
            />
          </CardContent>
        </Card>
      </div>

      <Card size="sm">
        <CardHeader>
          <CardTitle className="text-sm">How these are counted</CardTitle>
        </CardHeader>
        <CardContent className="text-muted-foreground grid gap-1 text-xs">
          <p>Bookings: every booking in the period that wasn&apos;t cancelled.</p>
          <p>
            No-show rate: no-shows out of bookings you marked completed or no-show. Past bookings
            still marked confirmed aren&apos;t counted either way.
          </p>
          <p>
            Revenue estimate: the price at the time of booking, for completed, confirmed and pending
            bookings (no-shows excluded).
          </p>
          <p>
            Collected: bookings marked paid, by card online or in person (cash, card machine,
            transfer). Refunds aren&apos;t counted.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: React.ReactNode }) {
  return (
    <Card size="sm">
      <CardContent className="grid gap-1">
        <p className="text-muted-foreground text-xs">{label}</p>
        <p className="text-2xl font-semibold tabular-nums">{value}</p>
        <p className="text-muted-foreground text-xs">{note}</p>
      </CardContent>
    </Card>
  );
}
