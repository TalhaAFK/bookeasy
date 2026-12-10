'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { createBusinessSchema, slugify } from '@bookeasy/shared';
import { useForm, useWatch } from 'react-hook-form';
import type { z } from 'zod';
import { Field } from '@/components/field';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { showServerError } from '@/lib/forms';

type FormValues = z.input<typeof createBusinessSchema>;
type Parsed = z.output<typeof createBusinessSchema>;

export default function OnboardingPage() {
  const { reloadMe } = useAuth();
  const form = useForm<FormValues, unknown, Parsed>({
    resolver: zodResolver(createBusinessSchema),
    defaultValues: { name: '', slug: '', ownerIsStaff: true },
  });
  const { errors, isSubmitting, dirtyFields } = form.formState;
  const slug = useWatch({ control: form.control, name: 'slug' });
  const ownerIsStaff = useWatch({ control: form.control, name: 'ownerIsStaff' });

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api('/businesses', { method: 'POST', body: values });
      // The new membership makes the dashboard shell route to the overview.
      await reloadMe();
    } catch (error) {
      showServerError(error, form.setError, 'slug');
    }
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Set up your business</CardTitle>
        <CardDescription>
          This creates your public booking page. You can change everything later.
        </CardDescription>
      </CardHeader>
      <CardContent>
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
            Times are shown in Pakistan time (Asia/Karachi). You can change the time zone in
            Settings.
          </p>
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Creating…' : 'Create my booking page'}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
