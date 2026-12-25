import {parseRupeesToPaise} from './money.js';

export function digitalError(status: number, code: string, message: string) {
  return Object.assign(Error(message), {status, code});
}

export function customerIdentity(name: string, mobile: string): string {
  const clean = (value: string) => value.trim().toLocaleLowerCase('en-IN').replace(/\s+/g, ' ');
  if (!clean(name) || !clean(mobile)) throw digitalError(400, 'CUSTOMER_REQUIRED', 'Customer name and mobile number are required.');
  return `${clean(name)}|${mobile.replace(/\D/g, '') || clean(mobile)}`;
}

export function bookRange(type: string, firstBookNo: number, count: number, firstLeaf: number, leavesPerBook: number) {
  if (!type.trim() || ![firstBookNo, count, firstLeaf, leavesPerBook].every(n => Number.isSafeInteger(n) && n > 0)
    || count > 1000 || leavesPerBook > 10000 || !Number.isSafeInteger(firstBookNo + count - 1)
    || !Number.isSafeInteger(firstLeaf + count * leavesPerBook - 1))
    throw digitalError(400, 'INVALID_BOOK_RANGE', 'Enter a Book type, positive book numbers and valid leaf ranges.');
  return Array.from({length: count}, (_, index) => ({bookNo: String(firstBookNo + index),
    firstLeaf: firstLeaf + index * leavesPerBook, lastLeaf: firstLeaf + (index + 1) * leavesPerBook - 1}));
}

export function receiptAmounts(input: {cash: string; bank: string; purposes: Array<{purposeId: string; amount?: string}>}) {
  const cashPaise = parseRupeesToPaise(input.cash, 'Cash');
  const bankPaise = parseRupeesToPaise(input.bank, 'Bank');
  const totalPaise = cashPaise + bankPaise;
  if (!Number.isSafeInteger(totalPaise) || totalPaise <= 0) throw digitalError(400, 'INVALID_AMOUNT', 'Enter a positive Cash or Bank Payment.');
  if (!input.purposes.length || new Set(input.purposes.map(row => row.purposeId)).size !== input.purposes.length)
    throw digitalError(400, 'INVALID_PURPOSE', 'Select each Purpose once.');
  const allocations = input.purposes.map(row => row.amount === undefined ? null : parseRupeesToPaise(row.amount, 'Purpose amount'));
  if (allocations.some(value => value === null) && input.purposes.length !== 1)
    throw digitalError(400, 'INVALID_PURPOSE', 'Enter amounts for each selected Purpose.');
  const amounts = allocations.map(value => value ?? totalPaise);
  if (amounts.reduce((sum, value) => sum + value, 0) > totalPaise)
    throw digitalError(400, 'INVALID_PURPOSE', 'Purpose amounts cannot exceed the Receipt total.');
  return {cashPaise, bankPaise, totalPaise, amounts};
}
