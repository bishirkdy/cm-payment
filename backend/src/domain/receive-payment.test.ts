import {describe, expect, it} from 'vitest';
import {paymentAmounts, validLegacyDate} from './receive-payment.js';

describe('legacy Receive amount conversion', () => {
  it('rounds each component to whole rupees before adding', () => {
    expect(paymentAmounts('1.49', '1.50')).toEqual({cashPaise: 100, voucherPaise: 200, amountPaise: 300});
  });
  it('rejects malformed, zero, and overprecision amounts', () => {
    expect(() => paymentAmounts('', '')).toThrow('Enter Cash or Voucher amount.');
    expect(() => paymentAmounts('0.49', '')).toThrow('Enter a valid positive payment amount.');
    expect(() => paymentAmounts('1.234', '')).toThrow('maximum two decimal places');
  });
  it('validates calendar days, including leap years', () => {
    expect(validLegacyDate('29/02/2024')).toBe(true);
    expect(validLegacyDate('29/02/2025')).toBe(false);
  });
});
