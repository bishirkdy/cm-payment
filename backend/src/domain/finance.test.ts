import {describe, expect, it} from 'vitest';
import {
  DEFAULT_CATEGORY_THRESHOLDS, FinanceError, allowanceBpsFor, baseCategoryFor, calculateFieldBill, commissionBpsFor,
  parsePercentToBps, percentBpsToText, validateFinanceConfig, validateThresholds, type FinanceConfig, type FieldBillInput,
} from './finance.js';

const config: FinanceConfig = {
  generalCommissionOneBps: 500,
  generalCommissionTwoBps: 800,
  generalAllowanceOneBps: 1000,
  generalAllowanceTwoBps: 1200,
  specialCommissions: [
    {specialId: 'S1', name: 'Tour', group: 'G1', percentBps: 200},
    {specialId: 'S2', name: 'Tour', group: 'G1', percentBps: 300},
    {specialId: 'S3', name: 'Special Two', group: 'G2', percentBps: 400},
  ],
};

function line(overrides: Partial<FieldBillInput['lines'][number]> = {}): FieldBillInput['lines'][number] {
  return {itemKey: 'I1:BK1', issueId: 'I1', bookLegacyId: 'BK1', number: '101', group: 'G1', period: 1,
    issueDate: '2026-01-01', deadlineDate: '2026-02-10', returnDate: '2026-02-10', collectionPaise: 1_000_000, ...overrides};
}

function input(overrides: Partial<FieldBillInput> = {}): FieldBillInput {
  return {billDate: '2026-02-10', periods: [1, 2], lines: [line()], config, thresholds: DEFAULT_CATEGORY_THRESHOLDS, ...overrides};
}

describe('Part 04 finance configuration', () => {
  it('parses percentages exactly without floating point and preserves duplicate Special names', () => {
    expect(parsePercentToBps('5.25')).toBe(525);
    expect(parsePercentToBps(10)).toBe(1000);
    expect(percentBpsToText(525)).toBe('5.25');
    expect(() => parsePercentToBps('100.01')).toThrow(FinanceError);
    expect(() => parsePercentToBps('-1')).toThrow(FinanceError);
    const validated = validateFinanceConfig(config);
    expect(validated.specialCommissions.filter(item => item.name === 'Tour').map(item => item.percentBps)).toEqual([200, 300]);
    expect(commissionBpsFor(validated, 'G1')).toBe(500);
    expect(allowanceBpsFor(validated, 'G2')).toBe(1200);
    expect(() => validateFinanceConfig({...config, specialCommissions: [config.specialCommissions[0], {...config.specialCommissions[0]}]})).toThrow('only appear once');
  });

  it('preserves legacy default Category thresholds and rejects non-descending thresholds', () => {
    expect(DEFAULT_CATEGORY_THRESHOLDS).toEqual({c1Paise: 10_000_000, c2Paise: 8_000_000, c3Paise: 6_000_000, c4Paise: 4_000_000, c5Paise: 3_500_000});
    expect(baseCategoryFor(10_000_001, 1, DEFAULT_CATEGORY_THRESHOLDS)).toBe('C1');
    expect(baseCategoryFor(8_000_001, 1, DEFAULT_CATEGORY_THRESHOLDS)).toBe('C2');
    expect(baseCategoryFor(6_000_001, 1, DEFAULT_CATEGORY_THRESHOLDS)).toBe('C3');
    expect(baseCategoryFor(4_000_001, 1, DEFAULT_CATEGORY_THRESHOLDS)).toBe('C4');
    expect(baseCategoryFor(3_500_001, 1, DEFAULT_CATEGORY_THRESHOLDS)).toBe('C5');
    expect(baseCategoryFor(3_500_000, 1, DEFAULT_CATEGORY_THRESHOLDS)).toBe('UN');
    expect(baseCategoryFor(7_000_000, 2, DEFAULT_CATEGORY_THRESHOLDS)).toBe('UN');
    expect(() => validateThresholds({...DEFAULT_CATEGORY_THRESHOLDS, c4Paise: 9_000_000})).toThrow('strictly descending');
    expect(() => validateThresholds({...DEFAULT_CATEGORY_THRESHOLDS, c1Paise: 0})).toThrow(FinanceError);
  });
});

