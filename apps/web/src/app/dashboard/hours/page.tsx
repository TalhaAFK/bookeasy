'use client';

import {
  WEEKDAYS,
  weeklyHoursSchema,
  type StaffDto,
  type TimeOffDto,
  type WorkingInterval,
} from '@bookeasy/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { DateTime } from 'luxon';
import { Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Field, NativeSelect } from '@/components/field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { useBusiness } from '@/lib/auth';
import { showServerError } from '@/lib/forms';
import { keys, useBusinessDetails, useHours, useStaff, useTimeOff } from '@/lib/queries';
import { PageHeader } from '../dashboard-shell';

export default function HoursPage() {
  const business = useBusiness();
  const { data: staff, isPending } = useStaff(business.id);
  const { data: details } = useBusinessDetails(business.id);
  const active = staff?.filter((s) => s.isActive) ?? [];
  const [chosenId, setChosenId] = useState<string | null>(null);
  // Default to yourself if you take appointments, otherwise the first staff member.
  const selected =
    active.find((s) => s.id === chosenId) ?? active.find((s) => s.isYou) ?? active[0] ?? null;
  const canEdit = selected !== null && (business.isOwner || selected.isYou);

  return (
    <>
      <PageHeader
        title="Hours & time off"
        description={`Weekly working hours per person, in ${details?.timezone ?? 'your business'} time.`}
      />
      {isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : !selected ? (
        <p className="text-muted-foreground rounded-lg border border-dashed p-8 text-center text-sm">
          Add a staff member first.
        </p>
      ) : (
        <div className="grid gap-6">
          <Field label="Staff member" className="max-w-xs">
            {(p) => (
              <NativeSelect
                {...p}
                value={selected.id}
                onChange={(e) => setChosenId(e.target.value)}
              >
                {active.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.displayName}
                    {s.isYou ? ' (you)' : ''}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <WeeklyHours businessId={business.id} staff={selected} canEdit={canEdit} />
          {details && (
            <TimeOffCard
              businessId={business.id}
              timezone={details.timezone}
              staff={selected}
              canEdit={canEdit}
              isOwner={business.isOwner}
            />
          )}
        </div>
      )}
    </>
  );
}

function WeeklyHours({
  businessId,
  staff,
  canEdit,
}: {
  businessId: string;
  staff: StaffDto;
  canEdit: boolean;
}) {
  const { data, isPending, dataUpdatedAt } = useHours(businessId, staff.id);
  if (isPending || !data) return <Skeleton className="h-80 w-full" />;
  // Keyed so the editor resets when switching staff or after a save refetch.
  return (
    <HoursEditor
      key={`${staff.id}-${dataUpdatedAt}`}
      businessId={businessId}
      staff={staff}
      initial={data}
      canEdit={canEdit}
    />
  );
}

const DEFAULT_SHIFT = { start: '10:00', end: '18:00' };

function HoursEditor({
  businessId,
  staff,
  initial,
  canEdit,
}: {
  businessId: string;
  staff: StaffDto;
  initial: WorkingInterval[];
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const [intervals, setIntervals] = useState(initial);
  const [errors, setErrors] = useState<Map<number, string>>(new Map());

  const update = (index: number, patch: Partial<WorkingInterval>) =>
    setIntervals((all) => all.map((i, k) => (k === index ? { ...i, ...patch } : i)));
  const remove = (index: number) => setIntervals((all) => all.filter((_, k) => k !== index));
  const add = (weekday: number) => {
    const day = intervals.filter((i) => i.weekday === weekday);
    const last = day.at(-1);
    // A second interval on a day starts an hour after the first ends, i.e. after a break.
    const next = last
      ? { start: shiftTime(last.end, 60), end: shiftTime(last.end, 240) }
      : DEFAULT_SHIFT;
    setIntervals((all) => [...all, { weekday, ...next }]);
  };
  const copyMondayToWeekdays = () => {
    const monday = intervals.filter((i) => i.weekday === 1);
    setIntervals([
      ...intervals.filter((i) => i.weekday > 5),
      ...[1, 2, 3, 4, 5].flatMap((weekday) => monday.map((i) => ({ ...i, weekday }))),
    ]);
  };

  const save = useMutation({
    mutationFn: (body: { intervals: WorkingInterval[] }) =>
      api(`/businesses/${businessId}/staff/${staff.id}/hours`, { method: 'PUT', body }),
    onSuccess: () => {
      toast.success(`Hours saved for ${staff.displayName}`);
      return queryClient.invalidateQueries({ queryKey: keys.hours(businessId, staff.id) });
    },
    onError: (error) => showServerError(error),
  });

  const onSave = () => {
    // Same schema as the API: overlap and start-before-end checks happen before sending.
    const result = weeklyHoursSchema.safeParse({ intervals });
    if (!result.success) {
      setErrors(
        new Map(result.error.issues.map((issue) => [Number(issue.path[1] ?? -1), issue.message])),
      );
      return;
    }
    setErrors(new Map());
    save.mutate(result.data);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Weekly hours</CardTitle>
        <CardDescription>
          Add a second time range to create a break, e.g. 10:00–14:00 and 15:00–20:00. A day with no
          hours is a day off.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-1">
        {WEEKDAYS.map(({ value: weekday, label }) => {
          const day = intervals
            .map((interval, index) => ({ interval, index }))
            .filter(({ interval }) => interval.weekday === weekday);
          return (
            <div
              key={weekday}
              className="grid gap-2 border-b py-3 last:border-0 sm:grid-cols-[7rem_1fr] sm:items-start"
            >
              <span className="pt-1.5 text-sm font-medium">{label}</span>
              <div className="grid gap-2">
                {day.length === 0 && (
                  <Badge variant="outline" className="w-fit">
                    Day off
                  </Badge>
                )}
                {day.map(({ interval, index }) => (
                  <div key={index} className="grid gap-1">
                    <div className="flex items-center gap-2">
                      <Input
                        type="time"
                        aria-label={`${label} start`}
                        className="w-32"
                        value={interval.start}
                        disabled={!canEdit}
                        onChange={(e) => update(index, { start: e.target.value })}
                      />
                      <span className="text-muted-foreground text-sm">to</span>
                      <Input
                        type="time"
                        aria-label={`${label} end`}
                        className="w-32"
                        value={interval.end === '24:00' ? '23:59' : interval.end}
                        disabled={!canEdit}
                        onChange={(e) => update(index, { end: e.target.value })}
                      />
                      {canEdit && (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove ${label} ${interval.start}–${interval.end}`}
                          onClick={() => remove(index)}
                        >
                          <X className="size-4" />
                        </Button>
                      )}
                    </div>
                    {errors.get(index) && (
                      <p className="text-destructive text-xs">{errors.get(index)}</p>
                    )}
                  </div>
                ))}
                {canEdit && (
                  <Button variant="ghost" size="sm" className="w-fit" onClick={() => add(weekday)}>
                    <Plus className="size-4" aria-hidden />
                    {day.length === 0 ? 'Add hours' : 'Add another time range'}
                  </Button>
                )}
              </div>
            </div>
          );
        })}
        {canEdit ? (
          <div className="flex flex-wrap gap-2 pt-4">
            <Button onClick={onSave} disabled={save.isPending}>
              {save.isPending ? 'Saving…' : 'Save hours'}
            </Button>
            <Button variant="outline" onClick={copyMondayToWeekdays}>
              Copy Monday to Mon–Fri
            </Button>
          </div>
        ) : (
          <p className="text-muted-foreground pt-4 text-sm">
            You can view these hours; only the owner or {staff.displayName} can change them.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function shiftTime(time: string, minutes: number): string {
  const [h = 0, m = 0] = time.split(':').map(Number);
  const total = Math.min(h * 60 + m + minutes, 23 * 60 + 59);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function TimeOffCard({
  businessId,
  timezone,
  staff,
  canEdit,
  isOwner,
}: {
  businessId: string;
  timezone: string;
  staff: StaffDto;
  canEdit: boolean;
  isOwner: boolean;
}) {
  const queryClient = useQueryClient();
  const { data: entries = [] } = useTimeOff(businessId);
  const relevant = entries.filter((t) => t.staffId === null || t.staffId === staff.id);
  const today = DateTime.now().setZone(timezone).toISODate()!;
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [reason, setReason] = useState('');
  const [wholeBusiness, setWholeBusiness] = useState(false);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: keys.timeOff(businessId) });

  const create = useMutation({
    mutationFn: () =>
      api(`/businesses/${businessId}/time-off`, {
        method: 'POST',
        body: {
          ...(wholeBusiness ? {} : { staffId: staff.id }),
          // Whole days in the business's time zone, sent as exact instants with offsets.
          startsAt: DateTime.fromISO(from, { zone: timezone }).startOf('day').toISO(),
          endsAt: DateTime.fromISO(to, { zone: timezone }).plus({ days: 1 }).startOf('day').toISO(),
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        },
      }),
    onSuccess: () => {
      toast.success('Time off added');
      setReason('');
      return invalidate();
    },
    onError: (error) => showServerError(error),
  });

  const remove = useMutation({
    mutationFn: (id: string) =>
      api(`/businesses/${businessId}/time-off/${id}`, { method: 'DELETE' }),
    onSuccess: invalidate,
    onError: (error) => showServerError(error),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Time off</CardTitle>
        <CardDescription>
          Leave and holidays. Nobody can book {staff.displayName} during these days.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {relevant.length === 0 ? (
          <p className="text-muted-foreground text-sm">No upcoming time off.</p>
        ) : (
          <ul className="grid gap-2">
            {relevant.map((t) => (
              <li
                key={t.id}
                className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
              >
                <span>
                  {formatRange(t, timezone)}
                  {t.reason && <span className="text-muted-foreground"> · {t.reason}</span>}
                  {t.staffId === null && (
                    <Badge variant="secondary" className="ml-2">
                      Whole business
                    </Badge>
                  )}
                </span>
                {(t.staffId === null ? isOwner : canEdit) && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Delete time off"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(t.id)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <form
            className="grid gap-3 border-t pt-4 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (to < from) return toast.error('The last day must be on or after the first day');
              create.mutate();
            }}
          >
            <Field label="First day">
              {(p) => (
                <Input
                  {...p}
                  type="date"
                  min={today}
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  required
                />
              )}
            </Field>
            <Field label="Last day">
              {(p) => (
                <Input
                  {...p}
                  type="date"
                  min={from}
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  required
                />
              )}
            </Field>
            <Field label="Reason (optional)" className="sm:col-span-2">
              {(p) => (
                <Input
                  {...p}
                  value={reason}
                  maxLength={200}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Eid holidays"
                />
              )}
            </Field>
            {isOwner && (
              <div className="flex items-center gap-2 sm:col-span-2">
                <Checkbox
                  id="wholeBusiness"
                  checked={wholeBusiness}
                  onCheckedChange={setWholeBusiness}
                />
                <Label htmlFor="wholeBusiness" className="font-normal">
                  Close the whole business (everyone)
                </Label>
              </div>
            )}
            <Button type="submit" className="w-fit" disabled={create.isPending}>
              {create.isPending ? 'Adding…' : 'Add time off'}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

/** "23 Mar – 24 Mar 2027" in the business's zone; endsAt is exclusive (the next midnight). */
function formatRange(t: TimeOffDto, timezone: string): string {
  const start = DateTime.fromISO(t.startsAt, { zone: timezone });
  const lastDay = DateTime.fromISO(t.endsAt, { zone: timezone }).minus({ milliseconds: 1 });
  const fmt = (d: DateTime) => d.toFormat('d LLL yyyy');
  return start.hasSame(lastDay, 'day') ? fmt(start) : `${fmt(start)} – ${fmt(lastDay)}`;
}
