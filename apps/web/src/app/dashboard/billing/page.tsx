'use client';

import { formatMoney, type BillingDto, type BillingRedirectDto } from '@bookeasy/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CreditCard, ExternalLink, FlaskConical, Loader2 } from 'lucide-react';
import { DateTime } from 'luxon';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { useBusiness } from '@/lib/auth';
import { showServerError } from '@/lib/forms';
import { keys } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { PageHeader } from '../dashboard-shell';

type Return = 'success' | 'cancelled' | null;

const longDate = (iso: string) => DateTime.fromISO(iso).toFormat('d LLLL yyyy');

export default function BillingPage() {
  const business = useBusiness();
  if (!business.isOwner) {
    return <PageHeader title="Billing" description="Only the business owner can see billing." />;
  }
  return (
    // useSearchParams needs a Suspense boundary (the page is prerendered without the query).
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <Billing businessId={business.id} />
    </Suspense>
  );
}

function checkoutReturn(value: string | null): Return {
  return value === 'success' || value === 'cancelled' ? value : null;
}

function Billing({ businessId }: { businessId: string }) {
  const queryClient = useQueryClient();
  // ?checkout=… when the payment page sends the owner back here; kept after the URL is cleaned.
  const searchParams = useSearchParams();
  const [returned] = useState<Return>(() => checkoutReturn(searchParams.get('checkout')));

  const billing = useQuery({
    queryKey: keys.billing(businessId),
    queryFn: () => api<BillingDto>(`/businesses/${businessId}/billing`),
    // After paying, the plan changes when the payment provider's webhook arrives: poll until then.
    refetchInterval: (query) =>
      returned === 'success' && query.state.data?.plan !== 'PRO' ? 2000 : false,
  });

  useEffect(() => {
    if (!returned) return;
    window.history.replaceState(null, '', window.location.pathname);
    if (returned === 'success') {
      // Ask the API to re-read the subscription too, in case the webhook is slow or can't arrive.
      void api<BillingDto>(`/businesses/${businessId}/billing/refresh`, { method: 'POST' })
        .then((data) => queryClient.setQueryData(keys.billing(businessId), data))
        .catch(() => undefined);
    }
  }, [businessId, queryClient, returned]);

  const go = useMutation({
    mutationFn: (to: 'checkout' | 'portal') =>
      api<BillingRedirectDto>(`/businesses/${businessId}/billing/${to}`, { method: 'POST' }),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (error) => showServerError(error),
  });

  const data = billing.data;
  return (
    <>
      <PageHeader title="Billing" description="Your plan, this month's usage, and payments." />
      {billing.isError && (
        <p className="text-destructive text-sm">Couldn&apos;t load billing. Try again.</p>
      )}
      {!data ? (
        !billing.isError && <Skeleton className="h-96 w-full" />
      ) : (
        <div className="flex flex-col gap-6">
          <Notices data={data} returned={returned} onManage={() => go.mutate('portal')} />
          <div className="grid gap-4 md:grid-cols-2">
            <PlanCard
              name="Free"
              price="Free forever"
              current={data.plan === 'FREE'}
              features={freeFeatures(data)}
            />
            <PlanCard
              name="Pro"
              price={
                data.proPrice
                  ? `${formatMoney(data.proPrice.amountMinor, data.proPrice.currency)} / ${data.proPrice.interval}`
                  : 'Paid monthly'
              }
              current={data.plan === 'PRO'}
              features={[
                'Unlimited online bookings',
                'Unlimited staff',
                'Booking emails and reminders',
              ]}
              footer={
                <ProAction
                  data={data}
                  pending={go.isPending ? go.variables : null}
                  go={go.mutate}
                />
              }
            />
          </div>
          <Usage data={data} />
        </div>
      )}
    </>
  );
}

function freeFeatures(data: BillingDto): string[] {
  const free = data.plan === 'FREE' ? data.limits : null;
  const bookings = free?.maxOnlineBookingsPerMonth ?? 50;
  const staff = free?.maxStaff ?? 1;
  return [
    `${bookings} online bookings a month`,
    `${staff} staff member${staff === 1 ? '' : 's'}`,
    'Booking emails and reminders',
  ];
}