describe('Part 04 Commission, Allowance and summary calculations', () => {
  it('calculates General and multiple Special Commissions independently per Group without duplicate calculation', () => {
    const result = calculateFieldBill(input({
      lines: [line({collectionPaise: 1_000_000}), line({itemKey: 'I2:BK2', issueId: 'I2', bookLegacyId: 'BK2', group: 'G2', period: 2,
        issueDate: '2026-01-01', deadlineDate: '2026-03-12', returnDate: '2026-02-01', collectionPaise: 500_000})],
      specialCollections: [{specialId: 'S1', group: 'G1', collectionPaise: 100_000}, {specialId: 'S2', group: 'G1', collectionPaise: 50_000},
        {specialId: 'S3', group: 'G2', collectionPaise: 100_000}],
    }));
    const g1 = result.groups[0];
    const g2 = result.groups[1];
    expect(g1.generalCollectionPaise).toBe(850_000);
    expect(g1.generalCommissionPaise).toBe(42_500);
    expect(g1.specialCommissions.map(item => item.commissionPaise)).toEqual([2000, 1500]);
    expect(g1.commissionPaise).toBe(46_000);
    expect(g1.netAfterCommissionPaise).toBe(954_000);
    expect(g1.allowancePaise).toBe(95_400);
    expect(g2.collectionPaise).toBe(500_000);
    expect(g2.generalCollectionPaise).toBe(400_000);
    expect(g2.generalCommissionPaise).toBe(32_000);
    expect(g2.specialCommissions[0].commissionPaise).toBe(4000);
    expect(g2.commissionPaise).toBe(36_000);
    expect(g2.allowancePaise).toBe(55_680);
    expect(result.totalCollectionPaise).toBe(1_500_000);
    expect(result.commissionPaise).toBe(82_000);
    expect(result.allowancePaise).toBe(151_080);
    expect(result.netAmountPaise).toBe(1_266_920);
    expect(() => calculateFieldBill(input({specialCollections: [{specialId: 'S1', group: 'G1', collectionPaise: 600_000},
      {specialId: 'S2', group: 'G1', collectionPaise: 500_000}]}))).toThrow('exceed');
    expect(() => calculateFieldBill(input({specialCollections: [{specialId: 'S1', group: 'G1', collectionPaise: 10},
      {specialId: 'S1', group: 'G1', collectionPaise: 20}]}))).toThrow('only be calculated once');
  });

  it('withholds Allowance only for overdue returned amounts and keeps Groups independent', () => {
    const result = calculateFieldBill(input({
      lines: [
        line({itemKey: 'T1', collectionPaise: 4_000_000, returnDate: '2026-02-10'}),
        line({itemKey: 'L1', issueId: 'I1', number: '102', collectionPaise: 1_000_000, returnDate: '2026-02-11'}),
        line({itemKey: 'T2', issueId: 'I2', group: 'G2', period: 2, issueDate: '2026-01-01', deadlineDate: '2026-03-12',
          returnDate: '2026-02-01', collectionPaise: 3_000_000}),
      ], billDate: '2026-02-11',
    }));
    const g1 = result.groups[0];
    const g2 = result.groups[1];
    expect(g1.calculatedAllowancePaise).toBe(380_000);
    expect(g1.overdueWithheldPaise).toBe(95_000);
    expect(g1.category.category).toBe('C5X');
    expect(g1.category.baseCategory).toBe('C5');
    expect(g1.category.reason).toContain('Overdue return: 102');
    expect(g1.deductionReasons[0]).toMatchObject({code: 'overdue', group: 'G1', amountPaise: 95_000});
    expect(g2.category.category).toBe('UN');
    expect(g2.allowancePaise).toBe(331_200);
    expect(result.totalOverdueWithheldPaise).toBe(95_000);
  });

  it('supports manual Allowance zero independently with a reason and preserves original calculated Allowance', () => {
    const result = calculateFieldBill(input({manualZero: {G1: {enabled: true, reason: 'Admin correction'}}}));
    expect(result.groups[0].calculatedAllowancePaise).toBe(95_000);
    expect(result.groups[0].allowancePaise).toBe(0);
    expect(result.groups[0].manualZeroWithheldPaise).toBe(95_000);
    expect(result.groups[0].netAfterAllowancePaise).toBe(950_000);
    expect(result.groups[0].deductionReasons).toContainEqual({code: 'manualZero', group: 'G1', reason: 'Admin correction', amountPaise: 95_000});
    expect(() => calculateFieldBill(input({manualZero: {G1: {enabled: true, reason: ' '}}}))).toThrow('Record a reason');
  });

  it('applies Debt-related full Allowance deduction when Cash Receipt is zero and caps combined deductions', () => {
    const result = calculateFieldBill(input({
      lines: [line({group: 'G1', period: 1, collectionPaise: 500_000}), line({itemKey: 'I2:BK2', issueId: 'I2', bookLegacyId: 'BK2',
        group: 'G2', period: 2, issueDate: '2026-01-01', deadlineDate: '2026-03-12', returnDate: '2026-02-01', collectionPaise: 500_000})],
      manualCashReceiptPaise: 0,
    }));
    expect(result.autoDebtDeductionApplied).toBe(true);
    expect(result.groups.map(group => group.allowancePaise)).toEqual([0, 0]);
    expect(result.groups.map(group => group.debtWithheldPaise)).toEqual([47_500, 55_200]);
    expect(result.totalDebtWithheldPaise).toBe(102_700);
    expect(result.totalOverdueWithheldPaise).toBe(0);
    expect(result.allowancePaise).toBe(0);
    expect(result.netAmountPaise).toBe(1_000_000 - 25_000 - 40_000);
    expect(result.cashReceiptPaise).toBe(0);
    expect(result.expectedCashReceiptPaise).toBe(935_000);
    expect(result.newDebtPaise).toBe(935_000);
    expect(result.debtPaidComponentPaise).toBe(102_700);
    expect(result.balancePaidPaise).toBe(102_700);
    expect(result.balanceDuePaise).toBe(935_000);
    expect(result.deductions.every(item => item.code === 'debt')).toBe(true);
    const manualZero = calculateFieldBill(input({
      lines: [line({group: 'G1', period: 1, collectionPaise: 500_000}), line({itemKey: 'I2:BK2', issueId: 'I2', bookLegacyId: 'BK2',
        group: 'G2', period: 2, issueDate: '2026-01-01', deadlineDate: '2026-03-12', returnDate: '2026-02-01', collectionPaise: 500_000})],
      manualCashReceiptPaise: 0, manualZero: {G1: {enabled: true, reason: 'Manual'}}}));
    expect(manualZero.groups[0].deductionReasons.map(item => item.code)).toEqual(['manualZero']);
    expect(manualZero.groups[1].deductionReasons.map(item => item.code)).toEqual(['debt']);
    expect(manualZero.totalManualZeroWithheldPaise + manualZero.totalDebtWithheldPaise).toBe(manualZero.calculatedAllowancePaise);
  });

  it('keeps the summary order fields and calculates expected, manual and zero Cash Receipt without inventing cash', () => {
    const auto = calculateFieldBill(input({bankPaise: 100_000, previousAdvancePaise: 50_000, previousBalancePaise: 25_000}));
    expect(auto.netAmountPaise).toBe(855_000);
    expect(auto.expectedCashReceiptPaise).toBe(730_000);
    expect(auto.cashReceiptPaise).toBe(730_000);
    expect(auto.advanceDuePaise).toBe(50_000);
    expect(auto.balanceDuePaise).toBe(0);
    expect(auto.previousBalancePaidPaise).toBe(25_000);
    expect(auto.advancePaidPaise).toBe(0);
    const advance = calculateFieldBill(input({bankPaise: 100_000, previousAdvancePaise: 100_000, manualCashReceiptPaise: 900_000}));
    expect(advance.balanceDuePaise).toBe(0);
    expect(advance.advancePaidPaise).toBe(245_000);
    expect(advance.closingAdvancePaise).toBe(245_000);
    const unpaid = calculateFieldBill(input({bankPaise: 100_000, manualCashReceiptPaise: 100_000}));
    expect(unpaid.newDebtPaise).toBe(750_000);
    expect(unpaid.balanceDuePaise).toBe(750_000);
    const zeroCash = calculateFieldBill(input({bankPaise: 950_000, manualCashReceiptPaise: 0}));
    expect(zeroCash.cashReceiptPaise).toBe(0);
    expect(zeroCash.newDebtPaise).toBe(0);
    expect(zeroCash.autoDebtDeductionApplied).toBe(false);
  });
});

