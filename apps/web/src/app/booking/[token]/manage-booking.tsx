'use client';

import { formatMoney, type ManagedBookingDto } from '@bookeasy/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarX2, CheckCircle2, Hourglass } from 'lucide-react';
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
  const Icon = cancelled ? CalendarX2 : booking.status === 'PENDING' ? Hourglass : CheckCircle2;

  return (
    <Card>
      <CardHeader className="items-center text-center">
        <Icon
          className={
            cancelled
              ? 'text-muted-foreground mx-auto size-10'
              : booking.status === 'PENDING'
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
          <dd>{formatMoney(booking.service.priceMinor, booking.service.currency)}</dd>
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

        {booking.canCancel &&
          (confirming ? (
            <div className="grid gap-3 rounded-lg border p-4">
              <p className="text-sm">
                Cancel this appointment? The time will be offered to other customers.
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
            This booking is cancelled. We&apos;ve emailed you a confirmation.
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
