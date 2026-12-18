export const PLANS = ['FREE', 'PRO'] as const;
export type Plan = (typeof PLANS)[number];

/**
 * Plan limits, enforced by the API. `null` means unlimited. Online bookings are the ones
 * customers make (booking page, assistant); bookings the business enters itself never count.
 * The API can lower or raise the Free numbers with env vars, for testing; it reports the
 * numbers in force on the billing page.
 */
export const PLAN_LIMITS: Record<
  Plan,
  { maxStaff: number | null; maxOnlineBookingsPerMonth: number | null }
> = {
  FREE: { maxStaff: 1, maxOnlineBookingsPerMonth: 50 },
  PRO: { maxStaff: null, maxOnlineBookingsPerMonth: null },
};
