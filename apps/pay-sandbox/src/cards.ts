/**
 * Test cards, modelled on the ones Stripe documents for its test mode. Real card numbers are
 * refused, so nobody types their own card into a page that only pretends to charge it.
 */
export type CardBehaviour = 'succeed' | 'decline' | 'insufficient-funds' | 'expired' | 'fail-later';

export interface TestCard {
  number: string;
  brand: string;
  behaviour: CardBehaviour;
  label: string;
}

export const TEST_CARDS: TestCard[] = [
  { number: '4242424242424242', brand: 'visa', behaviour: 'succeed', label: 'Payment succeeds' },
  {
    number: '5555555555554444',
    brand: 'mastercard',
    behaviour: 'succeed',
    label: 'Payment succeeds (Mastercard)',
  },
  { number: '4000000000000002', brand: 'visa', behaviour: 'decline', label: 'Declined' },
  {
    number: '4000000000009995',
    brand: 'visa',
    behaviour: 'insufficient-funds',
    label: 'Declined: insufficient funds',
  },
  {
    number: '4000000000000069',
    brand: 'visa',
    behaviour: 'expired',
    label: 'Declined: expired card',
  },
  {
    number: '4000000000000341',
    brand: 'visa',
    behaviour: 'fail-later',
    label: 'First payment succeeds, renewals fail',
  },
];

export const DECLINE_MESSAGES: Record<Exclude<CardBehaviour, 'succeed' | 'fail-later'>, string> = {
  decline: 'Your card was declined.',
  'insufficient-funds': 'Your card has insufficient funds.',
  expired: 'Your card has expired.',
};

export interface CardInput {
  number: string;
  expiry: string;
  cvc: string;
}

export type CardCheck =
  | { ok: true; card: TestCard; expMonth: number; expYear: number }
  | { ok: false; field: 'number' | 'expiry' | 'cvc'; message: string };

export function checkCard(input: CardInput, now = new Date()): CardCheck {
  const number = input.number.replace(/[\s-]/g, '');
  if (!/^\d{12,19}$/.test(number) || !luhn(number)) {
    return { ok: false, field: 'number', message: 'Your card number is invalid.' };
  }
  const card = TEST_CARDS.find((c) => c.number === number);
  if (!card) {
    return {
      ok: false,
      field: 'number',
      message:
        'This is a sandbox: use one of the test cards listed on this page, never a real card.',
    };
  }
  const expiry = /^\s*(\d{1,2})\s*\/\s*(\d{2}|\d{4})\s*$/.exec(input.expiry);
  const month = expiry ? Number(expiry[1]) : 0;
  const year = expiry ? Number(expiry[2]!.length === 2 ? `20${expiry[2]}` : expiry[2]) : 0;
  if (!expiry || month < 1 || month > 12) {
    return { ok: false, field: 'expiry', message: "Your card's expiry date is incomplete." };
  }
  const endOfMonth = new Date(Date.UTC(year, month, 1));
  if (endOfMonth <= now) {
    return { ok: false, field: 'expiry', message: "Your card's expiry year is in the past." };
  }
  if (!/^\d{3,4}$/.test(input.cvc.trim())) {
    return { ok: false, field: 'cvc', message: "Your card's security code is incomplete." };
  }
  return { ok: true, card, expMonth: month, expYear: year };
}

function luhn(number: string): boolean {
  let sum = 0;
  for (let i = 0; i < number.length; i++) {
    let digit = Number(number[number.length - 1 - i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}
