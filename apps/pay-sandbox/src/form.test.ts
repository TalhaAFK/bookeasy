import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkCard } from './cards.ts';
import { decodeForm } from './form.ts';
import { addMonth } from './sandbox.ts';

describe('decodeForm', () => {
  it('decodes Stripe-style nested parameters', () => {
    const body =
      'mode=subscription&line_items%5B0%5D%5Bprice%5D=price_1&line_items%5B0%5D%5Bquantity%5D=1' +
      '&metadata%5BbusinessId%5D=b1&subscription_data%5Bmetadata%5D%5BbusinessId%5D=b1&expand[]=a&expand[]=b';
    assert.deepEqual(decodeForm(body), {
      mode: 'subscription',
      line_items: [{ price: 'price_1', quantity: '1' }],
      metadata: { businessId: 'b1' },
      subscription_data: { metadata: { businessId: 'b1' } },
      expand: ['a', 'b'],
    });
  });
});

describe('checkCard', () => {
  const now = new Date('2026-12-18T00:00:00Z');
  it('accepts test cards with a future expiry', () => {
    const result = checkCard({ number: '4242 4242 4242 4242', expiry: '12/34', cvc: '123' }, now);
    assert.equal(result.ok, true);
  });
  it('refuses real-looking numbers, bad expiry and CVC', () => {
    // A Luhn-valid number that isn't a test card.
    assert.deepEqual(
      checkCard({ number: '4111 1111 1111 1111', expiry: '12/34', cvc: '123' }, now).ok,
      false,
    );
    assert.equal(
      checkCard({ number: '4242 4242 4242 4241', expiry: '12/34', cvc: '123' }, now).ok,
      false,
    );
    const expired = checkCard({ number: '4242424242424242', expiry: '11/26', cvc: '123' }, now);
    assert.equal(!expired.ok && expired.field, 'expiry');
    const cvc = checkCard({ number: '4242424242424242', expiry: '01/27', cvc: '1' }, now);
    assert.equal(!cvc.ok && cvc.field, 'cvc');
  });
});

describe('addMonth', () => {
  it('bills on the same day, or the month end', () => {
    assert.equal(
      new Date(addMonth(Date.UTC(2026, 0, 31) / 1000) * 1000).toISOString().slice(0, 10),
      '2026-02-28',
    );
    assert.equal(
      new Date(addMonth(Date.UTC(2026, 11, 18) / 1000) * 1000).toISOString().slice(0, 10),
      '2027-01-18',
    );
  });
});
