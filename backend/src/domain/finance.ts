import {validIsoDate, daysBetween} from './dates.js';

export type FinanceGroup = 'G1' | 'G2';
export type FinancePeriod = 1 | 2;
export type BaseCategory = 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'UN';

export const FINANCE_RULE_VERSION = 1;
export const FINANCE_GROUPS: FinanceGroup[] = ['G1', 'G2'];
export const DEFAULT_CATEGORY_THRESHOLDS = {
  c1Paise: 10_000_000,
  c2Paise: 8_000_000,
  c3Paise: 6_000_000,
  c4Paise: 4_000_000,
  c5Paise: 3_500_000,
} as const;

const CATEGORY_RANK: Record<BaseCategory, number> = {C1: 5, C2: 4, C3: 3, C4: 2, C5: 1, UN: 0};

export interface SpecialCommissionConfig {
  specialId: string;
  name: string;
  group: FinanceGroup;
  percentBps: number;
}

export interface FinanceConfig {
  generalCommissionOneBps: number;
  generalCommissionTwoBps: number;
  generalAllowanceOneBps: number;
  generalAllowanceTwoBps: number;
  specialCommissions: SpecialCommissionConfig[];
}

export interface CategoryThresholds {
  c1Paise: number;
  c2Paise: number;
  c3Paise: number;
  c4Paise: number;
  c5Paise: number;
}

export interface FieldBillLineInput {
  itemKey: string;
  issueId: string;
  bookLegacyId?: string;
  number?: string;
  group: FinanceGroup;
  period: FinancePeriod;
  issueDate: string;
  deadlineDate: string;
  returnDate: string | null;
  collectionPaise: number;
}

export interface SpecialCollectionInput {
  specialId: string;
  group: FinanceGroup;
  collectionPaise: number;
}

export interface ManualZeroInput {
  enabled: boolean;
  reason?: string;
}

export interface OutstandingOverdueInput {
  issueId: string;
  itemKey: string;
  number?: string;
  group: FinanceGroup | null;
  period: FinancePeriod | null;
  deadlineDate: string | null;
}

export interface PriorTimelyInput {
  issueId: string;
  group: FinanceGroup;
  period: FinancePeriod;
  amountPaise: number;
}

export interface FieldBillInput {
  billDate: string;
  periods: FinancePeriod[];
  lines: FieldBillLineInput[];
  specialCollections?: SpecialCollectionInput[];
  manualCashReceiptPaise?: number | null;
  manualZero?: Partial<Record<FinanceGroup, ManualZeroInput>>;
  bankPaise?: number;
  previousAdvancePaise?: number;
  previousBalancePaise?: number;
  outstandingOverdue?: OutstandingOverdueInput[];
  priorTimely?: PriorTimelyInput[];
  config: FinanceConfig;
  thresholds: CategoryThresholds;
}

export interface DeductionReason {
  code: 'overdue' | 'manualZero' | 'debt';
  group: FinanceGroup;
  reason: string;
  amountPaise: number;
}

export interface CategoryResult {
  group: FinanceGroup;
  period: FinancePeriod;
  active: boolean;
  baseCategory: BaseCategory;
  category: string;
  xClassification: boolean;
  reason: string;
  timelyCumulativePaise: number;
  lateCollectionPaise: number;
  chains: Array<{issueId: string; period: FinancePeriod; timelyPaise: number; baseCategory: BaseCategory}>;
}

export interface SpecialCommissionResult extends SpecialCommissionConfig {
  collectionPaise: number;
  commissionPaise: number;
  netPaise: number;
}

