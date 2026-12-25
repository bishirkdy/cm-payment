import { z } from 'zod';

// Source: effective savePaymentFromPaymentsTab. The source validates max two
// decimal places, then rounds each cash/voucher input to whole rupees BEFORE sum.
// Decimal paise are retained for the existing partner-ledger advance.
export const receiveSchema = z.object({
  operationId: z.uuid(),
  profileId: z.string().regex(/^[a-f\d]{24}$/i),
  date: z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/),
  cashAmount: z.string(),
  voucherAmount: z.string(),
  note: z.string().max(5000).default(''),
  description: z.string().max(500).default(''),
});

function roundedRupees(input: string): number {
  const value = input.trim();
  if (!value) return 0;
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw Error('Enter valid amounts (maximum two decimal places).');
  const [rupees, decimals = ''] = value.split('.');
  const whole = Number(rupees);
  if (!Number.isSafeInteger(whole) || whole > 9_000_000_000_000) throw Error('Enter a valid positive payment amount.');
  return whole + (Number((decimals + '00').slice(0, 2)) >= 50 ? 1 : 0);
}

export function paymentAmounts(cash: string, voucher: string) {
  if (!cash.trim() && !voucher.trim()) throw Error('Enter Cash or Voucher amount.');
  const cashRupees = roundedRupees(cash);
  const voucherRupees = roundedRupees(voucher);
  const total = cashRupees + voucherRupees;
  if (!Number.isSafeInteger(total) || total <= 0) throw Error('Enter a valid positive payment amount.');
  return {cashPaise: cashRupees * 100, voucherPaise: voucherRupees * 100, amountPaise: total * 100};
}

export function validLegacyDate(value: string): boolean {
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(value)) return false;
  const [d, m, y] = value.split('/').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}
