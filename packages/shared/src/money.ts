/**
 * Money is stored as integer minor units (paisa for PKR) so arithmetic is exact;
 * floating point can't represent values like 0.1 precisely.
 */
export function toMinorUnits(amount: number): number {
  return Math.round(amount * 100);
}

export function fromMinorUnits(minor: number): number {
  return minor / 100;
}

export function formatMoney(minor: number, currency = 'PKR'): string {
  return new Intl.NumberFormat('en-PK', {
    style: 'currency',
    currency,
    maximumFractionDigits: minor % 100 === 0 ? 0 : 2,
  }).format(fromMinorUnits(minor));
}
