'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  createBookingSchema,
  formatMoney,
  type AvailabilityDto,
  type BookingConfirmationDto,
  type InPersonPaidVia,
  type PublicBusinessDto,
} from '@bookeasy/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Banknote,
  CheckCircle2,
  Clock,
  CreditCard,
  Hourglass,
  Landmark,
  Store,
} from 'lucide-react';
import { DateTime } from 'luxon';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Field } from '@/components/field';
import { DayStrip, TimeGrid, daysFrom } from '@/components/slot-picker';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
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
  // How the customer will pay. Always asked; card online only if the business takes it.
  const [payment, setPayment] = useState<PaymentChoiceValue | null>(
    business.onlinePayments === 'REQUIRED' ? 'ONLINE' : null,
  );
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const payByCard = payment === 'ONLINE';
  const queryClient = useQueryClient();

  const service = business.services.find((s) => s.id === serviceId) ?? null;
  const staffForService = business.staff.filter(
    (s) => serviceId && s.serviceIds.includes(serviceId),
  );
  const days = useMemo(
    () => daysFrom(today, zone, Math.min(DAYS_SHOWN, business.maxAdvanceDays + 1)),
    [today, zone, business.maxAdvanceDays],
  );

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
    if (!payment) {
      setPaymentError('Choose how you’ll pay');
      document.getElementById('payment-choice')?.focus();
      return;
    }
    try {
      const booking = await api<BookingConfirmationDto>(`/public/b/${business.slug}/bookings`, {
        method: 'POST',
        body: {
          serviceId,
          ...(staffId !== ANY ? { staffId } : {}),
          start,
          ...details,
          ...(payment === 'ONLINE'
            ? { paymentMethod: 'ONLINE' }
            : { paymentMethod: 'AT_VISIT', plannedPaidVia: payment }),
        },
      });
      // Card payment: the slot is held while the customer pays on the payment page.
      if (booking.checkoutUrl) {
        window.location.assign(booking.checkoutUrl);
        return;
      }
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
          <DayStrip
            days={days}
            value={date}
            onChange={(iso) => {
              setDate(iso);
              setStart(null);
            }}
          />
          <TimeGrid
            slots={slots}
            zone={zone}
            value={start}
            onChange={setStart}
            isPending={availability.isPending}
            isError={availability.isError}
          />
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
            <PaymentChoice
              mode={business.onlinePayments}
              value={payment}
              onChange={(value) => {
                setPayment(value);
                setPaymentError(null);
              }}
              error={paymentError}
              price={formatMoney(service.priceMinor, business.currency)}
            />
            <Button type="submit" size="lg" disabled={isSubmitting}>
              {isSubmitting
                ? payByCard
                  ? 'Opening payment…'
                  : 'Booking…'
                : payByCard
                  ? `Continue to payment · ${formatMoney(service.priceMinor, business.currency)}`
                  : 'Confirm booking'}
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

type PaymentChoiceValue = 'ONLINE' | InPersonPaidVia;

const AT_BUSINESS: {
  value: InPersonPaidVia;
  icon: typeof Banknote;
  title: string;
  text: string;
}[] = [
  {
    value: 'CASH',
    icon: Banknote,
    title: 'Cash',
    text: 'Pay at the business after your appointment.',
  },
  {
    value: 'CARD',
    icon: Store,
    title: 'Card at the business',
    text: 'Pay on their card machine after your appointment.',
  },
  {
    value: 'BANK_TRANSFER',
    icon: Landmark,
    title: 'Bank transfer',
    text: 'Transfer to the business after your appointment.',
  },
];

/** How the customer will pay: card now (if the business takes it) or at the business. */
function PaymentChoice({
  mode,
  value,
  onChange,
  error,
  price,
}: {
  mode: 'OFF' | 'OPTIONAL' | 'REQUIRED';
  value: PaymentChoiceValue | null;
  onChange: (value: PaymentChoiceValue) => void;
  error: string | null;
  price: string;
}) {
  if (mode === 'REQUIRED') {
    return (
      <div className="grid gap-2">
        <p className="text-sm font-medium">Payment</p>
        <p className="bg-muted/50 flex items-start gap-2 rounded-lg p-3 text-sm">
          <CreditCard className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            This business takes payment when you book. You&apos;ll pay {price} by card on the next
            page; if you cancel in time, it&apos;s refunded.
          </span>
        </p>
      </div>
    );
  }
  const options = [
    ...(mode === 'OPTIONAL'
      ? [
          {
            value: 'ONLINE' as const,
            icon: CreditCard,
            title: `Pay now by card · ${price}`,
            text: 'Secure online payment. Refunded if you cancel in time.',
          },
        ]
      : []),
    ...AT_BUSINESS,
  ];
  return (
    <fieldset
      id="payment-choice"
      tabIndex={-1}
      className="grid gap-2 outline-none"
      aria-describedby={error ? 'payment-error' : undefined}
      aria-invalid={error ? true : undefined}
    >
      <legend className="mb-2 text-sm font-medium">How will you pay?</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              'hover:bg-muted/50 flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm',
              value === o.value && 'border-primary ring-primary/30 ring-2',
              error && 'border-destructive',
            )}
          >
            <input
              type="radio"
              name="payment"
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              className="accent-primary mt-1"
            />
            <span className="grid gap-0.5">
              <span className="flex items-center gap-1.5 font-medium">
                <o.icon className="size-4" aria-hidden /> {o.title}
              </span>
              <span className="text-muted-foreground">{o.text}</span>
            </span>
          </label>
        ))}
      </div>
      {error && (
        <p id="payment-error" role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </fieldset>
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
          <dt className="text-muted-foreground">Payment</dt>
          <dd>{plannedText(booking.payment.plannedVia)}</dd>
          <dt className="text-muted-foreground">Name</dt>
          <dd>{booking.customer.name}</dd>
        </dl>
        <p className="text-muted-foreground text-center text-sm">
          We&apos;ve emailed the details to <strong>{booking.customer.email}</strong>, with a link
          to cancel if your plans change.
        </p>
        <Link href={`/booking/${booking.manageToken}`} className={buttonVariants()}>
          View or cancel this booking
        </Link>
        <Button variant="outline" onClick={onBookAnother}>
          Book another appointment
        </Button>
      </CardContent>
    </Card>
  );
}

function plannedText(via: InPersonPaidVia | null): string {
  if (via === 'CASH') return 'Cash at the business';
  if (via === 'CARD') return 'Card at the business';
  if (via === 'BANK_TRANSFER') return 'Bank transfer to the business';
  return 'Pay at the business';
}