export interface GeneralGroupResult {
  group: FinanceGroup;
  period: FinancePeriod;
  active: boolean;
  collectionPaise: number;
  specialCollectionPaise: number;
  generalCollectionPaise: number;
  generalCommissionPercentBps: number;
  generalCommissionPaise: number;
  specialCommissions: SpecialCommissionResult[];
  commissionPaise: number;
  netAfterCommissionPaise: number;
  generalAllowancePercentBps: number;
  calculatedAllowancePaise: number;
  overdueWithheldPaise: number;
  manualZeroWithheldPaise: number;
  debtWithheldPaise: number;
  allowancePaise: number;
  netAfterAllowancePaise: number;
  lateCollectionPaise: number;
  category: CategoryResult;
  deductionReasons: DeductionReason[];
}

export interface FieldBillCalculation {
  ruleVersion: number;
  billDate: string;
  periods: FinancePeriod[];
  groups: GeneralGroupResult[];
  totalCollectionPaise: number;
  commissionPaise: number;
  calculatedAllowancePaise: number;
  allowancePaise: number;
  netAmountPaise: number;
  bankAmountPaise: number;
  advanceDuePaise: number;
  balanceDuePaise: number;
  expectedCashReceiptPaise: number;
  cashReceiptPaise: number;
  advancePaidPaise: number;
  balancePaidPaise: number;
  previousBalancePaidPaise: number;
  debtPaidComponentPaise: number;
  newDebtPaise: number;
  closingAdvancePaise: number;
  closingBalancePaise: number;
  manualCashOverrideApplied: boolean;
  autoDebtDeductionApplied: boolean;
  deductions: DeductionReason[];
  totalOverdueWithheldPaise: number;
  totalDebtWithheldPaise: number;
  totalManualZeroWithheldPaise: number;
  configSnapshot: FinanceConfig;
  thresholdSnapshot: CategoryThresholds;
  lineCount: number;
}

export class FinanceError extends Error {
  code: string;
  status: number;
  details: unknown;
  constructor(code: string, message: string, status = 400, details: unknown = null) {
    super(message);
    this.name = 'FinanceError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function parsePercentToBps(value: unknown, label = 'Percentage'): number {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(text)) throw new FinanceError('INVALID_PERCENTAGE', `${label} must be 0 to 100 with at most two decimals.`);
  const [whole, fraction = ''] = text.split('.');
  const bps = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(bps) || bps > 10000) throw new FinanceError('INVALID_PERCENTAGE', `${label} must be between 0 and 100.`);
  return bps;
}

export function percentBpsToText(bps: number): string {
  const value = Math.max(0, Math.round(Number(bps) || 0));
  const whole = Math.floor(value / 100);
  const fraction = value % 100;
  return fraction ? `${whole}.${String(fraction).padStart(2, '0')}` : String(whole);
}

function requirePaise(value: unknown, label: string): number {
  const number = Number(value ?? 0);
  if (!Number.isSafeInteger(number) || number < 0) throw new FinanceError('INVALID_AMOUNT', `${label} must be a non-negative integer amount in paise.`);
  return number;
}

function requireBps(value: unknown, label: string): number {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0 || number > 10000) throw new FinanceError('INVALID_PERCENTAGE', `${label} is not a valid percentage.`);
  return number;
}

function groupPeriod(group: FinanceGroup): FinancePeriod {
  return group === 'G1' ? 1 : 2;
}

export function commissionBpsFor(config: FinanceConfig, group: FinanceGroup): number {
  return group === 'G1' ? config.generalCommissionOneBps : config.generalCommissionTwoBps;
}

export function allowanceBpsFor(config: FinanceConfig, group: FinanceGroup): number {
  return group === 'G1' ? config.generalAllowanceOneBps : config.generalAllowanceTwoBps;
}

export function baseCategoryFor(totalPaise: number, period: FinancePeriod, thresholds: CategoryThresholds): BaseCategory {
  if (totalPaise > thresholds.c1Paise * period) return 'C1';
  if (totalPaise > thresholds.c2Paise * period) return 'C2';
  if (totalPaise > thresholds.c3Paise * period) return 'C3';
  if (totalPaise > thresholds.c4Paise * period) return 'C4';
  if (totalPaise > thresholds.c5Paise * period) return 'C5';
  return 'UN';
}

