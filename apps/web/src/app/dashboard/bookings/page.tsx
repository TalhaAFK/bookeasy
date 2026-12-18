'use client';

import {
  BOOKING_STATUSES,
  IN_PERSON_PAID_VIA,
  allowedTransitions,
  canReschedule,
  formatMoney,
  type BookingDto,
  type BookingListQuery,
  type BookingStatus,
  type BusinessDto,
  type PaymentStatus,
  type RecordPaymentInput,
} from '@bookeasy/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Banknote, CalendarClock, Mail, Phone, Plus, RotateCcw, Undo2 } from 'lucide-react';
import { DateTime } from 'luxon';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { NativeSelect } from '@/components/field';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { useBusiness } from '@/lib/auth';
import {
  ACTION_LABEL,
  PAID_VIA_LABEL,
  PAYMENT_STYLE,
  SOURCE_LABEL,
  STATUS_LABEL,
  STATUS_STYLE,
  paymentLabel,
} from '@/lib/bookings';
import { showServerError } from '@/lib/forms';
import { keys, useBookings, useBusinessDetails, useServices, useStaff } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { PageHeader } from '../dashboard-shell';
import { NewBookingDialog, RescheduleDialog } from './booking-dialogs';

const VIEWS = [
  { id: 'today', label: 'Today' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'past', label: 'Past' },
] as const;
type View = (typeof VIEWS)[number]['id'];

/** Changes that need a second look before they happen. */
const NEEDS_CONFIRMATION: BookingStatus[] = ['CANCELLED', 'NO_SHOW'];