describe('Part 04 Category, cumulative timely Collection and X rules', () => {
  const thresholds = {c1Paise: 5_000_000, c2Paise: 4_000_000, c3Paise: 3_000_000, c4Paise: 2_000_000, c5Paise: 1_000_000};

  it('uses cumulative timely collections across Bills for the same Issue and includes final-deadline-day Returns', () => {
    const prior = calculateFieldBill(input({thresholds, lines: [line({itemKey: 'K1', collectionPaise: 5_000_000, returnDate: '2026-02-09'})]}));
    expect(prior.groups[0].category.baseCategory).toBe('C2');
    const second = calculateFieldBill(input({thresholds, billDate: '2026-02-10',
      lines: [line({itemKey: 'K2', collectionPaise: 200_000, returnDate: '2026-02-10'})],
      priorTimely: [{issueId: 'I1', group: 'G1', period: 1, amountPaise: 5_000_000}]}));
    expect(second.groups[0].category.baseCategory).toBe('C1');
    expect(second.groups[0].category.category).toBe('C1');
    expect(second.groups[0].category.timelyCumulativePaise).toBe(5_200_000);
    expect(second.groups[0].category.chains).toEqual([{issueId: 'I1', period: 1, timelyPaise: 5_200_000, baseCategory: 'C1'}]);
    expect(second.groups[0].category.reason).toBe('Eligible');
  });

  it('does not promote base Category using late Collections and does not mix unrelated Issues or Groups', () => {
    const result = calculateFieldBill(input({thresholds, billDate: '2026-02-11',
      lines: [line({itemKey: 'K1', collectionPaise: 3_000_000, returnDate: '2026-02-01'}),
        line({itemKey: 'K2', issueId: 'I1', collectionPaise: 3_000_000, returnDate: '2026-02-11'}),
        line({itemKey: 'K3', issueId: 'I2', collectionPaise: 4_200_000, returnDate: '2026-02-01'}),
        line({itemKey: 'K4', issueId: 'I3', group: 'G2', period: 2, deadlineDate: '2026-03-12', returnDate: '2026-02-01', collectionPaise: 6_000_000})],
    }));
    const g1 = result.groups[0];
    expect(g1.category.chains).toEqual([
      {issueId: 'I1', timelyPaise: 3_000_000, baseCategory: 'C4', period: 1},
      {issueId: 'I2', timelyPaise: 4_200_000, baseCategory: 'C2', period: 1},
    ]);
    expect(g1.category.baseCategory).toBe('C2');
    expect(g1.category.category).toBe('C2X');
    expect(g1.category.timelyCumulativePaise).toBe(7_200_000);
    expect(g1.category.lateCollectionPaise).toBe(3_000_000);
    expect(result.groups[1].category.baseCategory).toBe('C4');
    expect(result.groups[1].category.lateCollectionPaise).toBe(0);
  });

  it('preserves UN base and applies X for overdue outstanding books from previous Urgent Issues', () => {
    const result = calculateFieldBill(input({thresholds, billDate: '2026-04-01',
      lines: [line({collectionPaise: 500_000, returnDate: '2026-02-01'})],
      outstandingOverdue: [{issueId: 'URGENT-OLD', itemKey: 'U:K9', number: 'K9', group: 'G1', period: 1, deadlineDate: '2026-02-10'}],
    }));
    expect(result.groups[0].category).toMatchObject({baseCategory: 'UN', category: 'UNX', xClassification: true});
    expect(result.groups[0].category.reason).toContain('Outstanding overdue book: K9');
    const clean = calculateFieldBill(input({thresholds, billDate: '2026-03-01',
      lines: [line({collectionPaise: 500_000, returnDate: '2026-02-01'})],
      outstandingOverdue: [{issueId: 'OLD-2', itemKey: 'U:K8', number: 'K8', group: 'G1', period: 1, deadlineDate: '2026-04-10'}],
    }));
    expect(clean.groups[0].category.baseCategory).toBe('UN');
    expect(clean.groups[0].category.category).toBe('UN');
  });

  it('recalculates overdue status and X classification when the authorized Bill Date changes', () => {
    const base = input({billDate: '2026-02-09', thresholds, lines: [line({collectionPaise: 0, returnDate: null})], manualCashReceiptPaise: null});
    base.lines.push(line({itemKey: 'I1:BK2', bookLegacyId: 'BK2', number: '102', collectionPaise: 3_500_000, returnDate: '2026-02-10'}));
    const timely = calculateFieldBill(base);
    expect(timely.groups[0].category.baseCategory).toBe('C3');
    expect(timely.groups[0].category.category).toBe('C3');
    expect(timely.groups[0].overdueWithheldPaise).toBe(0);
    const later = calculateFieldBill({...base, billDate: '2026-02-11'});
    expect(later.groups[0].category.xClassification).toBe(true);
    expect(later.groups[0].category.category).toBe('C3X');
    expect(later.groups[0].category.baseCategory).toBe('C3');
    expect(later.groups[0].allowancePaise).toBe(332_500);
  });

  it('rejects outstanding books with invented Collections, duplicate lines, wrong Group/Period and missing Periods', () => {
    const noReturn = input(); noReturn.lines[0].returnDate = null;
    expect(() => calculateFieldBill(noReturn)).toThrow('Do not invent Collection');
    expect(() => calculateFieldBill(input({lines: [line(), line()]}))).toThrow('more than once');
    expect(() => calculateFieldBill(input({lines: [line({group: 'G1', period: 2})]}))).toThrow('does not belong');
    expect(() => calculateFieldBill(input({periods: [2], lines: [line()]}))).toThrow('not configured');
    expect(() => calculateFieldBill(input({periods: [], lines: [line()]}))).toThrow('Configure Period');
  });
});
