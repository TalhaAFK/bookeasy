'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  createStaffAccountSchema,
  createStaffSchema,
  type CreateStaffAccountInput,
  type ServiceDto,
  type StaffDto,
} from '@bookeasy/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus } from 'lucide-react';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Field } from '@/components/field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { useBusiness } from '@/lib/auth';
import { showServerError } from '@/lib/forms';
import { keys, useServices, useStaff } from '@/lib/queries';
import { PageHeader } from '../dashboard-shell';

type DialogState =
  { kind: 'new' } | { kind: 'edit'; staff: StaffDto } | { kind: 'account'; staff: StaffDto } | null;

export default function StaffPage() {
  const business = useBusiness();
  const { data: staff, isPending } = useStaff(business.id);
  const { data: services = [] } = useServices(business.id);
  const activeServices = services.filter((s) => s.isActive);
  const serviceName = new Map(services.map((s) => [s.id, s.name]));
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<DialogState>(null);
  const close = () => setDialog(null);

  const setActive = useMutation({
    mutationFn: (s: StaffDto) =>
      s.isActive
        ? api(`/businesses/${business.id}/staff/${s.id}`, { method: 'DELETE' })
        : api(`/businesses/${business.id}/staff/${s.id}`, {
            method: 'PATCH',
            body: { isActive: true },
          }),
    onSuccess: (_d, s) => {
      toast.success(s.isActive ? `${s.displayName} deactivated` : `${s.displayName} reactivated`);
      return queryClient.invalidateQueries({ queryKey: keys.staff(business.id) });
    },
    onError: (error) => showServerError(error),
  });

  return (
    <>
      <PageHeader
        title="Staff"
        description="The people customers can book, and the services each of them performs."
        action={
          business.isOwner && (
            <Button onClick={() => setDialog({ kind: 'new' })}>
              <Plus className="size-4" aria-hidden /> Add staff
            </Button>
          )
        }
      />

      {isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <ul className="grid gap-3">
          {staff?.map((s) => (
            <li
              key={s.id}
              className={`flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between ${s.isActive ? '' : 'opacity-60'}`}
            >
              <div className="grid gap-1.5">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  {s.displayName}
                  {s.isYou && <Badge variant="secondary">You</Badge>}
                  {!s.isActive && <Badge variant="outline">Inactive</Badge>}
                  {s.hasAccount && (
                    <Badge variant="outline">
                      <KeyRound className="size-3" aria-hidden /> Has login
                    </Badge>
                  )}
                </div>
                {s.email && <p className="text-muted-foreground text-xs">{s.email}</p>}
                <div className="flex flex-wrap gap-1">
                  {s.serviceIds.length === 0 ? (
                    <span className="text-muted-foreground text-xs">
                      No services yet — customers can&apos;t book this person.
                    </span>
                  ) : (
                    s.serviceIds.map((id) => (
                      <Badge key={id} variant="secondary" className="font-normal">
                        {serviceName.get(id) ?? 'Unknown'}
                      </Badge>
                    ))
                  )}
                </div>
              </div>
              {business.isOwner && (
                <div className="flex shrink-0 flex-wrap gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setDialog({ kind: 'edit', staff: s })}
                  >
                    Edit
                  </Button>
                  {!s.hasAccount && s.isActive && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setDialog({ kind: 'account', staff: s })}
                    >
                      Create login
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={setActive.isPending}
                    onClick={() => setActive.mutate(s)}
                  >
                    {s.isActive ? 'Deactivate' : 'Reactivate'}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <Dialog open={dialog !== null} onOpenChange={(open) => !open && close()}>
        <DialogContent className="sm:max-w-md">
          {dialog?.kind === 'new' && (
            <StaffFormDialog businessId={business.id} services={activeServices} onDone={close} />
          )}
          {dialog?.kind === 'edit' && (
            <StaffFormDialog
              businessId={business.id}
              services={activeServices}
              staff={dialog.staff}
              onDone={close}
            />
          )}
          {dialog?.kind === 'account' && (
            <AccountDialog businessId={business.id} staff={dialog.staff} onDone={close} />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

type StaffForm = z.input<typeof createStaffSchema>;
type StaffFormParsed = z.output<typeof createStaffSchema>;

function StaffFormDialog({
  businessId,
  services,
  staff,
  onDone,
}: {
  businessId: string;
  services: ServiceDto[];
  staff?: StaffDto;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const form = useForm<StaffForm, unknown, StaffFormParsed>({
    resolver: zodResolver(createStaffSchema),
    defaultValues: {
      displayName: staff?.displayName ?? '',
      email: staff?.email ?? undefined,
      serviceIds: staff?.serviceIds ?? [],
    },
  });
  const { errors, isSubmitting } = form.formState;
  const selected = useWatch({ control: form.control, name: 'serviceIds' }) ?? [];

  const toggle = (id: string, on: boolean) =>
    form.setValue('serviceIds', on ? [...selected, id] : selected.filter((x) => x !== id));

  const onSubmit = form.handleSubmit(async (values) => {
    const base = `/businesses/${businessId}/staff`;
    try {
      if (staff) {
        await api(`${base}/${staff.id}`, {
          method: 'PATCH',
          body: { displayName: values.displayName, email: values.email ?? null },
        });
        await api(`${base}/${staff.id}/services`, {
          method: 'PUT',
          body: { serviceIds: values.serviceIds },
        });
      } else {
        await api(base, { method: 'POST', body: values });
      }
      await queryClient.invalidateQueries({ queryKey: keys.staff(businessId) });
      toast.success(staff ? 'Staff member updated' : 'Staff member added');
      onDone();
    } catch (error) {
      showServerError(error, form.setError);
    }
  });

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>{staff ? `Edit ${staff.displayName}` : 'Add a staff member'}</DialogTitle>
        <DialogDescription>
          Set their working hours on the Hours page after saving.
        </DialogDescription>
      </DialogHeader>
      <Field label="Name shown to customers" error={errors.displayName?.message}>
        {(p) => <Input {...p} placeholder="Hamza" {...form.register('displayName')} />}
      </Field>
      <Field label="Email (optional)" error={errors.email?.message}>
        {(p) => (
          <Input
            {...p}
            type="email"
            {...form.register('email', { setValueAs: (v: string) => v || undefined })}
          />
        )}
      </Field>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Services they perform</legend>
        {services.length === 0 && (
          <p className="text-muted-foreground text-xs">
            Add services first, then assign them here.
          </p>
        )}
        {services.map((service) => (
          <div key={service.id} className="flex items-center gap-2">
            <Checkbox
              id={`svc-${service.id}`}
              checked={selected.includes(service.id)}
              onCheckedChange={(checked) => toggle(service.id, checked)}
            />
            <Label htmlFor={`svc-${service.id}`} className="font-normal">
              {service.name}
            </Label>
          </div>
        ))}
      </fieldset>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Saving…' : 'Save'}
        </Button>
      </DialogFooter>
    </form>
  );
}

function AccountDialog({
  businessId,
  staff,
  onDone,
}: {
  businessId: string;
  staff: StaffDto;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const form = useForm<CreateStaffAccountInput>({
    resolver: zodResolver(createStaffAccountSchema),
    defaultValues: { email: staff.email ?? '', password: '' },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api(`/businesses/${businessId}/staff/${staff.id}/account`, {
        method: 'POST',
        body: values,
      });
      await queryClient.invalidateQueries({ queryKey: keys.staff(businessId) });
      toast.success(
        `Login created. Share the email and temporary password with ${staff.displayName}.`,
      );
      onDone();
    } catch (error) {
      showServerError(error, form.setError, 'email');
    }
  });

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>Create a login for {staff.displayName}</DialogTitle>
        <DialogDescription>
          They&apos;ll see the business and manage their own hours and time off, but can&apos;t
          change services, staff or settings.
        </DialogDescription>
      </DialogHeader>
      <Field label="Email" error={errors.email?.message}>
        {(p) => <Input {...p} type="email" autoComplete="off" {...form.register('email')} />}
      </Field>
      <Field
        label="Temporary password"
        error={errors.password?.message}
        hint="At least 8 characters. Share it with them privately."
      >
        {(p) => <Input {...p} type="text" autoComplete="off" {...form.register('password')} />}
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Creating…' : 'Create login'}
        </Button>
      </DialogFooter>
    </form>
  );
}