function Notices({
  data,
  returned,
  onManage,
}: {
  data: BillingDto;
  returned: Return;
  onManage: () => void;
}) {
  const sub = data.subscription;
  return (
    <>
      {returned === 'success' &&
        (data.plan === 'PRO' ? (
          <Alert>
            <Check aria-hidden />
            <AlertTitle>Payment received: you&apos;re on Pro</AlertTitle>
            <AlertDescription>
              Unlimited online bookings and staff are on. We&apos;ve emailed you a confirmation.
            </AlertDescription>
          </Alert>
        ) : (
          <Alert>
            <Loader2 className="animate-spin" aria-hidden />
            <AlertTitle>Confirming your payment…</AlertTitle>
            <AlertDescription>This usually takes a few seconds.</AlertDescription>
          </Alert>
        ))}
      {returned === 'cancelled' && (
        <Alert>
          <AlertTitle>Checkout cancelled</AlertTitle>
          <AlertDescription>You haven&apos;t been charged.</AlertDescription>
        </Alert>
      )}
      {sub?.status === 'past_due' && (
        <Alert variant="destructive">
          <CreditCard aria-hidden />
          <AlertTitle>Your last payment failed</AlertTitle>
          <AlertDescription>
            <p>Update your card to keep Pro. We&apos;ll try the payment again.</p>
            <Button size="sm" variant="outline" className="mt-2" onClick={onManage}>
              Update card
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {!data.enabled && (
        <Alert>
          <AlertTitle>Payments aren&apos;t set up on this server</AlertTitle>
          <AlertDescription>
            Every business stays on the Free plan until the server has payment keys (see the
            README&apos;s Billing section).
          </AlertDescription>
        </Alert>
      )}
      {data.sandbox && (
        <Alert>
          <FlaskConical aria-hidden />
          <AlertTitle>Test mode: payments are simulated</AlertTitle>
          <AlertDescription>
            <p>
              Checkout runs on the local payments sandbox. Pay with card{' '}
              <code className="font-mono">4242 4242 4242 4242</code>, any future expiry and any CVC;
              nothing is charged.
            </p>
            {data.sandboxUrl && (
              <a
                href={data.sandboxUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-1 inline-flex items-center gap-1 underline underline-offset-4"
              >
                Open the payments sandbox <ExternalLink className="size-3.5" aria-hidden />
              </a>
            )}
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}

function PlanCard({
  name,
  price,
  current,
  features,
  footer,
}: {
  name: string;
  price: string;
  current: boolean;
  features: string[];
  footer?: React.ReactNode;
}) {
  return (
    <Card role="group" className={cn(current && 'ring-primary ring-2')} aria-label={`${name} plan`}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {name}
          {current && <Badge>Current plan</Badge>}
        </CardTitle>
        <CardDescription>{price}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ul className="flex flex-col gap-2 text-sm">
          {features.map((feature) => (
            <li key={feature} className="flex items-center gap-2">
              <Check className="text-primary size-4" aria-hidden />
              {feature}
            </li>
          ))}
        </ul>
        {footer}
      </CardContent>
    </Card>
  );
}

function ProAction({
  data,
  pending,
  go,
}: {
  data: BillingDto;
  pending: 'checkout' | 'portal' | null | undefined;
  go: (to: 'checkout' | 'portal') => void;
}) {
  const sub = data.subscription;
  if (data.plan === 'PRO' && !sub) {
    // Set on the business directly (the demo businesses), not bought: nothing to manage.
    return <p className="text-muted-foreground text-sm">Pro is included for this business.</p>;
  }
  if (data.plan === 'PRO') {
    const end = sub?.currentPeriodEnd ? longDate(sub.currentPeriodEnd) : null;
    return (
      <div className="flex flex-col gap-3">
        {end && (
          <p className="text-muted-foreground text-sm">
            {sub?.cancelAtPeriodEnd
              ? `Cancelled: you keep Pro until ${end}, then move to Free.`
              : `Renews on ${end}.`}
          </p>
        )}
        <Button variant="outline" onClick={() => go('portal')} disabled={!!pending}>
          {pending === 'portal' && <Loader2 className="animate-spin" aria-hidden />}
          Manage billing
        </Button>
        <p className="text-muted-foreground text-xs">Change your card, see invoices, or cancel.</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <Button onClick={() => go('checkout')} disabled={!data.enabled || !!pending}>
        {pending === 'checkout' && <Loader2 className="animate-spin" aria-hidden />}
        Upgrade to Pro
      </Button>
      {sub && (
        <Button variant="ghost" size="sm" onClick={() => go('portal')} disabled={!!pending}>
          Past invoices
        </Button>
      )}
    </div>
  );
}

function Usage({ data }: { data: BillingDto }) {
  const month = DateTime.fromFormat(data.usage.period, 'yyyy-LL').toFormat('LLLL yyyy');
  return (
    <Card>
      <CardHeader>
        <CardTitle>Usage</CardTitle>
        <CardDescription>
          Online bookings count in {month}. Bookings you add yourself never count.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <Meter
          label="Online bookings this month"
          used={data.usage.onlineBookings}
          max={data.limits.maxOnlineBookingsPerMonth}
        />
        <Meter label="Active staff" used={data.usage.activeStaff} max={data.limits.maxStaff} />
      </CardContent>
    </Card>
  );
}

function Meter({ label, used, max }: { label: string; used: number; max: number | null }) {
  const ratio = max ? Math.min(used / max, 1) : 0;
  return (
    <div>
      <div className="mb-1.5 flex justify-between text-sm">
        <span>{label}</span>
        <span className="text-muted-foreground tabular-nums">
          {max === null ? `${used} (unlimited)` : `${used} of ${max}`}
        </span>
      </div>
      {max !== null && (
        <div
          className="bg-muted h-2 overflow-hidden rounded-full"
          role="meter"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={max}
          aria-valuenow={used}
        >
          <div
            className={cn('h-full rounded-full', ratio >= 1 ? 'bg-destructive' : 'bg-primary')}
            style={{ width: `${ratio * 100}%` }}
          />
        </div>
      )}
    </div>
  );
}
