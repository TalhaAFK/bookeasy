'use client';

import { formatMoney, type ManagedBookingDto, type PaymentRedirectDto } from '@bookeasy/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarX2, CheckCircle2, CreditCard, Hourglass } from 'lucide-react';
import { DateTime } from 'luxon';
import Link from 'next/link';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { api, ApiError } from '@/lib/api';
import { showServerError } from '@/lib/forms';

const STATUS: Record<ManagedBookingDto['status'], string> = {
  AWAITING_PAYMENT: 'Waiting for your card payment',
  CONFIRMED: 'Confirmed',
  PENDING: 'Waiting for the business to confirm',
  CANCELLED: 'Cancelled',
  COMPLETED: 'Completed',
  NO_SHOW: 'Missed',
};

export function ManageBooking({ token }: { token: string }) {
  const queryClient = useQueryClient();
  const key = ['managed-booking', token];
  const [confirming, setConfirming] = useState(false);
  const { data: booking, error } = useQuery({
    queryKey: key,
    queryFn: () => api<ManagedBookingDto>(`/public/bookings/${token}`),
    retry: false,
    // While a card payment is open, notice when it lands (or the hold runs out).
    refetchInterval: (query) => (query.state.data?.status === 'AWAITING_PAYMENT' ? 5000 : false),
  });
  const pay = useMutation({
    mutationFn: () => api<PaymentRedirectDto>(`/public/bookings/${token}/pay`, { method: 'POST' }),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (err) => {
      showServerError(err);
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });
  const cancel = useMutation({
    mutationFn: () =>
      api<ManagedBookingDto>(`/public/bookings/${token}/cancel`, { method: 'POST' }),
    onSuccess: (updated) => queryClient.setQueryData(key, updated),
    onError: (err) => showServerError(err),
  });

  if (error) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <Card>
        <CardHeader className="text-center">
          <CardTitle>
            <h1 className="text-xl">{notFound ? 'Booking not found' : 'Something went wrong'}</h1>
          </CardTitle>
          <CardDescription>
            {notFound
              ? 'This link is not valid. Please use the link from your latest booking email.'
              : 'Please try again in a moment.'}
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }
  if (!booking) return <Skeleton className="h-96 w-full" aria-label="Loading" />;

  const when = DateTime.fromISO(booking.start, { zone: booking.timezone });
  const cancelled = booking.status === 'CANCELLED';
  const awaiting = booking.status === 'AWAITING_PAYMENT';
  const Icon = cancelled
    ? CalendarX2
    : awaiting
      ? CreditCard
      : booking.status === 'PENDING'
        ? Hourglass
        : CheckCircle2;
  const price = formatMoney(booking.service.priceMinor, booking.service.currency);
  const payment = paymentText(booking, price);

  return (
    <Card>
      <CardHeader className="items-center text-center">
        <Icon
          className={
            cancelled
              ? 'text-muted-foreground mx-auto size-10'
              : booking.status === 'PENDING' || awaiting
                ? 'mx-auto size-10 text-amber-600'
                : 'mx-auto size-10 text-emerald-600'
          }
          aria-hidden
        />
        <CardTitle>
          <h1 className="text-xl">Your booking at {booking.business.name}</h1>
        </CardTitle>
        <CardDescription>
          <Badge variant={cancelled ? 'outline' : 'secondary'}>{STATUS[booking.status]}</Badge>
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <dl className="bg-muted/50 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-lg p-4 text-sm">
          <dt className="text-muted-foreground">Service</dt>
          <dd>
            {booking.service.name} ({booking.service.durationMinutes} min)
          </dd>
          <dt className="text-muted-foreground">With</dt>
          <dd>{booking.staff.displayName}</dd>
          <dt className="text-muted-foreground">When</dt>
          <dd className={cancelled ? 'line-through' : undefined}>
            {when.toFormat("cccc d LLLL yyyy 'at' h:mm a")}
          </dd>
          <dt className="text-muted-foreground">Price</dt>
          <dd>{price}</dd>
          <dt className="text-muted-foreground">Payment</dt>
          <dd>{payment}</dd>
          {booking.business.address && (
            <>
              <dt className="text-muted-foreground">Where</dt>
              <dd>{booking.business.address}</dd>
            </>
          )}
          {booking.business.phone && (
            <>
              <dt className="text-muted-foreground">Phone</dt>
              <dd>{booking.business.phone}</dd>
            </>
          )}
          <dt className="text-muted-foreground">Name</dt>
          <dd>{booking.customer.name}</dd>
        </dl>

        {booking.canPay && (
          <div className="grid gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40">
            <p className="text-sm">
              Your time is held until{' '}
              <strong>
                {booking.holdExpiresAt
                  ? DateTime.fromISO(booking.holdExpiresAt).toLocaleString(DateTime.TIME_SIMPLE)
                  : 'soon'}
              </strong>
              . Pay {price} by card to confirm it.
            </p>
            <Button disabled={pay.isPending} onClick={() => pay.mutate()}>
              <CreditCard aria-hidden /> {pay.isPending ? 'Opening payment…' : `Pay ${price}`}
            </Button>
          </div>
        )}

        {booking.canCancel &&
          (confirming ? (
            <div className="grid gap-3 rounded-lg border p-4">
              <p className="text-sm">
                Cancel this appointment? The time will be offered to other customers.
                {booking.payment.status === 'PAID' && booking.payment.paidVia === 'CARD_ONLINE'
                  ? ` Your ${price} card payment will be refunded.`
                  : ''}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="destructive"
                  disabled={cancel.isPending}
                  onClick={() => cancel.mutate()}
                >
                  {cancel.isPending ? 'Cancelling…' : 'Yes, cancel it'}
                </Button>
                <Button variant="outline" onClick={() => setConfirming(false)}>
                  Keep my booking
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="outline" onClick={() => setConfirming(true)}>
              Cancel booking
            </Button>
          ))}

        {cancelled && (
          <p className="text-muted-foreground text-center text-sm">
            {booking.payment.method === 'ONLINE' && booking.payment.status === 'UNPAID'
              ? 'This booking was cancelled because it wasn’t paid. Nothing was charged.'
              : 'This booking is cancelled. We’ve emailed you a confirmation.'}
          </p>
        )}
        {!booking.canCancel && !cancelled && booking.business.phone && (
          <p className="text-muted-foreground text-center text-sm">
            Need to change something? Call {booking.business.phone}.
          </p>
        )}
        <Link
          href={`/b/${booking.business.slug}`}
          className={buttonVariants({ variant: cancelled ? 'default' : 'ghost' })}
        >
          Book {cancelled ? 'another time' : 'another appointment'}
        </Link>
      </CardContent>
    </Card>
  );
}

function paymentText(booking: ManagedBookingDto, price: string): string {
  const { payment } = booking;
  if (payment.status === 'REFUNDED') return `Refunded ${price} to your card`;
  if (payment.status === 'PAID') {
    return payment.paidVia === 'CARD_ONLINE' ? `Paid ${price} online by card` : `Paid`;
  }
  if (payment.method === 'ONLINE')
    return booking.status === 'CANCELLED' ? 'Not paid' : 'Not paid yet';
  if (payment.plannedVia === 'CASH') return 'Cash at the business';
  if (payment.plannedVia === 'CARD') return 'Card at the business';
  if (payment.plannedVia === 'BANK_TRANSFER') return 'Bank transfer to the business';
  return 'Pay at the business';
}
