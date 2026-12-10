import { z } from 'zod';
import { emailSchema } from './auth.js';

const serviceFields = {
  name: z.string().trim().min(2, 'Enter a service name').max(80),
  description: z.string().trim().max(500).optional(),
  durationMinutes: z
    .number()
    .int()
    .min(5, 'At least 5 minutes')
    .max(8 * 60, 'At most 8 hours'),
  /** Cleanup/prep time after the appointment, blocked on the calendar but not shown to customers. */
  bufferAfterMinutes: z.number().int().min(0).max(120),
  /** Price in minor units (paisa). */
  priceMinor: z.number().int().min(0).max(100_000_000),
};

export const createServiceSchema = z.object({
  ...serviceFields,
  bufferAfterMinutes: serviceFields.bufferAfterMinutes.default(0),
});
export type CreateServiceInput = z.input<typeof createServiceSchema>;

// Built from fields without defaults so a partial update never resets other fields.
export const updateServiceSchema = z.object({ ...serviceFields, isActive: z.boolean() }).partial();
export type UpdateServiceInput = z.input<typeof updateServiceSchema>;

export interface ServiceDto {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  bufferAfterMinutes: number;
  priceMinor: number;
  isActive: boolean;
}

export const createStaffSchema = z.object({
  displayName: z.string().trim().min(2, 'Enter a name').max(80),
  email: emailSchema.optional(),
  serviceIds: z.array(z.uuid()).max(100).default([]),
});
export type CreateStaffInput = z.input<typeof createStaffSchema>;

export const updateStaffSchema = z
  .object({
    displayName: z.string().trim().min(2).max(80),
    email: emailSchema.nullable(),
    isActive: z.boolean(),
  })
  .partial();
export type UpdateStaffInput = z.input<typeof updateStaffSchema>;

export const staffServicesSchema = z.object({
  serviceIds: z.array(z.uuid()).max(100),
});
export type StaffServicesInput = z.input<typeof staffServicesSchema>;

export interface StaffDto {
  id: string;
  displayName: string;
  email: string | null;
  isActive: boolean;
  hasAccount: boolean;
  /** Staff profile of the user making the request — used to show "you" in the UI. */
  isYou: boolean;
  serviceIds: string[];
}
