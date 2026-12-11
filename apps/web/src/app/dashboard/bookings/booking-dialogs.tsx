'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  formatMoney,
  manualBookingSchema,
  type AvailabilityDto,
  type BookingDto,
  type BusinessDto,
  type ServiceDto,
  type StaffDto,
} from '@bookeasy/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Field, NativeSelect } from '@/components/field';
import { DayStrip, TimeGrid, daysFrom } from '@/components/slot-picker';
import { Button } from '@/components/ui/button';
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api, ApiError } from '@/lib/api';
import { showServerError } from '@/lib/forms';
import { keys } from '@/lib/queries';

/** The dashboard can book further ahead than the public page; three weeks covers most needs. */
const DAYS_SHOWN = 21;
const ANY = '';

interface Context {
  businessId: string;
  business: BusinessDto;
  isOwner: boolean;
  services: ServiceDto[];
  staff: StaffDto[];
}

/** Free times for the dashboard: no minimum notice, and can treat one booking as moved. */
function useDashboardSlots(
  businessId: string,
  params: { serviceId: string; staffId: string; date: string; excludeBookingId?: string },
) {
  return useQuery({
    queryKey: ['business', businessId, 'bookings', 'availability', params],
    queryFn: () => {
      const query = new URLSearchParams({ serviceId: params.serviceId, date: params.date });
      if (params.staffId) query.set('staffId', params.staffId);
      if (params.excludeBookingId) query.set('excludeBookingId', params.excludeBookingId);
      return api<AvailabilityDto>(`/businesses/${businessId}/availability?${query}`);
    },
    enabled: params.serviceId !== '',
  });
}

function useToday(zone: string): string {
  return useMemo(() => DateTime.now().setZone(zone).toISODate()!, [zone]);
}

const detailsSchema = manualBookingSchema.pick({ customer: true, notes: true });
type DetailsInput = z.input<typeof detailsSchema>;
type Details = z.output<typeof detailsSchema>;

