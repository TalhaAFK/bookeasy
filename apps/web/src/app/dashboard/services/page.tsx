'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  createServiceSchema,
  formatMoney,
  fromMinorUnits,
  toMinorUnits,
  type ServiceDto,
} from '@bookeasy/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Field } from '@/components/field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { useBusiness } from '@/lib/auth';
import { showServerError } from '@/lib/forms';
import { keys, useServices } from '@/lib/queries';
import { PageHeader } from '../dashboard-shell';

// Owners type rupees; the API stores integer paisa.
const serviceFormSchema = createServiceSchema.omit({ priceMinor: true }).extend({
  price: z.number({ error: 'Enter a price' }).min(0).max(1_000_000),
});
type ServiceForm = z.input<typeof serviceFormSchema>;
type ServiceFormParsed = z.output<typeof serviceFormSchema>;

export default function ServicesPage() {
  const business = useBusiness();
  const { data: services, isPending } = useServices(business.id);
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<ServiceDto | 'new' | null>(null);

  const setActive = useMutation({
    mutationFn: (s: ServiceDto) =>
      s.isActive
        ? api(`/businesses/${business.id}/services/${s.id}`, { method: 'DELETE' })
        : api(`/businesses/${business.id}/services/${s.id}`, {
            method: 'PATCH',
            body: { isActive: true },
          }),
    onSuccess: (_data, s) => {
      toast.success(
        s.isActive ? `${s.name} is hidden from customers` : `${s.name} is bookable again`,
      );
      return queryClient.invalidateQueries({ queryKey: keys.services(business.id) });
    },
    onError: (error) => showServerError(error),
  });

  return (
    <>
      <PageHeader
        title="Services"
        description="What customers can book, how long it takes and what it costs."
        action={
          business.isOwner && (
            <Button onClick={() => setEditing('new')}>
              <Plus className="size-4" aria-hidden /> Add service
            </Button>
          )
        }
      />

      {isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : services?.length === 0 ? (
        <p className="text-muted-foreground rounded-lg border border-dashed p-8 text-center text-sm">
          No services yet. Add your first one, e.g. &ldquo;Haircut, 30 minutes, Rs 800&rdquo;.
        </p>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Service</TableHead>
                <TableHead>Duration</TableHead>
                <TableHead className="text-right">Price</TableHead>
                {business.isOwner && <TableHead className="w-0" />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {services?.map((s) => (
                <TableRow key={s.id} className={s.isActive ? undefined : 'opacity-60'}>
                  <TableCell>
                    <div className="font-medium">{s.name}</div>
                    {!s.isActive && <Badge variant="outline">Hidden</Badge>}
                  </TableCell>
                  <TableCell>
                    {s.durationMinutes} min
                    {s.bufferAfterMinutes > 0 && (
                      <span className="text-muted-foreground text-xs">
                        {' '}
                        + {s.bufferAfterMinutes} min cleanup
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-right">{formatMoney(s.priceMinor)}</TableCell>
                  {business.isOwner && (
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="sm" onClick={() => setEditing(s)}>
                          Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={setActive.isPending}
                          onClick={() => setActive.mutate(s)}
                        >
                          {s.isActive ? 'Hide' : 'Show'}
                        </Button>
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          {editing !== null && (
            <ServiceFormDialog
              businessId={business.id}
              service={editing === 'new' ? null : editing}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ServiceFormDialog({
  businessId,
  service,
  onDone,
}: {
  businessId: string;
  service: ServiceDto | null;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const form = useForm<ServiceForm, unknown, ServiceFormParsed>({
    resolver: zodResolver(serviceFormSchema),
    defaultValues: service
      ? {
          name: service.name,
          description: service.description ?? undefined,
          durationMinutes: service.durationMinutes,
          bufferAfterMinutes: service.bufferAfterMinutes,
          price: fromMinorUnits(service.priceMinor),
        }
      : { name: '', durationMinutes: 30, bufferAfterMinutes: 0 },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async ({ price, ...rest }) => {
    const body = { ...rest, priceMinor: toMinorUnits(price) };
    try {
      await api(`/businesses/${businessId}/services${service ? `/${service.id}` : ''}`, {
        method: service ? 'PATCH' : 'POST',
        body,
      });
      await queryClient.invalidateQueries({ queryKey: keys.services(businessId) });
      toast.success(service ? 'Service updated' : 'Service added');
      onDone();
    } catch (error) {
      showServerError(error, form.setError);
    }
  });

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>{service ? 'Edit service' : 'Add a service'}</DialogTitle>
        <DialogDescription>Customers see the name, duration and price.</DialogDescription>
      </DialogHeader>
      <Field label="Name" error={errors.name?.message}>
        {(p) => <Input {...p} placeholder="Haircut" {...form.register('name')} />}
      </Field>
      <Field label="Description (optional)" error={errors.description?.message}>
        {(p) => <Textarea {...p} rows={2} {...form.register('description')} />}
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Duration (minutes)" error={errors.durationMinutes?.message}>
          {(p) => (
            <Input
              {...p}
              type="number"
              inputMode="numeric"
              min={5}
              step={5}
              {...form.register('durationMinutes', { valueAsNumber: true })}
            />
          )}
        </Field>
        <Field label="Price (Rs)" error={errors.price?.message}>
          {(p) => (
            <Input
              {...p}
              type="number"
              inputMode="decimal"
              min={0}
              {...form.register('price', { valueAsNumber: true })}
            />
          )}
        </Field>
      </div>
      <Field
        label="Cleanup time after (minutes)"
        error={errors.bufferAfterMinutes?.message}
        hint="Blocked on the calendar but not shown to customers."
      >
        {(p) => (
          <Input
            {...p}
            type="number"
            inputMode="numeric"
            min={0}
            step={5}
            {...form.register('bufferAfterMinutes', { valueAsNumber: true })}
          />
        )}
      </Field>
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
