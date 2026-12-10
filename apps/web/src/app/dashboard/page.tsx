'use client';

import { CheckCircle2, Circle } from 'lucide-react';
import Link from 'next/link';
import { useQueries } from '@tanstack/react-query';
import type { WorkingInterval } from '@bookeasy/shared';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { useAuth, useBusiness } from '@/lib/auth';
import { keys, useBusinessDetails, useServices, useStaff } from '@/lib/queries';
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
            <CardTitle className="flex items-center gap-2">
              Your booking page <Badge variant="secondary">Next milestone</Badge>
            </CardTitle>
            <CardDescription>
              Customers will book at this address. The public page arrives with the slot engine.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            <code className="bg-muted w-fit rounded px-2 py-1">bookeasy.app/b/{business.slug}</code>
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