/** A booking taken by phone or for a walk-in. Staff can only book for themselves. */
export function NewBookingDialog({
  businessId,
  business,
  isOwner,
  services,
  staff,
  onDone,
}: Context & { onDone: () => void }) {
  const zone = business.timezone;
  const today = useToday(zone);
  const queryClient = useQueryClient();
  const me = staff.find((s) => s.isYou);
  // Staff only see the services they do themselves.
  const bookable = services.filter((s) => s.isActive && (isOwner || me?.serviceIds.includes(s.id)));

  const [serviceId, setServiceId] = useState(bookable.length === 1 ? bookable[0]!.id : '');
  const [staffId, setStaffId] = useState(ANY);
  const [date, setDate] = useState(today);
  const [start, setStart] = useState<string | null>(null);
  const slots = useDashboardSlots(businessId, { serviceId, staffId, date });

  const staffForService = staff.filter((s) => s.isActive && s.serviceIds.includes(serviceId));
  const service = bookable.find((s) => s.id === serviceId);

  const form = useForm<DetailsInput, unknown, Details>({
    resolver: zodResolver(detailsSchema),
    defaultValues: { customer: { name: '', phone: '', email: '' }, notes: '' },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (details) => {
    if (!start) return;
    try {
      await api<BookingDto>(`/businesses/${businessId}/bookings`, {
        method: 'POST',
        body: { serviceId, ...(staffId ? { staffId } : {}), start, ...details },
      });
      await queryClient.invalidateQueries({ queryKey: keys.bookingData(businessId) });
      toast.success('Booking added');
      onDone();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        toast.error(error.message);
        setStart(null);
        await slots.refetch();
        return;
      }
      showServerError(error, form.setError);
    }
  });

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>New booking</DialogTitle>
        <DialogDescription>
          For a phone call or a walk-in. It&apos;s confirmed at once.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Service">
          {(p) => (
            <NativeSelect
              {...p}
              value={serviceId}
              onChange={(e) => {
                setServiceId(e.target.value);
                setStaffId(ANY);
                setStart(null);
              }}
            >
              <option value="" disabled>
                Choose a service
              </option>
              {bookable.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {s.durationMinutes} min ·{' '}
                  {formatMoney(s.priceMinor, business.currency)}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        {isOwner && (
          <Field label="Staff">
            {(p) => (
              <NativeSelect
                {...p}
                value={staffId}
                disabled={!service}
                onChange={(e) => {
                  setStaffId(e.target.value);
                  setStart(null);
                }}
              >
                <option value={ANY}>Anyone free</option>
                {staffForService.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.displayName}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
        )}
      </div>

      {service && (
        <div className="grid min-w-0 gap-2">
          <Label>Time</Label>
          <DayStrip
            days={daysFrom(today, zone, DAYS_SHOWN)}
            value={date}
            onChange={(iso) => {
              setDate(iso);
              setStart(null);
            }}
          />
          <TimeGrid
            slots={slots.data?.slots ?? []}
            zone={zone}
            value={start}
            onChange={setStart}
            isPending={slots.isPending}
            isError={slots.isError}
          />
        </div>
      )}

      {start && (
        <>
          <Field label="Customer name" error={errors.customer?.name?.message}>
            {(p) => <Input {...p} autoComplete="off" {...form.register('customer.name')} />}
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Phone" error={errors.customer?.phone?.message}>
              {(p) => (
                <Input {...p} type="tel" autoComplete="off" {...form.register('customer.phone')} />
              )}
            </Field>
            <Field label="Email (optional)" error={errors.customer?.email?.message}>
              {(p) => (
                <Input
                  {...p}
                  type="email"
                  autoComplete="off"
                  {...form.register('customer.email')}
                />
              )}
            </Field>
          </div>
          <Field label="Notes (optional)" error={errors.notes?.message}>
            {(p) => <Textarea {...p} rows={2} {...form.register('notes')} />}
          </Field>
        </>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Close
        </Button>
        <Button type="submit" disabled={!start || isSubmitting}>
          {isSubmitting ? 'Saving…' : 'Add booking'}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Moves a booking to another free time, optionally to another staff member. */
export function RescheduleDialog({
  businessId,
  business,
  isOwner,
  staff,
  booking,
  onDone,
}: Omit<Context, 'services'> & { booking: BookingDto; onDone: () => void }) {
  const zone = business.timezone;
  const today = useToday(zone);
  const queryClient = useQueryClient();
  const current = DateTime.fromISO(booking.start, { zone });

  const [staffId, setStaffId] = useState(booking.staff.id);
  const [date, setDate] = useState(current.toISODate()!);
  const [start, setStart] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const slots = useDashboardSlots(businessId, {
    serviceId: booking.service.id,
    staffId,
    date,
    excludeBookingId: booking.id,
  });
  // Show the strip from today, but always include the booking's current day.
  const first = current.toISODate()! < today ? current.toISODate()! : today;
  const staffForService = staff.filter(
    (s) => (s.isActive && s.serviceIds.includes(booking.service.id)) || s.id === booking.staff.id,
  );

  const save = async () => {
    if (!start) return;
    setSaving(true);
    try {
      await api<BookingDto>(`/businesses/${businessId}/bookings/${booking.id}/reschedule`, {
        method: 'POST',
        body: { start, ...(staffId !== booking.staff.id ? { staffId } : {}) },
      });
      await queryClient.invalidateQueries({ queryKey: keys.bookingData(businessId) });
      toast.success(
        `Moved to ${DateTime.fromISO(start, { zone }).toFormat("ccc d LLL 'at' h:mm a")}`,
      );
      onDone();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setStart(null);
        void slots.refetch();
      }
      showServerError(error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Reschedule</DialogTitle>
        <DialogDescription>
          {booking.customer.name} · {booking.service.name}, now{' '}
          {current.toFormat("ccc d LLL 'at' h:mm a")}
        </DialogDescription>
      </DialogHeader>

      {isOwner && staffForService.length > 1 && (
        <Field label="Staff">
          {(p) => (
            <NativeSelect
              {...p}
              value={staffId}
              onChange={(e) => {
                setStaffId(e.target.value);
                setStart(null);
              }}
            >
              {staffForService.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.displayName}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
      )}

      <div className="grid min-w-0 gap-2">
        <Label>New time</Label>
        <DayStrip
          days={daysFrom(first, zone, DAYS_SHOWN)}
          value={date}
          onChange={(iso) => {
            setDate(iso);
            setStart(null);
          }}
        />
        <TimeGrid
          slots={slots.data?.slots ?? []}
          zone={zone}
          value={start}
          onChange={setStart}
          isPending={slots.isPending}
          isError={slots.isError}
        />
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Close
        </Button>
        <Button type="button" disabled={!start || saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Move booking'}
        </Button>
      </DialogFooter>
    </div>
  );
}
