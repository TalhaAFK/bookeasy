'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { updateBusinessSchema, type BusinessDto } from '@bookeasy/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Field, NativeSelect } from '@/components/field';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api';
import { useAuth, useBusiness } from '@/lib/auth';
import { showServerError } from '@/lib/forms';
import { keys, useBusinessDetails } from '@/lib/queries';
import { PageHeader } from '../dashboard-shell';

type SettingsForm = z.input<typeof updateBusinessSchema>;
type SettingsParsed = z.output<typeof updateBusinessSchema>;

const SLOT_STEPS = [5, 10, 15, 30, 60] as const;
const TIME_ZONES = Intl.supportedValuesOf('timeZone');

export default function SettingsPage() {
  const business = useBusiness();
  const { data } = useBusinessDetails(business.id);

  if (!business.isOwner) {
    return (
      <PageHeader title="Settings" description="Only the business owner can change settings." />
    );
  }
  return (
    <>
      <PageHeader title="Settings" description="Your business profile and booking rules." />
      {data ? <SettingsFormCard business={data} /> : <Skeleton className="h-96 w-full" />}
    </>
  );
}

function SettingsFormCard({ business }: { business: BusinessDto }) {
  const queryClient = useQueryClient();
  const { reloadMe } = useAuth();
  const form = useForm<SettingsForm, unknown, SettingsParsed>({
    resolver: zodResolver(updateBusinessSchema),
    defaultValues: {
      name: business.name,
      slug: business.slug,
      timezone: business.timezone,
      phone: business.phone ?? '',
      email: business.email ?? '',
      address: business.address ?? '',
      autoConfirm: business.autoConfirm,
      listed: business.listed,
      slotStepMinutes: business.slotStepMinutes as SettingsForm['slotStepMinutes'],
      minLeadMinutes: business.minLeadMinutes,
      maxAdvanceDays: business.maxAdvanceDays,
    },
  });
  const { errors, isSubmitting, isDirty } = form.formState;
  const autoConfirm = useWatch({ control: form.control, name: 'autoConfirm' });
  const listed = useWatch({ control: form.control, name: 'listed' });

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const updated = await api<BusinessDto>(`/businesses/${business.id}`, {
        method: 'PATCH',
        body: values,
      });
      queryClient.setQueryData(keys.business(business.id), updated);
      form.reset(form.getValues());
      // Name and slug also appear in the navigation, which comes from /auth/me.
      await reloadMe();
      toast.success('Settings saved');
    } catch (error) {
      showServerError(error, form.setError, 'slug');
    }
  });

  return (
    <form onSubmit={onSubmit} className="grid gap-6" noValidate>
      <Card>
        <CardHeader>
          <CardTitle>Business profile</CardTitle>
          <CardDescription>Shown on your public booking page.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="Business name" error={errors.name?.message}>
            {(p) => <Input {...p} {...form.register('name')} />}
          </Field>
          <Field
            label="Booking page address"
            error={errors.slug?.message}
            hint="Changing it breaks links you've already shared."
          >
            {(p) => <Input {...p} {...form.register('slug')} />}
          </Field>
          <Field label="Phone" error={errors.phone?.message}>
            {(p) => <Input {...p} type="tel" {...form.register('phone')} />}
          </Field>
          <Field
            label="Business email"
            error={errors.email?.message}
            hint="New bookings and cancellations are emailed here; customers' replies come here too."
          >
            {(p) => <Input {...p} type="email" {...form.register('email')} />}
          </Field>
          <Field label="Address" error={errors.address?.message}>
            {(p) => <Input {...p} {...form.register('address')} />}
          </Field>
          <div className="flex items-start gap-3 sm:col-span-2">
            <Switch
              id="listed"
              checked={listed}
              onCheckedChange={(checked) => form.setValue('listed', checked, { shouldDirty: true })}
            />
            <div className="grid gap-1">
              <Label htmlFor="listed">Show on the BookEasy home page</Label>
              <p className="text-muted-foreground text-xs">
                Customers can find you under &ldquo;Book an appointment&rdquo;. Your booking page
                works either way.
              </p>
            </div>
          </div>
          <Field label="Time zone" error={errors.timezone?.message} className="sm:col-span-2">
            {(p) => (
              <NativeSelect {...p} {...form.register('timezone')}>
                {TIME_ZONES.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Booking rules</CardTitle>
          <CardDescription>How customers can book you online.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <Field
            label="Slot interval"
            error={errors.slotStepMinutes?.message}
            hint="Start times are offered every…"
          >
            {(p) => (
              <NativeSelect {...p} {...form.register('slotStepMinutes', { setValueAs: Number })}>
                {SLOT_STEPS.map((step) => (
                  <option key={step} value={step}>
                    {step} minutes
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field
            label="Minimum notice (minutes)"
            error={errors.minLeadMinutes?.message}
            hint="e.g. 60 = no bookings within the next hour"
          >
            {(p) => (
              <Input
                {...p}
                type="number"
                min={0}
                {...form.register('minLeadMinutes', { valueAsNumber: true })}
              />
            )}
          </Field>
          <Field label="Book up to (days ahead)" error={errors.maxAdvanceDays?.message}>
            {(p) => (
              <Input
                {...p}
                type="number"
                min={1}
                max={365}
                {...form.register('maxAdvanceDays', { valueAsNumber: true })}
              />
            )}
          </Field>
          <div className="flex items-start gap-3 sm:col-span-3">
            <Switch
              id="autoConfirm"
              checked={autoConfirm}
              onCheckedChange={(checked) =>
                form.setValue('autoConfirm', checked, { shouldDirty: true })
              }
            />
            <div className="grid gap-1">
              <Label htmlFor="autoConfirm">Confirm bookings automatically</Label>
              <p className="text-muted-foreground text-xs">
                When off, new bookings wait for your approval. They still hold the time slot.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Button type="submit" className="w-fit" disabled={isSubmitting || !isDirty}>
        {isSubmitting ? 'Saving…' : 'Save changes'}
      </Button>
    </form>
  );
}
