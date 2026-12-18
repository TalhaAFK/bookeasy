import { z } from 'zod';
import { ONLINE_PAYMENTS, type OnlinePayments, type PaymentsAccountDto } from './payments.js';
import { timeZoneSchema } from './time.js';
import { emailSchema } from './auth.js';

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

// Fields without defaults: update schemas must contain only what the client sent.
// (In Zod 4, .partial() still applies .default() values, so a PATCH {name} would reset
// the time zone. Defaults therefore live only in the create schema.)
const businessFields = {
  name: z.string().trim().min(2, 'Enter the business name').max(100),
  slug: slugSchema,
  timezone: timeZoneSchema,
  phone: z.string().trim().max(30).optional(),
  /** Notifications and customers' replies go here. A blank field clears it. */
  email: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
    emailSchema.nullable().optional(),
  ),
  address: z.string().trim().max(200).optional(),
  autoConfirm: z.boolean(),
  /** Show the business in "Book an appointment" on the BookEasy home page. */
  listed: z.boolean(),
  slotStepMinutes: z.union([
    z.literal(5),
    z.literal(10),
    z.literal(15),
    z.literal(30),
    z.literal(60),
  ]),
  minLeadMinutes: z
    .number()
    .int()
    .min(0)
    .max(7 * 24 * 60),
  maxAdvanceDays: z.number().int().min(1).max(365),
  /** Card payments when booking; anything but OFF needs an active payment account. */
  onlinePayments: z.enum(ONLINE_PAYMENTS),
};

export const createBusinessSchema = z.object({
  ...businessFields,
  timezone: businessFields.timezone.default('Asia/Karachi'),
  autoConfirm: businessFields.autoConfirm.default(true),
  listed: businessFields.listed.default(false),
  slotStepMinutes: businessFields.slotStepMinutes.default(15),
  minLeadMinutes: businessFields.minLeadMinutes.default(60),
  maxAdvanceDays: businessFields.maxAdvanceDays.default(60),
  /** Card payments need a payment account first, which a new business doesn't have. */
  onlinePayments: z.literal('OFF').default('OFF'),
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
  email: string | null;
  address: string | null;
  autoConfirm: boolean;
  listed: boolean;
  slotStepMinutes: number;
  minLeadMinutes: number;
  maxAdvanceDays: number;
  plan: 'FREE' | 'PRO';
  onlinePayments: OnlinePayments;
  paymentsAccount: PaymentsAccountDto;
}

/** `GET /public/businesses?q=`: the home page's list of businesses taking bookings. */
export const directoryQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
});

export interface DirectoryBusinessDto {
  name: string;
  slug: string;
  address: string | null;
  /** Names of bookable services, alphabetical. */
  services: string[];
}
