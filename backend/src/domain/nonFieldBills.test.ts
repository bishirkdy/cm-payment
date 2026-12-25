import {describe, expect, it} from 'vitest';
import {normalizeNonFieldLines, summarizeNonFieldLines} from './nonFieldBills.js';

describe('Part 06 Non-Field Bill rules', () => {
  it('rejects duplicates, negative amounts, non-collected amounts and partial leaves', () => {
    expect(() => normalizeNonFieldLines([{bookLegacyId: 'B1', status: 'Collected', amountPaise: 100}, {bookLegacyId: 'B1', status: 'Collected', amountPaise: 100}])).toThrow(/more than once/);
    expect(() => normalizeNonFieldLines([{bookLegacyId: 'B1', status: 'Non Collected', amountPaise: 100}])).toThrow(/zero amount/);
    expect(() => normalizeNonFieldLines([{bookLegacyId: 'B1', status: 'Collected', amountPaise: 0}])).toThrow(/positive amount/);
    expect(() => normalizeNonFieldLines([{bookLegacyId: 'B1', status: 'Partial', amountPaise: 100, leaves: []}])).toThrow(/leaf numbers/);
    expect(() => normalizeNonFieldLines([{bookLegacyId: 'B1', status: 'Collected', amountPaise: 100, leaves: [1]}])).toThrow(/Partial books/);
  });

  it('keeps Non-Field totals without Field commission/allowance/advance/debt logic', () => {
    const lines = normalizeNonFieldLines([
      {bookLegacyId: 'B1', status: 'Collected', amountPaise: 2500},
      {bookLegacyId: 'B2', status: 'Partial', amountPaise: 1200, leaves: [1, 2, 2]},
      {bookLegacyId: 'B3', status: 'Non Collected', amountPaise: 0},
      {bookLegacyId: 'B4', status: 'Lost', amountPaise: 500, lostReason: 'Missing'},
    ]);
    const sum = summarizeNonFieldLines(lines);
    expect(sum.totalPaise).toBe(4200);
    expect(sum).toMatchObject({commissionPaise: 0, allowancePaise: 0, previousAdvancePaise: 0, balancePaise: 0, cashReceiptPaise: 0, newDebtPaise: 0});
  });
});
