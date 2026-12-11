'use client';

import { CheckCircle2, Circle, Copy, ExternalLink } from 'lucide-react';
import { DateTime } from 'luxon';
import { useMemo } from 'react';
import Link from 'next/link';
import { useQueries } from '@tanstack/react-query';
import type { BusinessDto, WorkingInterval } from '@bookeasy/shared';
import { toast } from 'sonner';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { useAuth, useBusiness } from '@/lib/auth';
import { STATUS_LABEL, STATUS_STYLE } from '@/lib/bookings';
import { keys, useBookings, useBusinessDetails, useServices, useStaff } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { PageHeader } from './dashboard-shell';

export default function OverviewPage() {
  const { state } = useAuth();
  const business = useBusiness();
  const { data: details } = useBusinessDetails(business.id);
  const { data: services } = useServices(business.id);
  const { data: staff } = useStaff(business.id);

  const activeStaff = staff?.filter((s) => s.isActive) ?? [];
  const hours = useQueries({
    queries: activeStaff.map((s) => ({
      queryKey: keys.hours(business.id, s.id),
      queryFn: () => api<WorkingInterval[]>(`/businesses/${business.id}/staff/${s.id}/hours`),
    })),
  });

  const loading = !services || !staff || hours.some((h) => h.isPending);
  const steps = [
    {
      done: (services?.filter((s) => s.isActive).length ?? 0) > 0,
      label: 'Add the services you offer',
      href: '/dashboard/services',
    },
    {
      done: activeStaff.some((s) => s.serviceIds.length > 0),
      label: 'Assign services to your staff',
      href: '/dashboard/staff',
    },
    {
      done: hours.some((h) => (h.data?.length ?? 0) > 0),
      label: 'Set working hours',
      href: '/dashboard/hours',
    },
  ];
  const name = state.status === 'authenticated' ? state.me.user.name.split(' ')[0] : '';

  return (
    <>
      <PageHeader
        title={`Welcome, ${name}`}
        description={
          business.isOwner
            ? 'Get your booking page ready.'
            : `You're on the team at ${business.name}.`
        }
      />
      <div className="grid gap-6 md:grid-cols-2">
        {details && <TodayCard business={details} />}
        <Card>
          <CardHeader>
            <CardTitle>Setup checklist</CardTitle>
            <CardDescription>Customers can book once all three are done.</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-24 w-full" />
            ) : (
              <ul className="grid gap-3">
                {steps.map((step) => (
                  <li key={step.href}>
                    <Link
                      href={step.href}
                      className="flex items-center gap-3 text-sm hover:underline"
                    >
                      {step.done ? (
                        <CheckCircle2
                          role="img"
                          className="size-5 text-emerald-600"
                          aria-label="Done"
                        />
                      ) : (
                        <Circle
                          role="img"
                          className="text-muted-foreground size-5"
                          aria-label="To do"
                        />
                      )}
                      <span
                        className={step.done ? 'text-muted-foreground line-through' : undefined}
                      >
                        {step.label}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Your booking page</CardTitle>
            <CardDescription>
              Share this link with customers — on WhatsApp, Instagram or your shop window.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm">
            <code className="bg-muted w-fit rounded px-2 py-1">/b/{business.slug}</code>
            <div className="flex flex-wrap gap-2">
              <Link
                href={`/b/${business.slug}`}
                target="_blank"
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                <ExternalLink aria-hidden /> Open booking page
              </Link>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const url = `${window.location.origin}/b/${business.slug}`;
                  void navigator.clipboard.writeText(url).then(
                    () => toast.success('Link copied'),
                    () => toast.error(`Couldn't copy. The link is ${url}`),
                  );
                }}
              >
                <Copy aria-hidden /> Copy link
              </Button>
            </div>
            {details && (
              <p className="text-muted-foreground">
                {details.plan === 'PRO' ? 'Pro plan' : 'Free plan'} · {details.timezone} ·{' '}
                {details.autoConfirm
                  ? 'Bookings confirmed automatically'
                  : 'You approve each booking'}
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

/** Today's appointments at a glance; the bookings page has the actions. */
function TodayCard({ business }: { business: BusinessDto }) {
  const zone = business.timezone;
  const today = DateTime.now().setZone(zone).toISODate()!;
  const query = useMemo(() => {
    const start = DateTime.fromISO(today, { zone });
    return { from: start.toISO()!, to: start.plus({ days: 1 }).toISO()! };
  }, [today, zone]);
  const { data: bookings } = useBookings(business.id, query);
  const active = bookings?.filter((b) => b.status !== 'CANCELLED');

  return (
    <Card className="md:col-span-2">
      <CardHeader>
        <CardTitle>Today</CardTitle>
        <CardDescription>
          {DateTime.fromISO(today).toFormat('cccc d LLLL')}
          {active && ` · ${active.length} ${active.length === 1 ? 'booking' : 'bookings'}`}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm">
        {!active ? (
          <Skeleton className="h-16 w-full" />
        ) : active.length === 0 ? (
          <p className="text-muted-foreground">Nothing booked for today.</p>
        ) : (
          <ul className="divide-y">
            {active.slice(0, 6).map((b) => (
              <li key={b.id} className="flex items-center gap-3 py-2">
                <span className="w-16 shrink-0 font-medium tabular-nums">
                  {DateTime.fromISO(b.start, { zone }).toFormat('h:mm a')}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {b.customer.name}
                  <span className="text-muted-foreground">
                    {' '}
                    · {b.service.name} · {b.staff.displayName}
                  </span>
                </span>
                <span className={cn('rounded-full px-2 py-0.5 text-xs', STATUS_STYLE[b.status])}>
                  {STATUS_LABEL[b.status]}
                </span>
              </li>
            ))}
          </ul>
        )}
        <Link
          href="/dashboard/bookings"
          className={buttonVariants({ variant: 'outline', size: 'sm', className: 'w-fit' })}
        >
          All bookings
        </Link>
      </CardContent>
    </Card>
  );
}