function higherCategory(left: BaseCategory, right: BaseCategory): BaseCategory {
  return CATEGORY_RANK[right] > CATEGORY_RANK[left] ? right : left;
}

function validateGroup(value: unknown, label: string): FinanceGroup {
  if (value === 'G1' || value === 'G2') return value;
  throw new FinanceError('INVALID_GROUP', `${label} must be G1 or G2.`);
}

function validatePeriod(value: unknown, label: string): FinancePeriod {
  if (value === 1 || value === 2) return value;
  throw new FinanceError('INVALID_PERIOD', `${label} must be Period One or Period Two.`);
}

export function validateFinanceConfig(config: FinanceConfig): FinanceConfig {
  const specials = Array.isArray(config.specialCommissions) ? config.specialCommissions : [];
  const seen = new Set<string>();
  return {
    generalCommissionOneBps: requireBps(config.generalCommissionOneBps, 'General Commission One'),
    generalCommissionTwoBps: requireBps(config.generalCommissionTwoBps, 'General Commission Two'),
    generalAllowanceOneBps: requireBps(config.generalAllowanceOneBps, 'General Allowance One'),
    generalAllowanceTwoBps: requireBps(config.generalAllowanceTwoBps, 'General Allowance Two'),
    specialCommissions: specials.map(item => {
      const specialId = String(item.specialId ?? '').trim();
      const name = String(item.name ?? '').trim();
      if (!specialId || !name) throw new FinanceError('INVALID_SPECIAL_COMMISSION', 'Every Special Commission needs an ID and name.');
      if (seen.has(specialId)) throw new FinanceError('DUPLICATE_SPECIAL_COMMISSION', 'A Special Commission record may only appear once.', 409);
      seen.add(specialId);
      return {specialId, name, group: validateGroup(item.group, 'Special Commission Group'),
        percentBps: requireBps(item.percentBps, `Special Commission ${name}`)};
    }),
  };
}

export function validateThresholds(thresholds: CategoryThresholds): CategoryThresholds {
  const result = {
    c1Paise: requirePaise(thresholds.c1Paise, 'C1 threshold'),
    c2Paise: requirePaise(thresholds.c2Paise, 'C2 threshold'),
    c3Paise: requirePaise(thresholds.c3Paise, 'C3 threshold'),
    c4Paise: requirePaise(thresholds.c4Paise, 'C4 threshold'),
    c5Paise: requirePaise(thresholds.c5Paise, 'C5 threshold'),
  };
  if (result.c1Paise <= 0 || result.c2Paise <= 0 || result.c3Paise <= 0 || result.c4Paise <= 0 || result.c5Paise <= 0) {
    throw new FinanceError('INVALID_THRESHOLD', 'Category thresholds must be positive.');
  }
  if (!(result.c1Paise > result.c2Paise && result.c2Paise > result.c3Paise && result.c3Paise > result.c4Paise && result.c4Paise > result.c5Paise)) {
    throw new FinanceError('INVALID_THRESHOLD', 'Category thresholds must be strictly descending: C1 > C2 > C3 > C4 > C5.');
  }
  return result;
}

function percentageOf(paise: number, bps: number): number {
  return Math.round(paise * bps / 10000);
}