export default function BookingsPage() {
  const business = useBusiness();
  const { data: details } = useBusinessDetails(business.id);
  const { data: services } = useServices(business.id);
  const { data: staff } = useStaff(business.id);
  const [view, setView] = useState<View>('today');
  const [status, setStatus] = useState<BookingStatus | ''>('');
  const [staffId, setStaffId] = useState('');
  const [payment, setPayment] = useState<PaymentStatus | ''>('');
  const [creating, setCreating] = useState(false);
  const [moving, setMoving] = useState<BookingDto | null>(null);

  if (!details || !services || !staff) return <BookingsSkeleton />;

  const context = {
    businessId: business.id,
    business: details,
    isOwner: business.isOwner,
    services,
    staff,
  };

  return (
    <>
      <PageHeader
        title="Bookings"
        description={`Times are in ${details.timezone.replace('_', ' ')} time.`}
        action={
          <Button onClick={() => setCreating(true)}>
            <Plus aria-hidden /> New booking
          </Button>
        }
      />

      {/* One row of controls that scope the list below. */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="bg-muted flex rounded-lg p-1" role="group" aria-label="Show">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              aria-pressed={view === v.id}
              onClick={() => setView(v.id)}
              className={cn(
                'rounded-md px-3 py-1.5 text-sm',
                view === v.id ? 'bg-background font-medium shadow-xs' : 'text-muted-foreground',
              )}
            >
              {v.label}
            </button>
          ))}
        </div>
        <NativeSelect
          aria-label="Status"
          className="w-auto"
          value={status}
          onChange={(e) => setStatus(e.target.value as BookingStatus | '')}
        >
          <option value="">All statuses</option>
          {BOOKING_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label="Payment"
          className="w-auto"
          value={payment}
          onChange={(e) => setPayment(e.target.value as PaymentStatus | '')}
        >
          <option value="">All payments</option>
          <option value="UNPAID">Unpaid</option>
          <option value="PAID">Paid</option>
          <option value="REFUNDED">Refunded</option>
        </NativeSelect>
        {business.isOwner && staff.length > 1 && (
          <NativeSelect
            aria-label="Staff"
            className="w-auto"
            value={staffId}
            onChange={(e) => setStaffId(e.target.value)}
          >
            <option value="">All staff</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.displayName}
              </option>
            ))}
          </NativeSelect>
        )}
      </div>

      <BookingList
        business={details}
        view={view}
        status={status}
        staffId={staffId}
        payment={payment}
        showStaff={business.isOwner}
        isOwner={business.isOwner}
        onReschedule={setMoving}
      />

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          {creating && <NewBookingDialog {...context} onDone={() => setCreating(false)} />}
        </DialogContent>
      </Dialog>
      <Dialog open={moving !== null} onOpenChange={(open) => !open && setMoving(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          {moving && (
            <RescheduleDialog {...context} booking={moving} onDone={() => setMoving(null)} />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function BookingList({
  business,
  view,
  status,
  staffId,
  payment,
  showStaff,
  isOwner,
  onReschedule,
}: {
  business: BusinessDto;
  view: View;
  status: BookingStatus | '';
  staffId: string;
  payment: PaymentStatus | '';
  showStaff: boolean;
  isOwner: boolean;
  onReschedule: (booking: BookingDto) => void;
}) {
  const zone = business.timezone;
  // Day boundaries in the business's zone, as stable strings so the query key doesn't change
  // on every render.
  const today = DateTime.now().setZone(zone).toISODate()!;
  const query = useMemo((): BookingListQuery => {
    const start = DateTime.fromISO(today, { zone });
    const tomorrow = start.plus({ days: 1 });
    const filters = {
      ...(status ? { status } : {}),
      ...(staffId ? { staffId } : {}),
      ...(payment ? { paymentStatus: payment } : {}),
    };
    if (view === 'today') return { ...filters, from: start.toISO()!, to: tomorrow.toISO()! };
    if (view === 'upcoming') return { ...filters, from: tomorrow.toISO()! };
    return { ...filters, to: start.toISO()!, order: 'desc', limit: 100 };
  }, [today, zone, view, status, staffId, payment]);
  const { data: bookings, isPending, isError, isPlaceholderData } = useBookings(business.id, query);

  if (isPending) return <BookingsSkeleton />;
  if (isError) {
    return <p className="text-destructive text-sm">Couldn&apos;t load bookings. Try again.</p>;
  }
  if (bookings.length === 0) {
    return (
      <Card>
        <CardContent className="text-muted-foreground py-10 text-center text-sm">
          {view === 'today'
            ? 'No bookings today.'
            : view === 'upcoming'
              ? 'No upcoming bookings yet. Share your booking page to get some.'
              : 'No past bookings.'}
        </CardContent>
      </Card>
    );
  }

  const byDay = Map.groupBy(bookings, (b) => DateTime.fromISO(b.start, { zone }).toISODate()!);
  return (
    <div
      className={cn('grid gap-6 transition-opacity', isPlaceholderData && 'opacity-60')}
      aria-busy={isPlaceholderData}
    >
      {[...byDay].map(([day, items]) => (
        <section key={day} aria-label={DateTime.fromISO(day).toFormat('cccc d LLLL')}>
          <h2 className="text-muted-foreground mb-2 text-sm font-medium">
            {day === today ? 'Today' : DateTime.fromISO(day).toFormat('cccc d LLLL')} ·{' '}
            {items.length} {items.length === 1 ? 'booking' : 'bookings'}
          </h2>
          <ul className="grid gap-2">
            {items.map((b) => (
              <li key={b.id}>
                <BookingCard
                  booking={b}
                  business={business}
                  showStaff={showStaff}
                  isOwner={isOwner}
                  onReschedule={() => onReschedule(b)}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function BookingCard({
  booking,
  business,
  showStaff,
  isOwner,
  onReschedule,
}: {
  booking: BookingDto;
  business: BusinessDto;
  showStaff: boolean;
  isOwner: boolean;
  onReschedule: () => void;
}) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState<BookingStatus | null>(null);
  const [recording, setRecording] = useState(false);
  const [saving, setSaving] = useState(false);
  const zone = business.timezone;
  const start = DateTime.fromISO(booking.start, { zone });
  const end = DateTime.fromISO(booking.end, { zone });
  const actions = allowedTransitions(booking);
  const muted = booking.status === 'CANCELLED';
  const { payment } = booking;
  const paidOnline = payment.status === 'PAID' && payment.paidVia === 'CARD_ONLINE';
  const canRecordPayment =
    !muted && booking.status !== 'AWAITING_PAYMENT' && payment.paidVia !== 'CARD_ONLINE';
  // A cancelled card payment whose automatic refund didn't go through.
  const needsRefund = muted && paidOnline && isOwner;

  const refresh = () => queryClient.invalidateQueries({ queryKey: keys.bookingData(business.id) });

  const recordPayment = async (body: RecordPaymentInput) => {
    setSaving(true);
    try {
      await api<BookingDto>(`/businesses/${business.id}/bookings/${booking.id}/payment`, {
        method: 'PATCH',
        body,
      });
      await refresh();
      toast.success(
        body.status === 'PAID'
          ? `${booking.customer.name}: paid (${PAID_VIA_LABEL[body.paidVia].toLowerCase()})`
          : `${booking.customer.name}: marked unpaid`,
      );
      setRecording(false);
    } catch (error) {
      showServerError(error);
    } finally {
      setSaving(false);
    }
  };

  const refund = async () => {
    setSaving(true);
    try {
      await api<BookingDto>(`/businesses/${business.id}/bookings/${booking.id}/refund`, {
        method: 'POST',
      });
      await refresh();
      toast.success(`${booking.customer.name}: refunded`);
    } catch (error) {
      showServerError(error);
    } finally {
      setSaving(false);
    }
  };

  const setStatus = async (next: BookingStatus) => {
    setSaving(true);
    try {
      await api<BookingDto>(`/businesses/${business.id}/bookings/${booking.id}/status`, {
        method: 'PATCH',
        body: { status: next },
      });
      await refresh();
      toast.success(`${booking.customer.name}: ${STATUS_LABEL[next].toLowerCase()}`);
      setConfirming(null);
    } catch (error) {
      showServerError(error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card size="sm" className={cn(muted && 'opacity-70')}>
      <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="w-28 shrink-0 text-sm">
          <p className={cn('font-semibold', muted && 'line-through')}>{start.toFormat('h:mm a')}</p>
          <p className="text-muted-foreground text-xs">to {end.toFormat('h:mm a')}</p>
        </div>
        <div className="grid min-w-0 flex-1 gap-1 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium">{booking.customer.name}</p>
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-xs font-medium',
                STATUS_STYLE[booking.status],
              )}
            >
              {STATUS_LABEL[booking.status]}
            </span>
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-xs font-medium',
                PAYMENT_STYLE[payment.status],
              )}
            >
              {paymentLabel(payment)}
            </span>
          </div>
          <p className="text-muted-foreground">
            {booking.service.name}
            {showStaff && <> · {booking.staff.displayName}</>} ·{' '}
            {formatMoney(booking.priceMinor, business.currency)}
          </p>
          <p className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs">
            {booking.customer.phone && (
              <a
                href={`tel:${booking.customer.phone}`}
                className="flex items-center gap-1 hover:underline"
              >
                <Phone className="size-3" aria-hidden /> {booking.customer.phone}
              </a>
            )}
            {booking.customer.email && (
              <a
                href={`mailto:${booking.customer.email}`}
                className="flex items-center gap-1 hover:underline"
              >
                <Mail className="size-3" aria-hidden /> {booking.customer.email}
              </a>
            )}
            <span>{SOURCE_LABEL[booking.source]}</span>
          </p>
          {booking.notes && (
            <p className="bg-muted mt-1 rounded px-2 py-1 text-xs">{booking.notes}</p>
          )}
        </div>
        {(actions.length > 0 || canReschedule(booking) || canRecordPayment || needsRefund) && (
          <div className="flex flex-wrap gap-2 sm:max-w-64 sm:justify-end">
            {canRecordPayment && payment.status === 'UNPAID' && (
              <Button
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() => setRecording(true)}
                aria-label={`Mark as paid: ${booking.customer.name}`}
              >
                <Banknote aria-hidden /> Mark paid
              </Button>
            )}
            {canRecordPayment && payment.status === 'PAID' && (
              <Button
                size="sm"
                variant="ghost"
                disabled={saving}
                onClick={() => void recordPayment({ status: 'UNPAID' })}
                aria-label={`Mark as unpaid: ${booking.customer.name}`}
              >
                <Undo2 aria-hidden /> Unpaid
              </Button>
            )}
            {needsRefund && (
              <Button
                size="sm"
                disabled={saving}
                onClick={() => void refund()}
                aria-label={`Refund: ${booking.customer.name}`}
              >
                <RotateCcw aria-hidden /> Refund
              </Button>
            )}
            {actions
              .filter(
                (a): a is keyof typeof ACTION_LABEL => a !== 'PENDING' && a !== 'AWAITING_PAYMENT',
              )
              .map((next) => (
                <Button
                  key={next}
                  size="sm"
                  variant={next === 'CONFIRMED' || next === 'COMPLETED' ? 'default' : 'outline'}
                  disabled={saving}
                  aria-label={`${ACTION_LABEL[next]}: ${booking.customer.name}`}
                  onClick={() =>
                    NEEDS_CONFIRMATION.includes(next) ? setConfirming(next) : void setStatus(next)
                  }
                >
                  {ACTION_LABEL[next]}
                </Button>
              ))}
            {canReschedule(booking) && (
              <Button
                size="sm"
                variant="outline"
                onClick={onReschedule}
                aria-label={`Reschedule: ${booking.customer.name}`}
              >
                <CalendarClock aria-hidden /> Reschedule
              </Button>
            )}
          </div>
        )}
      </CardContent>

      <Dialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {confirming === 'CANCELLED' ? 'Cancel this booking?' : 'Mark as no-show?'}
            </DialogTitle>
            <DialogDescription>
              {booking.customer.name} · {booking.service.name},{' '}
              {start.toFormat("ccc d LLL 'at' h:mm a")}.{' '}
              {confirming === 'CANCELLED'
                ? `The time becomes free for other customers. This can’t be undone.${
                    paidOnline
                      ? ` The ${formatMoney(booking.priceMinor, business.currency)} card payment is refunded to the customer.`
                      : ''
                  }`
                : 'It counts towards your no-show rate. You can change it later.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(null)}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              disabled={saving}
              onClick={() => confirming && void setStatus(confirming)}
            >
              {confirming === 'CANCELLED' ? 'Cancel booking' : 'Mark no-show'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={recording} onOpenChange={setRecording}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>How did they pay?</DialogTitle>
            <DialogDescription>
              {booking.customer.name} · {booking.service.name},{' '}
              {formatMoney(booking.priceMinor, business.currency)}.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            {[...IN_PERSON_PAID_VIA]
              .sort((a, b) => Number(b === payment.plannedVia) - Number(a === payment.plannedVia))
              .map((via) => (
                <Button
                  key={via}
                  variant={via === payment.plannedVia ? 'default' : 'outline'}
                  disabled={saving}
                  onClick={() => void recordPayment({ status: 'PAID', paidVia: via })}
                >
                  {PAID_VIA_LABEL[via]}
                  {via === payment.plannedVia && ' (their choice)'}
                </Button>
              ))}
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function BookingsSkeleton() {
  return (
    <div className="grid gap-2" aria-busy="true" aria-label="Loading bookings">
      {Array.from({ length: 4 }, (_, i) => (
        <Skeleton key={i} className="h-24 w-full" />
      ))}
    </div>
  );
}
