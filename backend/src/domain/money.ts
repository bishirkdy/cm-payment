export class MoneyError extends Error {}

/** Convert a rupee input with at most two decimals to integer paise. */
export function parseRupeesToPaise(value: unknown, label = 'amount'): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) throw new MoneyError(`${label} must be a non-negative amount`);
    const text = String(value);
    if (/[eE]/.test(text)) throw new MoneyError(`${label} is out of range`);
    return parseDecimalText(text, label);
  }
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) throw new MoneyError(`${label} is required`);
    return parseDecimalText(text, label);
  }
  throw new MoneyError(`${label} is required`);
}

function parseDecimalText(text: string, label: string): number {
  if (!/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(text)) throw new MoneyError(`${label} must be a non-negative amount with at most two decimals`);
  const [whole, fraction = ''] = text.split('.');
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(paise)) throw new MoneyError(`${label} is out of range`);
  return paise;
}

/** Legacy plain-number amounts are exact to two decimals in rupees. */
export function legacyRupeesToPaise(value: unknown): number {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number)) return 0;
  return Math.round(number * 100);
}

export function formatPaise(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function formatRupees(paise: number): string {
  return `₹${formatPaise(paise)}`;
}
