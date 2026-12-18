import { z } from 'zod';

export const ROLES = ['OWNER', 'STAFF'] as const;
export type Role = (typeof ROLES)[number];

// Normalise first, then validate: z.email().trim() would check the format before trimming.
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email('Enter a valid email'));

// Upper bound stops someone sending megabytes of "password" to burn CPU in the hash function.
const passwordSchema = z
  .string()
  .min(8, 'Use at least 8 characters')
  .max(128, 'Use at most 128 characters');

export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Enter your name').max(100),
  email: emailSchema,
  password: passwordSchema,
});
export type RegisterInput = z.infer<typeof registerSchema>;

// TEMP(test-accounts): login accepts any identifier and a blank password so the local test
// accounts (b1 / blank, see apps/api/prisma/seed-test-accounts.ts) work. Restore with:
//   email: emailSchema, password: z.string().min(1, 'Enter your password').max(128)
// Registration is unchanged, so real accounts still have an email and an 8+ character password.
export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().min(1, 'Enter your email').max(254),
  password: z.string().max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const createStaffAccountSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
});
export type CreateStaffAccountInput = z.infer<typeof createStaffAccountSchema>;

export interface AuthUser {
  id: string;
  name: string;
  email: string;
}

export interface MembershipSummary {
  role: Role;
  business: { id: string; name: string; slug: string };
}

export interface AuthResponse {
  accessToken: string;
  user: AuthUser;
}

export interface MeResponse {
  user: AuthUser;
  memberships: MembershipSummary[];
}
