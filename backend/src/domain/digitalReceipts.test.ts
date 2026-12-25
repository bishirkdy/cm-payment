import {describe, expect, it} from 'vitest';
import {bookRange, customerIdentity, receiptAmounts} from './digitalReceipts.js';

describe('Part 07 Digital Payment rules', () => {
  it('generates non-overlapping consecutive book and leaf ranges', () => {
    expect(bookRange('MB', 10, 2, 101, 5)).toEqual([
      {bookNo: '10', firstLeaf: 101, lastLeaf: 105}, {bookNo: '11', firstLeaf: 106, lastLeaf: 110},
    ]);
    expect(() => bookRange('MB', 10, 1001, 1, 5)).toThrow('valid leaf ranges');
  });
  it('keeps exact Cash and Bank amounts and prevents Purpose over-allocation', () => {
    expect(receiptAmounts({cash: '1.25', bank: '2.50', purposes: [{purposeId: 'A'}]})).toMatchObject({cashPaise: 125, bankPaise: 250, totalPaise: 375, amounts: [375]});
    expect(() => receiptAmounts({cash: '1', bank: '0', purposes: [{purposeId: 'A', amount: '1'}, {purposeId: 'B', amount: '1'}]})).toThrow('exceed');
    expect(() => receiptAmounts({cash: '0', bank: '0', purposes: [{purposeId: 'A'}]})).toThrow('positive');
    expect(() => receiptAmounts({cash: '1.999', bank: '0', purposes: [{purposeId: 'A'}]})).toThrow();
  });
  it('recognizes a Customer independently of the paying Profile', () => {
    expect(customerIdentity(' A  Name ', ' 987-654 ')).toBe('a name|987654');
  });
});
