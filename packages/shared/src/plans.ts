export const PLANS = ['FREE', 'PRO'] as const;
export type Plan = (typeof PLANS)[number];

/** Limits enforced by the API. `null` means unlimited. */
export const PLAN_LIMITS: Record<
  Plan,
  { maxStaff: number | null; maxBookingsPerMonth: number | null }
> = {
  FREE: { maxStaff: 1, maxBookingsPerMonth: 50 },
  PRO: { maxStaff: null, maxBookingsPerMonth: null },
};
