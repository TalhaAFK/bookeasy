'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  createBookingSchema,
  formatMoney,
  type AvailabilityDto,
  type BookingConfirmationDto,
  type PublicBusinessDto,
} from '@bookeasy/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, Hourglass } from 'lucide-react';
import { DateTime } from 'luxon';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Field } from '@/components/field';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { api, ApiError } from '@/lib/api';
import { showServerError } from '@/lib/forms';
import { cn } from '@/lib/utils';

/** How many days the date strip shows (fewer if the business allows less). */
const DAYS_SHOWN = 14;
const ANY = 'any';

const detailsSchema = createBookingSchema.pick({ customer: true, notes: true });
type DetailsInput = z.input<typeof detailsSchema>;
type Details = z.output<typeof detailsSchema>;

interface Props {
  business: PublicBusinessDto;
  /** Today's date in the business's time zone, "YYYY-MM-DD" (computed on the server). */
  today: string;
}

/** Service → staff → day → time → details. All times are shown in the business's zone. */
export function BookingWidget({ business, today }: Props) {
  const zone = business.timezone;
  const [serviceId, setServiceId] = useState<string | null>(
    business.services.length === 1 ? business.services[0]!.id : null,
  );
  const [staffId, setStaffId] = useState<string>(ANY);
  const [date, setDate] = useState(today);
  const [start, setStart] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<BookingConfirmationDto | null>(null);
  const queryClient = useQueryClient();

  const service = business.services.find((s) => s.id === serviceId) ?? null;
  const staffForService = business.staff.filter(
    (s) => serviceId && s.serviceIds.includes(serviceId),
  );
  const days = useMemo(() => {
    const first = DateTime.fromISO(today, { zone });
    const count = Math.min(DAYS_SHOWN, business.maxAdvanceDays + 1);
    return Array.from({ length: count }, (_, i) => first.plus({ days: i }));
  }, [today, zone, business.maxAdvanceDays]);

  const availability = useQuery({
    queryKey: ['public', business.slug, 'availability', serviceId, staffId, date],
    queryFn: () => {
      const query = new URLSearchParams({ serviceId: serviceId!, date });
      if (staffId !== ANY) query.set('staffId', staffId);
      return api<AvailabilityDto>(`/public/b/${business.slug}/availability?${query}`);
    },
    enabled: serviceId !== null,
    staleTime: 15_000,
  });

  const form = useForm<DetailsInput, unknown, Details>({
    resolver: zodResolver(detailsSchema),
    defaultValues: { customer: { name: '', email: '', phone: '' }, notes: '' },
  });
  const { errors, isSubmitting } = form.formState;

  const chooseService = (id: string) => {
    setServiceId(id);
    if (staffId !== ANY && !business.staff.find((s) => s.id === staffId)?.serviceIds.includes(id)) {
      setStaffId(ANY);
    }
    setStart(null);
  };

  const onSubmit = form.handleSubmit(async (details) => {
    if (!serviceId || !start) return;
    try {
      const booking = await api<BookingConfirmationDto>(`/public/b/${business.slug}/bookings`, {
        method: 'POST',
        body: { serviceId, ...(staffId !== ANY ? { staffId } : {}), start, ...details },
      });
      setConfirmation(booking);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        // Someone else got there first: show fresh times and let the customer pick again.
        toast.error(error.message);
        setStart(null);
        await queryClient.invalidateQueries({ queryKey: ['public', business.slug] });
        return;
      }
      showServerError(error, form.setError);
    }
  });

  const startOver = () => {
    setConfirmation(null);
    setStart(null);
    form.reset();
    void queryClient.invalidateQueries({ queryKey: ['public', business.slug] });
  };

  if (confirmation) {
    return <Confirmation booking={confirmation} onBookAnother={startOver} />;
  }

  const slots = availability.data?.slots ?? [];

  return (
    <div className="grid gap-4">
      <Step title="Choose a service">
        <div className="grid gap-2 sm:grid-cols-2">
          {business.services.map((s) => (
            <OptionButton
              key={s.id}
              selected={s.id === serviceId}
              onClick={() => chooseService(s.id)}
              aria-label={s.name}
            >
              <span className="font-medium">{s.name}</span>
              <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
                <Clock className="size-3.5" aria-hidden /> {s.durationMinutes} min ·{' '}
                {formatMoney(s.priceMinor, business.currency)}
              </span>
            </OptionButton>
          ))}
        </div>
      </Step>

      {service && staffForService.length > 1 && (
        <Step title="Who would you like?">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Staff">
            {[{ id: ANY, displayName: 'Any available' }, ...staffForService].map((s) => (
              <Button
                key={s.id}
                type="button"
                variant={staffId === s.id ? 'default' : 'outline'}
                aria-pressed={staffId === s.id}
                onClick={() => {
                  setStaffId(s.id);
                  setStart(null);
                }}
              >
                {s.displayName}
              </Button>
            ))}
          </div>
        </Step>
      )}

      {service && (
        <Step title="Pick a time" description={`Times are in ${zone.replace('_', ' ')} time.`}>
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2" role="group" aria-label="Day">
            {days.map((d) => {
              const iso = d.toISODate()!;
              return (
                <button
                  key={iso}
                  type="button"
                  aria-pressed={iso === date}
                  aria-label={d.toFormat('ccc d LLL')}
                  onClick={() => {
                    setDate(iso);
                    setStart(null);
                  }}
                  className={cn(
                    'flex w-14 shrink-0 flex-col items-center rounded-lg border py-2 text-sm transition-colors',
                    iso === date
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

          {availability.isPending ? (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4" aria-busy="true">
              {Array.from({ length: 8 }, (_, i) => (
                <Skeleton key={i} className="h-9" />
              ))}
            </div>
          ) : availability.isError ? (
            <p className="text-destructive text-sm">
              Couldn&apos;t load times. Check your connection and try again.
            </p>
          ) : slots.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              No free times on this day. Please try another day.
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4" role="group" aria-label="Time">
              {slots.map((slot) => (
                <Button
                  key={slot.start}
                  type="button"
                  variant={slot.start === start ? 'default' : 'outline'}
                  aria-pressed={slot.start === start}
                  onClick={() => setStart(slot.start)}
                >
                  {DateTime.fromISO(slot.start, { zone }).toFormat('h:mm a')}
                </Button>
              ))}
            </div>
          )}
        </Step>
      )}

      {service && start && (
        <Step
          title="Your details"
          description={`${service.name} · ${DateTime.fromISO(start, { zone }).toFormat("cccc d LLLL 'at' h:mm a")}`}
        >
          <form onSubmit={onSubmit} className="grid gap-4" noValidate>
            <Field label="Your name" error={errors.customer?.name?.message}>
              {(p) => <Input {...p} autoComplete="name" {...form.register('customer.name')} />}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Email" error={errors.customer?.email?.message}>
                {(p) => (
                  <Input
                    {...p}
                    type="email"
                    autoComplete="email"
                    {...form.register('customer.email')}
                  />
                )}
              </Field>
              <Field label="Phone (optional)" error={errors.customer?.phone?.message}>
                {(p) => (
                  <Input
                    {...p}
                    type="tel"
                    autoComplete="tel"
                    {...form.register('customer.phone')}
                  />
                )}
              </Field>
            </div>
            <Field label="Notes for the business (optional)" error={errors.notes?.message}>
              {(p) => <Textarea {...p} rows={2} {...form.register('notes')} />}
            </Field>
            <Button type="submit" size="lg" disabled={isSubmitting}>
              {isSubmitting ? 'Booking…' : 'Confirm booking'}
            </Button>
          </form>
        </Step>
      )}
    </div>
  );
}

function Step({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{title}</h2>
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="grid gap-4">{children}</CardContent>
    </Card>
  );
}

function OptionButton({
  selected,
  className,
  children,
  ...props
}: React.ComponentProps<'button'> & { selected: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={cn(
        'flex flex-col items-start gap-1 rounded-lg border p-3 text-left text-sm transition-colors',
        selected
          ? 'border-primary bg-primary/5 ring-primary ring-1'
          : 'bg-background hover:bg-muted',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

function Confirmation({
  booking,
  onBookAnother,
}: {
  booking: BookingConfirmationDto;
  onBookAnother: () => void;
}) {
  const confirmed = booking.status === 'CONFIRMED';
  const when = DateTime.fromISO(booking.start, { zone: booking.timezone });
  return (
    <Card>
      <CardHeader className="items-center text-center">
        {confirmed ? (
          <CheckCircle2 className="mx-auto size-10 text-emerald-600" aria-hidden />
        ) : (
          <Hourglass className="mx-auto size-10 text-amber-600" aria-hidden />
        )}
        <CardTitle>
          <h2 className="text-xl">{confirmed ? "You're booked!" : 'Booking requested'}</h2>
        </CardTitle>
        <CardDescription>
          {confirmed
            ? 'See you then. Please save these details.'
            : 'The business will confirm your appointment. Please save these details.'}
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
          <dd>{when.toFormat("cccc d LLLL yyyy 'at' h:mm a")}</dd>
          <dt className="text-muted-foreground">Price</dt>
          <dd>{formatMoney(booking.service.priceMinor, booking.service.currency)}</dd>
          <dt className="text-muted-foreground">Name</dt>
          <dd>{booking.customer.name}</dd>
        </dl>
        <Button variant="outline" onClick={onBookAnother}>
          Book another appointment
        </Button>
      </CardContent>
    </Card>
  );
}
