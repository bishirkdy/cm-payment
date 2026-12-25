import {describe, expect, it} from 'vitest';
import {ObjectId} from 'mongodb';
import {DEFAULT_CATEGORY_THRESHOLDS} from '../domain/finance.js';
import {normalizePart04State, type Part04BillRef, type Part04IssueRef, type Part04ProfileRef} from './part04.js';

function profile(id: string, periods: number[], salary: Record<string, unknown>): Part04ProfileRef {
  return {
    _id: new ObjectId(), legacyId: id, periods,
    legacyDataJson: JSON.stringify({id, periods, subData: {salary}}),
  };
}

function settlement(g1Allowance = '900', g1AllowancePercent = '10') {
  return {
    general: [
      {group: 'G1', active: true, collection: '10000', commissionPercent: '10', commission: '1000',
        net: '9000', allowancePercent: g1AllowancePercent, allowance: g1Allowance, final: String(9000 - Number(g1Allowance))},
      {group: 'G2', active: false, collection: '0', commissionPercent: '0', commission: '0',
        net: '0', allowancePercent: '0', allowance: '0', final: '0'},
    ],
    custom: [],
  };
}

function summary(overrides: Record<string, unknown> = {}) {
  return {
    total: 10000, commission: 1000, allowance: 900, net: 8100, bank: 0, advance: 0, balance: 0,
    advanceDue: 0, balanceDue: 0, payable: 8100, expected: 8100, received: 8100, advancePaid: 0,
    balancePaid: 0, previousBalancePaid: 0, newDebt: 0, autoDeducted: 0, deductTotal: 0,
    deductionReason: '', closingAdvance: 0, closingBalance: 0, ...overrides,
  };
}

function rawBill(id: string, raw: Record<string, unknown>, source: {bookId: string; batchId: string; issueDate: string; dueDate: string}) {
  return {
    id, billType: 'Field', billNo: '1', date: '10/02/2026', profileId: 'P-1', profileName: 'Legacy Profile',
    lines: [{before: {issueSnapshot: {batchId: source.batchId, group: 'G1', period: 1,
      issueDate: source.issueDate, dueDate: source.dueDate}}, bookId: source.bookId, number: '101', amount: 10000, group: 'G1'}],
    commissionSettlement: settlement(), summary: summary(),
    categoryFacts: {groupRuleV2: true, allocated: [10, 0], zero: [false, false], remaining: 0,
      remainingBookIds: [], remainingBooks: []},
    extension: 0, periods: [1], ...raw,
  };
}

function bill(id: string, raw: Record<string, unknown>, status = ''): Part04BillRef {
  return {_id: new ObjectId(), legacyId: id, profileLegacyId: 'P-1', billNo: '1', date: '10/02/2026',
    dateIso: '2026-02-10', billType: 'Field', status, rawJson: JSON.stringify(raw)};
}

function issue(id: string, bookId: string, batchId: string): Part04IssueRef {
  return {_id: new ObjectId(), legacyId: id, profileLegacyId: 'P-1', issueDate: '2026-01-01',
    rawJson: JSON.stringify({id, profileId: 'P-1', date: '2026-01-01', books: [{id: bookId, issueSnapshot: {batchId}}]}),
    books: [{itemKey: bookId, bookLegacyId: bookId, number: '101', group: 'G1', period: 1,
      issueDate: '2026-01-01', deadlineDate: '2026-02-10'}]};
}

const salary = {generalCommissionOne: '10', generalAllowanceOne: '10'};

