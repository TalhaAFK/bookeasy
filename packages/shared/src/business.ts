import { z } from 'zod';
import { timeZoneSchema } from './time.js';

/** Paths the public site uses itself, so no business can claim them as its slug. */
const RESERVED_SLUGS = new Set(['admin', 'api', 'app', 'dashboard', 'login', 'register', 'new']);

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'Use at least 3 characters')
  .max(40, 'Use at most 40 characters')
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single hyphens')
  .refine((slug) => !RESERVED_SLUGS.has(slug), 'This address is reserved');

/** "Glow Salon & Spa" → "glow-salon-spa" */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

const businessFields = {
  name: z.string().trim().min(2, 'Enter the business name').max(100),
  slug: slugSchema,
  timezone: timeZoneSchema.default('Asia/Karachi'),
  phone: z.string().trim().max(30).optional(),
  address: z.string().trim().max(200).optional(),
  autoConfirm: z.boolean().default(true),
  slotStepMinutes: z
    .union([z.literal(5), z.literal(10), z.literal(15), z.literal(30), z.literal(60)])
    .default(15),
  minLeadMinutes: z
    .number()
    .int()
    .min(0)
    .max(7 * 24 * 60)
    .default(60),
  maxAdvanceDays: z.number().int().min(1).max(365).default(60),
};

export const createBusinessSchema = z.object({
  ...businessFields,
  /** Solo businesses: the owner also takes appointments, so create a staff profile for them. */
  ownerIsStaff: z.boolean().default(true),
});
export type CreateBusinessInput = z.input<typeof createBusinessSchema>;

export const updateBusinessSchema = z.object(businessFields).partial();
export type UpdateBusinessInput = z.input<typeof updateBusinessSchema>;

export interface BusinessDto {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  currency: string;
  phone: string | null;
  address: string | null;
  autoConfirm: boolean;
  slotStepMinutes: number;
  minLeadMinutes: number;
  maxAdvanceDays: number;
  plan: 'FREE' | 'PRO';
}