export function calculateFieldBill(input: FieldBillInput): FieldBillCalculation {
  if (!validIsoDate(input.billDate)) throw new FinanceError('INVALID_DATE', 'Use a valid YYYY-MM-DD Bill Date.');
  const config = validateFinanceConfig(input.config);
  const thresholds = validateThresholds(input.thresholds);
  const periods = [...new Set((input.periods ?? []).map(Number).filter((value): value is FinancePeriod => value === 1 || value === 2))].sort() as FinancePeriod[];
  if (!periods.length) throw new FinanceError('PERIOD_NOT_CONFIGURED', 'Configure Period One or Period Two before processing a Field Bill.');
  if (!Array.isArray(input.lines) || !input.lines.length) throw new FinanceError('NO_BILL_LINES', 'At least one returned physical book is required for Field Bill calculation.');

  const lineKeys = new Set<string>();
  const lines = input.lines.map(line => {
    const itemKey = String(line.itemKey ?? '').trim();
    if (!itemKey) throw new FinanceError('ITEM_KEY_REQUIRED', 'Every Bill line needs an item key.');
    if (lineKeys.has(itemKey)) throw new FinanceError('DUPLICATE_LINE', `Bill line ${itemKey} appears more than once.`, 409);
    lineKeys.add(itemKey);
    const group = validateGroup(line.group, 'Bill line Group');
    const period = validatePeriod(line.period, 'Bill line Period');
    if (groupPeriod(group) !== period) throw new FinanceError('GROUP_PERIOD_MISMATCH', `Group ${group} does not belong to Period ${period}.`);
    if (!periods.includes(period)) throw new FinanceError('PERIOD_NOT_APPLICABLE', `Period ${period} is not configured for this Profile.`);
    if (!validIsoDate(line.issueDate) || !validIsoDate(line.deadlineDate)) throw new FinanceError('INVALID_DATE', `Issue or deadline date is invalid for line ${itemKey}.`);
    if (line.returnDate !== null && line.returnDate !== undefined && !validIsoDate(line.returnDate)) throw new FinanceError('INVALID_DATE', `Return date is invalid for line ${itemKey}.`);
    const collectionPaise = requirePaise(line.collectionPaise, 'Line Collection');
    const returnDate = line.returnDate ?? null;
    if (returnDate === null && collectionPaise > 0) throw new FinanceError('OUTSTANDING_COLLECTION', 'Do not invent Collection amounts for outstanding books.');
    const effectiveDate = returnDate ?? input.billDate;
    const overdue = effectiveDate > line.deadlineDate;
    const daysOverdue = overdue ? Math.max(0, daysBetween(line.deadlineDate, effectiveDate)) : 0;
    return {itemKey, issueId: String(line.issueId), bookLegacyId: line.bookLegacyId, number: line.number ?? '', group, period,
      issueDate: line.issueDate, deadlineDate: line.deadlineDate, returnDate, collectionPaise, overdue, daysOverdue,
      timely: returnDate !== null && !overdue};
  });

  const specialsByGroup = {G1: config.specialCommissions.filter(item => item.group === 'G1'), G2: config.specialCommissions.filter(item => item.group === 'G2')};
  const specialInputs = new Map<string, SpecialCollectionInput>();
  for (const entry of input.specialCollections ?? []) {
    const specialId = String(entry.specialId ?? '').trim();
    if (!specialId) throw new FinanceError('INVALID_SPECIAL_COMMISSION', 'Special collection requires a Special Commission ID.');
    if (specialInputs.has(specialId)) throw new FinanceError('DUPLICATE_SPECIAL_COLLECTION', 'A Special Commission may only be calculated once per Bill.', 409);
    const group = validateGroup(entry.group, 'Special collection Group');
    const configItem = config.specialCommissions.find(item => item.specialId === specialId);
    if (!configItem) throw new FinanceError('UNKNOWN_SPECIAL_COMMISSION', `Special Commission ${specialId} is not configured.`);
    if (configItem.group !== group) throw new FinanceError('SPECIAL_GROUP_MISMATCH', `Special Commission ${configItem.name} belongs to ${configItem.group}.`);
    specialInputs.set(specialId, {specialId, group, collectionPaise: requirePaise(entry.collectionPaise, `Special Commission ${configItem.name} Collection`)});
  }

  const manualZero = input.manualZero ?? {};
  for (const group of FINANCE_GROUPS) {
    const flag = manualZero[group];
    if (flag?.enabled && !String(flag.reason ?? '').trim()) throw new FinanceError('MANUAL_ZERO_REASON_REQUIRED', `Record a reason for zeroing Group ${group === 'G1' ? 'One' : 'Two'} Allowance.`);
  }

  const bankPaise = requirePaise(input.bankPaise, 'Bank Amount');
  const previousAdvancePaise = requirePaise(input.previousAdvancePaise, 'Advance Due');
  const previousBalancePaise = requirePaise(input.previousBalancePaise, 'Balance Due');
  const manualCash = input.manualCashReceiptPaise === null || input.manualCashReceiptPaise === undefined
    ? null : requirePaise(input.manualCashReceiptPaise, 'Cash Receipt');

  const outstandingOverdue = (input.outstandingOverdue ?? []).filter(item => item.deadlineDate && validIsoDate(item.deadlineDate) && input.billDate > item.deadlineDate);
  const currentOverdueOutstanding = lines.filter(line => line.returnDate === null && input.billDate > line.deadlineDate);

  const priorTimely = new Map<string, {issueId: string; group: FinanceGroup; period: FinancePeriod; amountPaise: number}>();
  for (const entry of input.priorTimely ?? []) {
    if (!entry.issueId || !FINANCE_GROUPS.includes(entry.group) || (entry.period !== 1 && entry.period !== 2)) continue;
    const amount = Math.max(0, Math.round(Number(entry.amountPaise) || 0));
    if (!amount) continue;
    const key = `${entry.issueId}:${entry.group}`;
    const current = priorTimely.get(key);
    if (current) current.amountPaise += amount;
    else priorTimely.set(key, {issueId: entry.issueId, group: entry.group, period: entry.period, amountPaise: amount});
  }

  function buildGroupBase(group: FinanceGroup) {
    const period = groupPeriod(group);
    const active = periods.includes(period);
    const groupLines = lines.filter(line => line.group === group);
    const collectionPaise = groupLines.reduce((sum, line) => sum + line.collectionPaise, 0);
    const lateCollectionPaise = groupLines.filter(line => line.overdue).reduce((sum, line) => sum + line.collectionPaise, 0);
    const groupSpecials = specialsByGroup[group].map(item => {
      const allocation = specialInputs.get(item.specialId);
      const specialCollection = allocation?.collectionPaise ?? 0;
      const commission = percentageOf(specialCollection, item.percentBps);
      return {...item, collectionPaise: specialCollection, commissionPaise: commission, netPaise: specialCollection - commission};
    });
    const specialCollectionPaise = groupSpecials.reduce((sum, item) => sum + item.collectionPaise, 0);
    if (specialCollectionPaise > collectionPaise) throw new FinanceError('SPECIAL_COLLECTION_EXCEEDS_GROUP', `Special Commission collections for ${group} exceed that Group's Collection.`);
    const generalCollectionPaise = collectionPaise - specialCollectionPaise;
    const generalCommissionPercentBps = commissionBpsFor(config, group);
    const generalCommissionPaise = percentageOf(generalCollectionPaise, generalCommissionPercentBps);
    const commissionPaise = generalCommissionPaise + groupSpecials.reduce((sum, item) => sum + item.commissionPaise, 0);
    const netAfterCommissionPaise = collectionPaise - commissionPaise;
    const generalAllowancePercentBps = allowanceBpsFor(config, group);
    const potentialAllowance = percentageOf(netAfterCommissionPaise, generalAllowancePercentBps);
    const lateCommissionAdjusted = Math.round(lateCollectionPaise * (10000 - generalCommissionPercentBps) / 10000);
    const allowanceEligibleBase = Math.max(0, netAfterCommissionPaise - lateCommissionAdjusted);
    const calculatedAllowancePaise = percentageOf(allowanceEligibleBase, generalAllowancePercentBps);
    const overdueWithheldPaise = Math.max(0, potentialAllowance - calculatedAllowancePaise);

    const timelyChains = new Map<string, {issueId: string; period: FinancePeriod; timelyPaise: number; baseCategory: BaseCategory}>();
    for (const entry of priorTimely.values()) {
      if (entry.group !== group) continue;
      timelyChains.set(entry.issueId, {issueId: entry.issueId, period: entry.period, timelyPaise: entry.amountPaise,
        baseCategory: baseCategoryFor(entry.amountPaise, entry.period, thresholds)});
    }
    for (const line of groupLines) {
      if (!line.timely || !line.collectionPaise) continue;
      const current = timelyChains.get(line.issueId) ?? {issueId: line.issueId, period: line.period, timelyPaise: 0, baseCategory: 'UN' as BaseCategory};
      current.timelyPaise += line.collectionPaise;
      current.baseCategory = baseCategoryFor(current.timelyPaise, current.period, thresholds);
      timelyChains.set(line.issueId, current);
    }
    const chains = [...timelyChains.values()].sort((a, b) => a.issueId.localeCompare(b.issueId));
    const baseCategory = chains.reduce<BaseCategory>((best, chain) => higherCategory(best, chain.baseCategory), 'UN');
    const timelyCumulativePaise = chains.reduce((sum, chain) => sum + chain.timelyPaise, 0);
    const xReasons: string[] = [];
    for (const line of groupLines) if (line.overdue) xReasons.push(`Overdue return: ${line.number || line.bookLegacyId || line.itemKey} (${line.daysOverdue} days after deadline)`);
    for (const item of outstandingOverdue) {
      if (item.group !== group) continue;
      if (item.deadlineDate && input.billDate > item.deadlineDate) xReasons.push(`Outstanding overdue book: ${item.number || item.itemKey} (deadline ${item.deadlineDate})`);
    }
    for (const line of currentOverdueOutstanding) if (line.group === group) xReasons.push(`Current Bill book outstanding beyond deadline: ${line.number || line.itemKey}`);
    const xClassification = xReasons.length > 0;
    const category: CategoryResult = {
      group, period, active, baseCategory, category: `${baseCategory}${xClassification ? 'X' : ''}`, xClassification,
      reason: xReasons.length ? [...new Set(xReasons)].join('; ') : 'Eligible',
      timelyCumulativePaise, lateCollectionPaise, chains,
    };
    const deductionReasons: DeductionReason[] = [];
    if (overdueWithheldPaise > 0) deductionReasons.push({code: 'overdue', group, reason: category.reason, amountPaise: overdueWithheldPaise});
    return {
      group, period, active, collectionPaise, specialCollectionPaise, generalCollectionPaise, generalCommissionPercentBps,
      generalCommissionPaise, specialCommissions: groupSpecials, commissionPaise, netAfterCommissionPaise,
      generalAllowancePercentBps, calculatedAllowancePaise, overdueWithheldPaise, manualZeroWithheldPaise: 0, debtWithheldPaise: 0,
      allowancePaise: calculatedAllowancePaise, netAfterAllowancePaise: collectionPaise - commissionPaise - calculatedAllowancePaise,
      lateCollectionPaise, category, deductionReasons,
    } satisfies GeneralGroupResult;
  }

  const groups: GeneralGroupResult[] = FINANCE_GROUPS.map(buildGroupBase);
  for (const group of groups) {
    if (manualZero[group.group]?.enabled) {
      group.manualZeroWithheldPaise = group.calculatedAllowancePaise;
      group.allowancePaise = 0;
      group.netAfterAllowancePaise = group.collectionPaise - group.commissionPaise;
      if (group.manualZeroWithheldPaise > 0) group.deductionReasons.push({code: 'manualZero', group: group.group,
        reason: String(manualZero[group.group]?.reason ?? '').trim(), amountPaise: group.manualZeroWithheldPaise});
    }
  }

  const totals = () => {
    const totalCollectionPaise = groups.reduce((sum, group) => sum + group.collectionPaise, 0);
    const commissionPaise = groups.reduce((sum, group) => sum + group.commissionPaise, 0);
    const calculatedAllowancePaise = groups.reduce((sum, group) => sum + group.calculatedAllowancePaise, 0);
    const allowancePaise = groups.reduce((sum, group) => sum + group.allowancePaise, 0);
    return {totalCollectionPaise, commissionPaise, calculatedAllowancePaise, allowancePaise, netAmountPaise: totalCollectionPaise - commissionPaise - allowancePaise};
  };

  let currentTotals = totals();
  let payableBefore = Math.max(0, currentTotals.netAmountPaise - bankPaise - previousAdvancePaise);
  const autoDebtDeductionApplied = manualCash !== null && payableBefore > 0 && manualCash < payableBefore;
  if (autoDebtDeductionApplied) {
    for (const group of groups) {
      if (manualZero[group.group]?.enabled || group.allowancePaise === 0) continue;
      group.debtWithheldPaise = group.allowancePaise;
      group.allowancePaise = 0;
      group.netAfterAllowancePaise = group.collectionPaise - group.commissionPaise;
      group.deductionReasons.push({code: 'debt', group: group.group,
        reason: 'New unpaid Debt created through this Bill; Allowance zeroed under the Debt deduction rule.', amountPaise: group.debtWithheldPaise});
    }
    currentTotals = totals();
    payableBefore = Math.max(0, currentTotals.netAmountPaise - bankPaise - previousAdvancePaise);
  }

  const expectedCashReceiptPaise = payableBefore + previousBalancePaise;
  const cashReceiptPaise = manualCash === null ? expectedCashReceiptPaise : manualCash;
  const newDebtPaise = Math.max(0, payableBefore - cashReceiptPaise);
  const previousBalancePaidPaise = Math.min(previousBalancePaise, Math.max(0, cashReceiptPaise - payableBefore));
  const advancePaidPaise = Math.max(0, cashReceiptPaise - payableBefore - previousBalancePaise);
  const debtPaidComponentPaise = groups.reduce((sum, group) => sum + group.debtWithheldPaise, 0);
  const balancePaidPaise = previousBalancePaidPaise + debtPaidComponentPaise;
  const balanceDuePaise = Math.max(0, previousBalancePaise - previousBalancePaidPaise + newDebtPaise);
  const closingAdvancePaise = advancePaidPaise;
  const deductions = groups.flatMap(group => group.deductionReasons);

  return {
    ruleVersion: FINANCE_RULE_VERSION, billDate: input.billDate, periods, groups,
    ...currentTotals,
    bankAmountPaise: bankPaise,
    advanceDuePaise: previousAdvancePaise,
    balanceDuePaise,
    expectedCashReceiptPaise,
    cashReceiptPaise,
    advancePaidPaise,
    balancePaidPaise,
    previousBalancePaidPaise,
    debtPaidComponentPaise,
    newDebtPaise,
    closingAdvancePaise,
    closingBalancePaise: balanceDuePaise,
    manualCashOverrideApplied: manualCash !== null,
    autoDebtDeductionApplied,
    deductions,
    totalOverdueWithheldPaise: groups.reduce((sum, group) => sum + group.overdueWithheldPaise, 0),
    totalDebtWithheldPaise: groups.reduce((sum, group) => sum + group.debtWithheldPaise, 0),
    totalManualZeroWithheldPaise: groups.reduce((sum, group) => sum + group.manualZeroWithheldPaise, 0),
    configSnapshot: config,
    thresholdSnapshot: thresholds,
    lineCount: lines.length,
  };
}

export function formatFinanceCategory(value: unknown): BaseCategory {
  return ['C1', 'C2', 'C3', 'C4', 'C5'].includes(String(value)) ? String(value) as BaseCategory : 'UN';
}
