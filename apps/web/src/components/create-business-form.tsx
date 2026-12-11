'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { createBusinessSchema, slugify, type BusinessDto } from '@bookeasy/shared';
import { useForm, useWatch } from 'react-hook-form';
import type { z } from 'zod';
import { Field } from '@/components/field';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { showServerError } from '@/lib/forms';

type FormValues = z.input<typeof createBusinessSchema>;
type Parsed = z.output<typeof createBusinessSchema>;

/** Creates a business owned by the current user: first-time onboarding and "Add a business". */
export function CreateBusinessForm({
  submitLabel,
  onCreated,
}: {
  submitLabel: string;
  onCreated: (business: BusinessDto) => Promise<void>;
}) {
  const form = useForm<FormValues, unknown, Parsed>({
    resolver: zodResolver(createBusinessSchema),
    defaultValues: { name: '', slug: '', ownerIsStaff: true },
  });
  const { errors, isSubmitting, dirtyFields } = form.formState;
  const slug = useWatch({ control: form.control, name: 'slug' });
  const ownerIsStaff = useWatch({ control: form.control, name: 'ownerIsStaff' });

  const onSubmit = form.handleSubmit(async (values) => {
    let business: BusinessDto;
    try {
      business = await api<BusinessDto>('/businesses', { method: 'POST', body: values });
    } catch (error) {
      showServerError(error, form.setError, 'slug');
      return;
    }
    await onCreated(business);
  });

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <Field label="Business name" error={errors.name?.message}>
        {(p) => (
          <Input
            {...p}
            placeholder="Glow Salon & Spa"
            {...form.register('name', {
              // Suggest a slug from the name until the owner edits the slug themselves.
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                if (!dirtyFields.slug) form.setValue('slug', slugify(e.target.value));
              },
            })}
          />
        )}
      </Field>
      <Field
        label="Booking page address"
        error={errors.slug?.message}
        hint={`bookeasy.app/b/${slug || 'your-business'}`}
      >
        {(p) => <Input {...p} placeholder="glow-salon" {...form.register('slug')} />}
      </Field>
      <div className="flex items-start gap-3">
        <Checkbox
          id="ownerIsStaff"
          checked={ownerIsStaff}
          onCheckedChange={(checked) => form.setValue('ownerIsStaff', checked)}
        />
        <div className="grid gap-1">
          <Label htmlFor="ownerIsStaff">I take appointments myself</Label>
          <p className="text-muted-foreground text-xs">
            Adds you as a staff member. Leave it on if you work alone.
          </p>
        </div>
      </div>
      <p className="text-muted-foreground text-xs">
        Times are shown in Pakistan time (Asia/Karachi). You can change the time zone in Settings.
      </p>
      <Button type="submit" disabled={isSubmitting}>
        {isSubmitting ? 'Creating…' : submitLabel}
      </Button>
    </form>
  );
}