describe('Part 04 legacy migration preparation', () => {
  it('seeds finance configuration, duplicate Special Commission names and Period-specific Group defaults', () => {
    const both = profile('P-1', [1, 2], {
      generalCommissionOne: '10', generalAllowanceOne: '5.5',
      customCommissionPlans: [
        {name: 'Tour', percent: '2.5', group: 'G2'},
        {name: 'Tour', percent: '1.25'},
      ],
    });
    const twoOnly = profile('P-2', [2], {generalCommissionOne: '7', generalAllowanceOne: '3'});
    const result = normalizePart04State({profiles: [both, twoOnly], bills: [], bookIssues: []});
    expect(result.categoryThresholdConfigs).toHaveLength(1);
    expect(result.categoryThresholdConfigs[0]).toMatchObject({key: 'default', version: 0, thresholds: DEFAULT_CATEGORY_THRESHOLDS});
    const first = result.profileFinanceConfigs.find(item => item.profileLegacyId === 'P-1')!;
    expect(first).toMatchObject({generalCommissionOneBps: 1000, generalAllowanceOneBps: 550,
      generalCommissionTwoBps: 0, generalAllowanceTwoBps: 0});
    expect(first.specialCommissions).toEqual([
      {specialId: 'legacy-1', name: 'Tour', group: 'G2', percentBps: 250},
      {specialId: 'legacy-2', name: 'Tour', group: 'G1', percentBps: 125},
    ]);
    const second = result.profileFinanceConfigs.find(item => item.profileLegacyId === 'P-2')!;
    expect(second).toMatchObject({generalCommissionOneBps: 700, generalAllowanceOneBps: 300,
      generalCommissionTwoBps: 700, generalAllowanceTwoBps: 300});
  });

  it('seeds a completed legacy Field Bill with linked historical Issue, stored settlement and Category history', () => {
    const p = profile('P-1', [1], salary);
    const issueDoc = issue('BI-1', 'BK-1', 'BATCH-1');
    const raw = rawBill('BL-1', {}, {bookId: 'BK-1', batchId: 'BATCH-1', issueDate: '2026-01-01', dueDate: '2026-02-10'});
    const result = normalizePart04State({profiles: [p], bills: [bill('BL-1', raw)], bookIssues: [issueDoc]});
    expect(result.skippedBills).toEqual([]);
    expect(result.pendingBillsExcluded).toBe(0);
    expect(result.fieldBillFinancials).toHaveLength(1);
    const financial = result.fieldBillFinancials[0];
    expect(financial).toMatchObject({billId: expect.any(ObjectId), billLegacyId: 'BL-1', status: 'Completed',
      operationId: 'legacy-finance:BL-1', billDate: '2026-02-10', currentVersion: 1});
    const calculation = (financial.versions as any[])[0].calculation;
    expect(calculation.groups[0]).toMatchObject({group: 'G1', active: true, collectionPaise: 1_000_000,
      commissionPaise: 100_000, allowancePaise: 90_000, calculatedAllowancePaise: 90_000,
      overdueWithheldPaise: 0, manualZeroWithheldPaise: 0, debtWithheldPaise: 0,
      netAfterCommissionPaise: 900_000, netAfterAllowancePaise: 810_000});
    expect(calculation.groups[0].category).toMatchObject({baseCategory: 'UN', category: 'UN', xClassification: false});
    expect(calculation).toMatchObject({totalCollectionPaise: 1_000_000, commissionPaise: 100_000,
      allowancePaise: 90_000, netAmountPaise: 810_000, cashReceiptPaise: 810_000,
      expectedCashReceiptPaise: 810_000, newDebtPaise: 0, autoDebtDeductionApplied: false});
    const snapshot = (financial.versions as any[])[0];
    expect(snapshot.input.lines[0].issueId).toBe(String(issueDoc._id));
    expect(snapshot.input.lines[0]).toMatchObject({deadlineDate: '2026-02-10', returnDate: '2026-02-10'});
    expect(result.categoryHistories).toHaveLength(1);
    expect(result.categoryHistories[0]).toMatchObject({billId: financial.billId, financialId: financial._id,
      group: 'G1', baseCategory: 'UN', category: 'UN', xClassification: false, revision: 1});
  });

  it('preserves stored overdue, manual-zero and shortage Allowance deductions instead of recomputing them', () => {
    const p = profile('P-1', [1], salary);
    const issueDoc = issue('BI-1', 'BK-1', 'BATCH-1');
    const overdueRaw = rawBill('BL-OD', {
      date: '11/02/2026',
      commissionSettlement: settlement('0', '10'),
      summary: summary({allowance: 0, net: 9000, payable: 9000, expected: 9000, received: 9000, closingAdvance: 0}),
    }, {bookId: 'BK-1', batchId: 'BATCH-1', issueDate: '2026-01-01', dueDate: '2026-02-10'});
    const overdue = bill('BL-OD', overdueRaw, '');
    overdue.date = '11/02/2026';
    overdue.dateIso = '2026-02-11';
    const manualRaw = rawBill('BL-MZ', {
      commissionSettlement: settlement('0', '0'),
      summary: summary({allowance: 0, net: 9000, payable: 9000, expected: 9000, received: 9000, closingAdvance: 0}),
      categoryFacts: {groupRuleV2: true, allocated: [10, 0], zero: [true, false], remaining: 0, remainingBookIds: [], remainingBooks: []},
    }, {bookId: 'BK-1', batchId: 'BATCH-1', issueDate: '2026-01-01', dueDate: '2026-02-10'});
    const manual = bill('BL-MZ', manualRaw);
    const debtRaw = rawBill('BL-DEBT', {
      commissionSettlement: settlement('0', '0'),
      summary: summary({allowance: 0, net: 9000, payable: 8100, expected: 8100, received: 8000, closingAdvance: 0}),
      categoryFacts: {groupRuleV2: true, allocated: [10, 0], zero: [true, true], remaining: 0, remainingBookIds: [], remainingBooks: []},
    }, {bookId: 'BK-1', batchId: 'BATCH-1', issueDate: '2026-01-01', dueDate: '2026-02-10'});
    const debt = bill('BL-DEBT', debtRaw);
    const result = normalizePart04State({profiles: [p], bills: [overdue, manual, debt], bookIssues: [issueDoc]});
    const find = (id: string) => {
      const doc = result.fieldBillFinancials.find(item => item.billLegacyId === id)!;
      return (doc.versions as any[])[0].calculation;
    };
    const od = find('BL-OD');
    expect(od.groups[0]).toMatchObject({calculatedAllowancePaise: 0, overdueWithheldPaise: 90_000,
      allowancePaise: 0, manualZeroWithheldPaise: 0, debtWithheldPaise: 0});
    expect(od.groups[0].category).toMatchObject({category: 'UNX', xClassification: true});
    expect(od).toMatchObject({allowancePaise: 0, netAmountPaise: 900_000, autoDebtDeductionApplied: false});
    const mz = find('BL-MZ');
    expect(mz.groups[0]).toMatchObject({calculatedAllowancePaise: 90_000, allowancePaise: 0,
      manualZeroWithheldPaise: 90_000, debtWithheldPaise: 0, overdueWithheldPaise: 0});
    expect(mz.groups[0].deductionReasons.map((item: {code: string}) => item.code)).toEqual(['manualZero']);
    expect(mz).toMatchObject({totalManualZeroWithheldPaise: 90_000, totalDebtWithheldPaise: 0});
    const db = find('BL-DEBT');
    expect(db.autoDebtDeductionApplied).toBe(true);
    expect(db.groups[0]).toMatchObject({calculatedAllowancePaise: 90_000, allowancePaise: 0,
      manualZeroWithheldPaise: 0, debtWithheldPaise: 90_000});
    expect(db).toMatchObject({cashReceiptPaise: 800_000, totalDebtWithheldPaise: 90_000,
      totalManualZeroWithheldPaise: 0, newDebtPaise: 0});
  });

  it('excludes Pending, archived, non-Field, unknown-profile and invalid-date Bills without inventing history', () => {
    const p = profile('P-1', [1], salary);
    const raw = rawBill('BL-1', {}, {bookId: 'BK-1', batchId: 'BATCH-1', issueDate: '2026-01-01', dueDate: '2026-02-10'});
    const pending = bill('BL-PENDING', raw, 'Pending');
    const archived = bill('BL-ARCHIVED', raw);
    archived.archived = true;
    const nonField = bill('BL-NONFIELD', raw);
    nonField.billType = 'Non Field';
    const unknown = bill('BL-UNKNOWN', raw);
    unknown.profileLegacyId = 'NO-PROFILE';
    const invalid = bill('BL-INVALID', {...raw, date: undefined});
    invalid.date = 'not-a-date';
    invalid.dateIso = null;
    const result = normalizePart04State({profiles: [p], bills: [pending, archived, nonField, unknown, invalid], bookIssues: []});
    expect(result.fieldBillFinancials).toEqual([]);
    expect(result.categoryHistories).toEqual([]);
    expect(result.pendingBillsExcluded).toBe(1);
    expect(result.skippedBills).toEqual([
      {billLegacyId: 'BL-UNKNOWN', reason: 'Profile not found'},
      {billLegacyId: 'BL-INVALID', reason: 'Invalid Bill Date'},
    ]);
  });
});
