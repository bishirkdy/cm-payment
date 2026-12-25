import {ObjectId} from 'mongodb';
import {addDays, parseLegacyDate, validIsoDate} from '../domain/dates.js';
import {
  DEFAULT_CATEGORY_THRESHOLDS, calculateFieldBill, parsePercentToBps,
  type CategoryThresholds, type BaseCategory, type FieldBillCalculation, type FieldBillInput, type FieldBillLineInput,
  type FinanceConfig, type FinanceGroup, type FinancePeriod, type ManualZeroInput,
  type OutstandingOverdueInput, type PriorTimelyInput, type SpecialCollectionInput, type SpecialCommissionConfig,
} from '../domain/finance.js';

type JsonObject = Record<string, unknown>;
type RawDoc = Record<string, unknown>;

export interface Part04ProfileRef {
  _id: ObjectId;
  legacyId: string;
  periods?: number[];
  period?: number | null;
  salaryGroups?: string[];
  legacyDataJson?: string;
}

export interface Part04BillRef {
  _id: ObjectId;
  legacyId: string;
  profileLegacyId: string;
  profileId?: ObjectId;
  billNo?: string;
  date?: string;
  dateIso?: string | null;
  billType?: string;
  status?: string;
  archived?: boolean;
  periods?: number[];
  summaryStored?: unknown;
  rawJson: string;
}

export interface Part04IssueRef {
  _id: ObjectId;
  legacyId: string;
  profileLegacyId: string;
  issueDate: string;
  rawJson?: string;
  books?: Array<{
    itemKey?: string;
    bookLegacyId?: string;
    number?: string;
    group?: string | null;
    period?: number | null;
    issueDate?: string | null;
    deadlineDate?: string | null;
    status?: string;
    issuedToLegacyId?: string | null;
  }>;
}

export interface Part04MigrationInput {
  profiles: Part04ProfileRef[];
  bills: Part04BillRef[];
  bookIssues: Part04IssueRef[];
}

export interface Part04MigrationResult {
  profileFinanceConfigs: RawDoc[];
  categoryThresholdConfigs: RawDoc[];
  fieldBillFinancials: RawDoc[];
  categoryHistories: RawDoc[];
  skippedBills: Array<{billLegacyId: string; reason: string}>;
  pendingBillsExcluded: number;
}

export const PART04_COLLECTIONS = {
  profileFinanceConfigs: 'profilefinanceconfigs',
  categoryThresholdConfigs: 'categorythresholdconfigs',
  fieldBillFinancials: 'fieldbillfinancials',
  categoryHistories: 'categoryhistories',
} as const;

function object(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asObject(value: unknown): JsonObject {
  return object(value) ? value : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string {
  return value == null ? '' : String(value).trim();
}

function parseJson(value: unknown): unknown {
  if (typeof value !== 'string' || !value) return {};
  try {return JSON.parse(value);} catch {return {};}
}

function legacyMoneyPaise(value: unknown, label: string): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw Error(`${label} has an invalid legacy amount`);
    const cents = value * 100;
    if (Math.abs(cents - Math.round(cents)) > 0.00001) throw Error(`${label} has more than two decimals`);
    return Math.round(cents);
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const number = Number(value.replace(/,/g, '').trim());
    if (!Number.isFinite(number)) throw Error(`${label} has an invalid legacy amount`);
    const cents = number * 100;
    if (Math.abs(cents - Math.round(cents)) > 0.00001) throw Error(`${label} has more than two decimals`);
    return Math.round(cents);
  }
  throw Error(`${label} is missing a legacy amount`);
}

function optionalMoneyPaise(value: unknown, label: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  return legacyMoneyPaise(value, label);
}

function optionalLegacyPercent(value: unknown, label: string): number {
  if (value === null || value === undefined) return 0;
  const raw = String(value).trim().replace(/%$/, '').trim();
  if (!raw) return 0;
  try {return parsePercentToBps(raw, label);}
  catch (error) {throw Error(`${label}: ${error instanceof Error ? error.message : String(error)}`);}
}

function profileSalary(profile: Part04ProfileRef): JsonObject {
  const rawProfile = asObject(parseJson(profile.legacyDataJson));
  return asObject(asObject(rawProfile.subData).salary);
}

function normalizeGroup(value: unknown, periodValue: unknown, periods: FinancePeriod[]): FinanceGroup {
  if (value === 'G1' || value === 'G2') return value;
  const normalized = text(value).toUpperCase();
  if (normalized === 'G1' || normalized === 'G2') return normalized;
  const period = Number(periodValue);
  if (period === 1) return 'G1';
  if (period === 2) return 'G2';
  return periods.includes(2) && !periods.includes(1) ? 'G2' : 'G1';
}

function normalizePeriod(value: unknown, group: FinanceGroup): FinancePeriod {
  const period = Number(value);
  return period === 1 || period === 2 ? period : group === 'G1' ? 1 : 2;
}

function profilePeriods(profile: Part04ProfileRef): FinancePeriod[] {
  return [...new Set((profile.periods ?? []).map(Number).filter((value): value is FinancePeriod => value === 1 || value === 2))].sort() as FinancePeriod[];
}

function isoDateOrNull(value: unknown): string | null {
  if (typeof value === 'string' && validIsoDate(value)) return value;
  return parseLegacyDate(value);
}

function configFromSalary(profile: Part04ProfileRef, salary: JsonObject): FinanceConfig {
  const rawPercent = (keys: string[], label: string) => {
    const value = keys.map(key => salary[key]).find(candidate => candidate !== undefined && candidate !== null && String(candidate).trim() !== '');
    return optionalLegacyPercent(value, `${label} for Profile ${profile.legacyId}`);
  };
  let generalCommissionOneBps = rawPercent(['generalCommissionOne'], 'General Commission One');
  let generalCommissionTwoBps = rawPercent(['generalCommissionTwo'], 'General Commission Two');
  let generalAllowanceOneBps = rawPercent(['generalAllowanceOne'], 'General Allowance One');
  let generalAllowanceTwoBps = rawPercent(['generalAllowanceTwo'], 'General Allowance Two');
  const rawPresent = (keys: string[]) => keys.some(key => String(salary[key] ?? '').trim() !== '');
  const periods = profilePeriods(profile);
  if (periods.length === 1 && periods[0] === 1) {
    if (!rawPresent(['generalCommissionOne'])) generalCommissionOneBps = generalCommissionTwoBps;
    if (!rawPresent(['generalAllowanceOne'])) generalAllowanceOneBps = generalAllowanceTwoBps;
  }
  if (periods.length === 1 && periods[0] === 2) {
    if (!rawPresent(['generalCommissionTwo'])) generalCommissionTwoBps = generalCommissionOneBps;
    if (!rawPresent(['generalAllowanceTwo'])) generalAllowanceTwoBps = generalAllowanceOneBps;
  }
  const g1Configured = String(salary.generalCommissionOne ?? '').trim() !== '' || String(salary.generalAllowanceOne ?? '').trim() !== '';
  const g2Configured = String(salary.generalCommissionTwo ?? '').trim() !== '' || String(salary.generalAllowanceTwo ?? '').trim() !== '';
  const specialCommissions: SpecialCommissionConfig[] = [];
  const seenIds = new Set<string>();
  for (const [index, value] of asArray(salary.customCommissionPlans).entries()) {
    const plan = asObject(value);
    const name = text(plan.name ?? plan.title ?? plan.label);
    if (!name) continue;
    const explicitGroup = text(plan.group).toUpperCase();
    const group: FinanceGroup = explicitGroup === 'G1' || explicitGroup === 'G2' ? explicitGroup
      : g1Configured && !g2Configured ? 'G1' : g2Configured && !g1Configured ? 'G2' : 'G1';
    let specialId = text(plan.specialId ?? plan.id) || `legacy-${index + 1}`;
    while (seenIds.has(specialId)) specialId = `${specialId}-${index + 1}`;
    seenIds.add(specialId);
    specialCommissions.push({specialId, name, group,
      percentBps: optionalLegacyPercent(plan.percent ?? plan.percentage ?? plan.commission ?? plan.rate ?? plan.value, `Special Commission ${name}`)});
  }
  return {generalCommissionOneBps, generalCommissionTwoBps, generalAllowanceOneBps, generalAllowanceTwoBps, specialCommissions};
}

interface HistoricalConfig {
  config: FinanceConfig;
  specialCollections: SpecialCollectionInput[];
}

function historicalConfigForBill(
  bill: Part04BillRef, rawBill: JsonObject, profileConfig: FinanceConfig,
): HistoricalConfig {
  const config: FinanceConfig = structuredClone(profileConfig);
  const settlement = asObject(rawBill.commissionSettlement);
  const categoryFacts = asObject(rawBill.categoryFacts);
  const zeroFlags = asArray(categoryFacts.zero).map(value => value === true);
  const allocated = asArray(categoryFacts.allocated);
  const generalEntries = asArray(settlement.general).map(asObject);
  if (generalEntries.length) {
    for (const [index, group] of (['G1', 'G2'] as FinanceGroup[]).entries()) {
      const entry = generalEntries.find(item => item.group === group) ?? generalEntries[index];
      if (!entry) continue;
      if (entry.commissionPercent !== undefined) {
        const commission = optionalLegacyPercent(entry.commissionPercent, `Historical commission for ${bill.legacyId}`);
        if (group === 'G1') config.generalCommissionOneBps = commission;
        else config.generalCommissionTwoBps = commission;
      }
      const allocatedValue = allocated[index];
      const hasAllocated = allocatedValue !== undefined && allocatedValue !== null && String(allocatedValue).trim() !== '';
      if (hasAllocated) {
        const allowance = optionalLegacyPercent(allocatedValue, `Historical allocated allowance for ${bill.legacyId}`);
        if (group === 'G1') config.generalAllowanceOneBps = allowance;
        else config.generalAllowanceTwoBps = allowance;
      } else if (zeroFlags[index]) {
        if (group === 'G1') config.generalAllowanceOneBps = profileConfig.generalAllowanceOneBps;
        else config.generalAllowanceTwoBps = profileConfig.generalAllowanceTwoBps;
      } else if (entry.allowancePercent !== undefined) {
        const allowance = optionalLegacyPercent(entry.allowancePercent, `Historical allowance for ${bill.legacyId}`);
        if (group === 'G1') config.generalAllowanceOneBps = allowance;
        else config.generalAllowanceTwoBps = allowance;
      }
    }
  } else if (!zeroFlags.some(Boolean) && !rawBill.summary) {
    return {config, specialCollections: []};
  }
  const customEntries = asArray(settlement.custom).map(asObject);
  if (Array.isArray(settlement.custom)) {
    config.specialCommissions = [];
    const seenIds = new Set<string>();
    for (const [index, entry] of customEntries.entries()) {
      const name = text(entry.name) || `Legacy Special Commission ${index + 1}`;
      const group: FinanceGroup = entry.group === 'G1' || entry.group === 'G2' ? entry.group : 'G1';
      let specialId = text(entry.specialId ?? entry.id) || `legacy-special-${bill.legacyId}-${index + 1}`;
      while (seenIds.has(specialId)) specialId = `${specialId}-${index + 1}`;
      seenIds.add(specialId);
      config.specialCommissions.push({specialId, name, group,
        percentBps: optionalLegacyPercent(entry.percent, `Historical Special Commission ${name}`)});
    }
  }
  const specialCollections: SpecialCollectionInput[] = [];
  for (const [index, entry] of customEntries.entries()) {
    const configItem = config.specialCommissions[index];
    if (!configItem) continue;
    const amount = optionalMoneyPaise(entry.collection ?? entry.amount, `Historical Special Commission collection for ${entry.name ?? configItem.name}`) ?? 0;
    specialCollections.push({specialId: configItem.specialId, group: configItem.group, collectionPaise: amount});
  }
  return {config, specialCollections};
}

interface LegacyLineSeed {
  itemKey: string;
  bookLegacyId: string;
  number: string;
  group: FinanceGroup;
  period: FinancePeriod;
  issueDate: string;
  deadlineDate: string;
  issueId: string;
  collectionPaise: number;
}

const EXCLUDED_BILL_STATUSES = new Set(['cancelled', 'canceled', 'draft', 'pending', 'deleted', 'void']);

function isFieldBill(rawBill: JsonObject): boolean {
  return text(rawBill.billType || 'Field').toLowerCase() === 'field';
}

function billLinesForMigration(
  bill: Part04BillRef, rawBill: JsonObject, profile: Part04ProfileRef,
  findIssue: (batchId: string, bookLegacyId: string, issueDate: string | null) => Part04IssueRef | undefined,
): LegacyLineSeed[] {
  const rawLines = asArray(rawBill.lines).map(asObject);
  if (!rawLines.length) return [];
  const periods = profilePeriods(profile);
  const extensionRaw = Number(rawBill.extension ?? 0);
  const extension = Number.isFinite(extensionRaw) && extensionRaw > 0 ? Math.trunc(extensionRaw) : 0;
  const billDate = isoDateOrNull(bill.dateIso) ?? parseLegacyDate(bill.date) ?? parseLegacyDate(rawBill.date);
  if (!billDate) throw Error(`Field Bill ${bill.legacyId} has no valid Bill Date`);
  const usedKeys = new Set<string>();
  return rawLines.map((line, index) => {
    const before = asObject(line.before);
    const snapshot = asObject(before.issueSnapshot);
    const batchId = text(snapshot.batchId);
    const bookLegacyId = text(line.bookId ?? line.bookLegacyId);
    const snapshotIssueDate = isoDateOrNull(snapshot.issueDate) ?? isoDateOrNull(before.issueDate) ?? isoDateOrNull(line.issueDate);
    const issue = findIssue(batchId, bookLegacyId, snapshotIssueDate);
    const issueBooks = issue?.books ?? [];
    const issueBook = issueBooks.find(book => text(book.bookLegacyId) === bookLegacyId || text(book.itemKey) === bookLegacyId)
      ?? issueBooks.find(book => text(book.itemKey) === `${batchId}:${bookLegacyId}`);
    const periodValue = snapshot.period ?? line.period ?? issueBook?.period ?? issue?.books?.[0]?.period;
    const group = normalizeGroup(snapshot.group ?? line.group ?? issueBook?.group ?? issue?.books?.[0]?.group, periodValue, periods);
    const period = normalizePeriod(periodValue, group);
    const issueDate = isoDateOrNull(snapshot.issueDate)
      ?? isoDateOrNull(before.issueDate)
      ?? isoDateOrNull(line.issueDate)
      ?? isoDateOrNull(issueBook?.issueDate)
      ?? isoDateOrNull(issue?.issueDate)
      ?? billDate;
    const storedDue = isoDateOrNull(snapshot.dueDate)
      ?? isoDateOrNull(line.deadlineDate)
      ?? isoDateOrNull(issueBook?.deadlineDate)
      ?? isoDateOrNull(issue?.books?.[0]?.deadlineDate);
    const baseDeadline = storedDue ?? addDays(issueDate, period === 1 ? 40 : 70);
    const deadlineDate = addDays(baseDeadline, extension);
    let itemKey = bookLegacyId || `${bill.legacyId}:${index}`;
    while (usedKeys.has(itemKey)) itemKey = `${itemKey}:${index}`;
    usedKeys.add(itemKey);
    const issueId = issue ? String(issue._id) : batchId || `legacy-issue:${issueDate}`;
    const amountValue = line.amount ?? line.collectionPaise;
    const collectionPaise = optionalMoneyPaise(amountValue, `Field Bill ${bill.legacyId} line ${itemKey} amount`) ?? 0;
    return {itemKey, bookLegacyId, number: text(line.number), group, period, issueDate, deadlineDate, issueId, collectionPaise};
  });
}

function toThresholdDoc(now: Date): RawDoc {
  return {key: 'default', thresholds: {...DEFAULT_CATEGORY_THRESHOLDS}, version: 0, history: [], createdAt: now, updatedAt: now};
}

function summaryMoney(summary: JsonObject, keys: string[], label: string): number | null {
  for (const key of keys) {
    const value = summary[key];
    if (value === undefined || value === null || value === '') continue;
    return legacyMoneyPaise(value, label);
  }
  return null;
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function percentOf(paise: number, bps: number): number {
  return Math.round(paise * bps / 10000);
}

function applyStoredLegacySummary(
  calculation: FieldBillCalculation, rawBill: JsonObject, zeroFlags: boolean[],
): FieldBillCalculation {
  const summary = asObject(rawBill.summary);
  const settlement = asObject(rawBill.commissionSettlement);
  if (!Object.keys(summary).length && !asArray(settlement.general).length) return calculation;
  const result = structuredClone(calculation);
  const generalEntries = asArray(settlement.general).map(asObject);
  const customEntries = asArray(settlement.custom).map(asObject);
  const configSpecials = result.configSnapshot.specialCommissions;
  const specialResults = new Map<number, RawDoc[]>();
  for (const [groupIndex, group] of result.groups.entries()) {
    const groupCustom: RawDoc[] = [];
    for (const [index, custom] of customEntries.entries()) {
      const specialConfig = configSpecials[index];
      if (!specialConfig || specialConfig.group !== group.group) continue;
      const collectionPaise = optionalMoneyPaise(custom.collection ?? custom.amount, `Stored Special Commission collection for ${custom.name ?? specialConfig.name}`) ?? 0;
      const commissionPaise = optionalMoneyPaise(custom.commission, `Stored Special Commission commission for ${custom.name ?? specialConfig.name}`)
        ?? percentOf(collectionPaise, specialConfig.percentBps);
      groupCustom.push({...specialConfig, collectionPaise, commissionPaise,
        netPaise: optionalMoneyPaise(custom.net, `Stored Special Commission net for ${custom.name ?? specialConfig.name}`) ?? collectionPaise - commissionPaise});
    }
    specialResults.set(groupIndex, groupCustom);
  }
  const legacyGroups = result.groups.map((group, index) => {
    const legacyGeneral = generalEntries.find(entry => entry.group === group.group) ?? generalEntries[index];
    const custom = specialResults.get(index) ?? [];
    if (!legacyGeneral) {
      return {group, actualAllowancePaise: group.allowancePaise, calculatedAllowancePaise: group.calculatedAllowancePaise,
        potentialAllowancePaise: group.calculatedAllowancePaise + group.overdueWithheldPaise,
        overdueWithheldPaise: group.overdueWithheldPaise, desiredWithheld: 0};
    }
    const generalCollectionPaise = optionalMoneyPaise(legacyGeneral.collection, `Stored General collection for ${group.group}`) ?? group.generalCollectionPaise;
    const actualAllowancePaise = optionalMoneyPaise(legacyGeneral.allowance, `Stored Allowance for ${group.group}`) ?? group.allowancePaise;
    const specialCollectionPaise = sum(custom.map(item => Number(item.collectionPaise ?? 0)));
    const specialCommissionPaise = sum(custom.map(item => Number(item.commissionPaise ?? 0)));
    const generalCommissionPaise = optionalMoneyPaise(legacyGeneral.commission, `Stored General Commission for ${group.group}`) ?? group.generalCommissionPaise;
    const collectionPaise = generalCollectionPaise + specialCollectionPaise;
    const commissionPaise = generalCommissionPaise + specialCommissionPaise;
    const generalCommissionPercentBps = legacyGeneral.commissionPercent !== undefined
      ? optionalLegacyPercent(legacyGeneral.commissionPercent, `Stored Commission percentage for ${group.group}`)
      : group.generalCommissionPercentBps;
    const generalAllowancePercentBps = group.generalAllowancePercentBps;
    const generalNetPaise = generalCollectionPaise - generalCommissionPaise;
    const potentialAllowancePaise = percentOf(generalNetPaise, generalAllowancePercentBps);
    const lateCommissionAdjusted = Math.round(group.lateCollectionPaise * (10000 - generalCommissionPercentBps) / 10000);
    const calculatedAllowancePaise = percentOf(Math.max(0, generalNetPaise - lateCommissionAdjusted), generalAllowancePercentBps);
    const overdueWithheldPaise = Math.max(0, potentialAllowancePaise - calculatedAllowancePaise);
    const desiredWithheld = Math.max(0, calculatedAllowancePaise - actualAllowancePaise);
    const netAfterCommissionPaise = collectionPaise - commissionPaise;
    const netAfterAllowancePaise = netAfterCommissionPaise - actualAllowancePaise;
    const groupResult = {
      ...group, collectionPaise, specialCollectionPaise, generalCollectionPaise, generalCommissionPercentBps,
      generalCommissionPaise, specialCommissions: custom as never, commissionPaise, netAfterCommissionPaise,
      generalAllowancePercentBps, calculatedAllowancePaise, overdueWithheldPaise, allowancePaise: actualAllowancePaise,
      netAfterAllowancePaise,
    };
    return {group: groupResult, actualAllowancePaise, calculatedAllowancePaise, potentialAllowancePaise,
      overdueWithheldPaise, desiredWithheld};
  });
  const totalCollectionPaise = sum(legacyGroups.map(item => item.group.collectionPaise));
  const commissionPaise = sum(legacyGroups.map(item => item.group.commissionPaise));
  const calculatedAllowancePaise = sum(legacyGroups.map(item => item.calculatedAllowancePaise));
  const storedTotal = summaryMoney(summary, ['total'], `Stored total for ${rawBill.id}`) ?? totalCollectionPaise;
  const storedCommission = summaryMoney(summary, ['commission'], `Stored Commission for ${rawBill.id}`) ?? commissionPaise;
  const storedBank = summaryMoney(summary, ['bank'], `Stored Bank for ${rawBill.id}`) ?? result.bankAmountPaise;
  const storedAdvance = summaryMoney(summary, ['advanceDue', 'advance'], `Stored Advance Due for ${rawBill.id}`) ?? result.advanceDuePaise;
  const storedReceived = summaryMoney(summary, ['received'], `Stored Cash Receipt for ${rawBill.id}`);
  const payableBeforeZero = Math.max(0, storedTotal - storedCommission - calculatedAllowancePaise - storedBank - storedAdvance);
  const autoDebt = zeroFlags.every(Boolean) && storedReceived !== null && storedReceived < payableBeforeZero;
  result.groups = legacyGroups.map(({group, actualAllowancePaise, calculatedAllowancePaise: calculated, overdueWithheldPaise, desiredWithheld}) => {
    const debtWithheldPaise = autoDebt ? desiredWithheld : 0;
    const manualZeroWithheldPaise = autoDebt ? 0 : desiredWithheld;
    const deductionReasons = group.deductionReasons.filter(item => item.code === 'overdue');
    if (overdueWithheldPaise > 0 && !deductionReasons.length) {
      deductionReasons.push({code: 'overdue', group: group.group,
        reason: group.category.reason === 'Eligible' ? 'Legacy stored overdue Allowance difference' : group.category.reason,
        amountPaise: overdueWithheldPaise});
    }
    if (manualZeroWithheldPaise > 0) {
      deductionReasons.push({code: 'manualZero', group: group.group,
        reason: zeroFlags[group.group === 'G1' ? 0 : 1]
          ? 'Legacy stored zeroed Allowance' : 'Legacy stored Allowance difference',
        amountPaise: manualZeroWithheldPaise});
    }
    if (debtWithheldPaise > 0) {
      deductionReasons.push({code: 'debt', group: group.group,
        reason: 'Legacy stored shortage Allowance deduction', amountPaise: debtWithheldPaise});
    }
    return {...group, calculatedAllowancePaise: calculated, overdueWithheldPaise, debtWithheldPaise,
      manualZeroWithheldPaise, allowancePaise: actualAllowancePaise, deductionReasons};
  });
  if (storedReceived !== null) result.autoDebtDeductionApplied = autoDebt;
  result.totalCollectionPaise = storedTotal;
  result.commissionPaise = storedCommission;
  result.calculatedAllowancePaise = calculatedAllowancePaise;
  result.allowancePaise = summaryMoney(summary, ['allowance'], `Stored Allowance for ${rawBill.id}`) ?? sum(result.groups.map(group => group.allowancePaise));
  result.netAmountPaise = summaryMoney(summary, ['net'], `Stored Net for ${rawBill.id}`) ?? (result.totalCollectionPaise - result.commissionPaise - result.allowancePaise);
  result.bankAmountPaise = storedBank;
  result.advanceDuePaise = storedAdvance;
  result.balanceDuePaise = summaryMoney(summary, ['balanceDue', 'balance'], `Stored Balance Due for ${rawBill.id}`) ?? result.balanceDuePaise;
  result.expectedCashReceiptPaise = summaryMoney(summary, ['expected'], `Stored Expected Cash for ${rawBill.id}`) ?? result.expectedCashReceiptPaise;
  result.cashReceiptPaise = storedReceived ?? result.cashReceiptPaise;
  result.advancePaidPaise = summaryMoney(summary, ['advancePaid'], `Stored Advance Paid for ${rawBill.id}`) ?? result.advancePaidPaise;
  result.balancePaidPaise = summaryMoney(summary, ['balancePaid'], `Stored Balance Paid for ${rawBill.id}`) ?? result.balancePaidPaise;
  result.previousBalancePaidPaise = summaryMoney(summary, ['previousBalancePaid'], `Stored Previous Balance Paid for ${rawBill.id}`) ?? result.previousBalancePaidPaise;
  result.newDebtPaise = summaryMoney(summary, ['newDebt'], `Stored New Debt for ${rawBill.id}`) ?? result.newDebtPaise;
  result.closingAdvancePaise = summaryMoney(summary, ['closingAdvance'], `Stored Closing Advance for ${rawBill.id}`) ?? result.closingAdvancePaise;
  result.closingBalancePaise = summaryMoney(summary, ['closingBalance'], `Stored Closing Balance for ${rawBill.id}`) ?? result.closingBalancePaise;
  result.totalOverdueWithheldPaise = sum(result.groups.map(group => group.overdueWithheldPaise));
  result.totalDebtWithheldPaise = sum(result.groups.map(group => group.debtWithheldPaise));
  result.totalManualZeroWithheldPaise = sum(result.groups.map(group => group.manualZeroWithheldPaise));
  result.debtPaidComponentPaise = result.totalDebtWithheldPaise;
  result.deductions = result.groups.flatMap(group => group.deductionReasons);
  result.manualCashOverrideApplied = result.cashReceiptPaise !== result.expectedCashReceiptPaise || result.autoDebtDeductionApplied;
  return result;
}

function highestBase(left: BaseCategory, right: BaseCategory): BaseCategory {
  const rank: Record<BaseCategory, number> = {UN: 0, C5: 1, C4: 2, C3: 3, C2: 4, C1: 5};
  return (rank[right] ?? 0) > (rank[left] ?? 0) ? right : left;
}

export function normalizePart04State(input: Part04MigrationInput): Part04MigrationResult {
  const now = new Date();
  const profilesById = new Map(input.profiles.map(profile => [profile.legacyId, profile]));
  const issuesByLegacy = new Map(input.bookIssues.map(issue => [issue.legacyId, issue]));
  const issuesByBatch = new Map<string, Part04IssueRef>();
  const issuesByBook = new Map<string, Part04IssueRef>();
  for (const issue of input.bookIssues) {
    const raw = asObject(parseJson(issue.rawJson));
    for (const rawBook of asArray(raw.books).map(asObject)) {
      const rawSnapshot = asObject(rawBook.issueSnapshot);
      const batchId = text(rawSnapshot.batchId);
      if (batchId) issuesByBatch.set(batchId, issue);
    }
    for (const book of issue.books ?? []) {
      const bookLegacyId = text(book.bookLegacyId ?? book.itemKey);
      if (bookLegacyId) issuesByBook.set(`${issue.profileLegacyId}|${bookLegacyId}|${issue.issueDate}`, issue);
    }
  }
  const findIssueForLine = (profileLegacyId: string, batchId: string, bookLegacyId: string, issueDate: string | null) => {
    if (batchId) {
      const exact = issuesByBatch.get(batchId) ?? issuesByLegacy.get(batchId);
      if (exact && exact.profileLegacyId === profileLegacyId) return exact;
    }
    if (bookLegacyId && issueDate) {
      const matched = issuesByBook.get(`${profileLegacyId}|${bookLegacyId}|${issueDate}`);
      if (matched) return matched;
    }
    if (!bookLegacyId) return undefined;
    return input.bookIssues.find(issue => issue.profileLegacyId === profileLegacyId
      && (issue.books ?? []).some(book => text(book.bookLegacyId ?? book.itemKey) === bookLegacyId));
  };
  const thresholdDoc = toThresholdDoc(now);
  const profileConfigs: RawDoc[] = [];
  const configByProfile = new Map<string, FinanceConfig>();
  for (const profile of input.profiles) {
    const config = configFromSalary(profile, profileSalary(profile));
    configByProfile.set(profile.legacyId, config);
    profileConfigs.push({
      profileId: profile._id, profileLegacyId: profile.legacyId,
      ...config, specialCommissions: config.specialCommissions.map(item => ({...item})),
      version: 0, history: [], createdAt: now, updatedAt: now,
    });
  }
  const eligibleBills: Array<{bill: Part04BillRef; rawBill: JsonObject; profile: Part04ProfileRef; index: number; billDate: string}> = [];
  const skippedBills: Array<{billLegacyId: string; reason: string}> = [];
  let pendingBillsExcluded = 0;
  for (const [index, bill] of input.bills.entries()) {
    const rawBill = asObject(parseJson(bill.rawJson));
    const status = text(bill.status ?? rawBill.status).toLowerCase();
    if (status === 'pending' || status === 'draft') {pendingBillsExcluded++; continue;}
    if (bill.archived || rawBill.archived === true || EXCLUDED_BILL_STATUSES.has(status)) continue;
    if (!isFieldBill({...rawBill, billType: bill.billType ?? rawBill.billType})) continue;
    const profile = profilesById.get(bill.profileLegacyId);
    if (!profile) {skippedBills.push({billLegacyId: bill.legacyId, reason: 'Profile not found'}); continue;}
    const billDate = isoDateOrNull(bill.dateIso) ?? parseLegacyDate(bill.date) ?? parseLegacyDate(rawBill.date);
    if (!billDate) {skippedBills.push({billLegacyId: bill.legacyId, reason: 'Invalid Bill Date'}); continue;}
    eligibleBills.push({bill, rawBill, profile, index, billDate});
  }
  eligibleBills.sort((left, right) => left.billDate.localeCompare(right.billDate) || left.index - right.index);

  const allLinesByBill = new Map<string, LegacyLineSeed[]>();
  const returnDates = new Map<string, string>();
  for (const entry of eligibleBills) {
    const lines = billLinesForMigration(entry.bill, entry.rawBill, entry.profile,
      (batchId, bookLegacyId, issueDate) => findIssueForLine(entry.profile.legacyId, batchId, bookLegacyId, issueDate));
    allLinesByBill.set(entry.bill.legacyId, lines);
    for (const line of lines) {
      const key = `${line.issueId}|${line.bookLegacyId || line.itemKey}`;
      const existing = returnDates.get(key);
      if (!existing || entry.billDate < existing) returnDates.set(key, entry.billDate);
    }
  }

  const fieldBillFinancials: RawDoc[] = [];
  const categoryHistories: RawDoc[] = [];
  const priorTimely = new Map<string, PriorTimelyInput>();
  const seededByProfile = new Map<string, Array<{
    billId: ObjectId; financialId: ObjectId; billDate: string; completedAt: Date;
    group: FinanceGroup; baseCategory: BaseCategory; xClassification: boolean;
    lines: FieldBillLineInput[]; revision: number;
  }>>();
  for (const entry of eligibleBills) {
    const {bill, rawBill, profile, billDate} = entry;
    const lines = allLinesByBill.get(bill.legacyId) ?? [];
    if (!lines.length) {skippedBills.push({billLegacyId: bill.legacyId, reason: 'No physical book lines'}); continue;}
    const profileConfig = configByProfile.get(profile.legacyId);
    if (!profileConfig) throw Error(`Finance configuration was not prepared for Profile ${profile.legacyId}`);
    const historical = historicalConfigForBill(bill, rawBill, profileConfig);
    const summary = asObject(rawBill.summary);
    const categoryFacts = asObject(rawBill.categoryFacts);
    const zeroFlags = [false, false].map((_, index) => asArray(categoryFacts.zero)[index] === true);
    const currentLines: FieldBillLineInput[] = lines.map(line => ({
      itemKey: line.itemKey, issueId: line.issueId, bookLegacyId: line.bookLegacyId, number: line.number,
      group: line.group, period: line.period, issueDate: line.issueDate, deadlineDate: line.deadlineDate,
      returnDate: billDate, collectionPaise: line.collectionPaise,
    }));
    const periods = [...new Set<FinancePeriod>([
      ...profilePeriods(profile),
      ...(bill.periods ?? []).filter((value): value is FinancePeriod => value === 1 || value === 2),
      ...currentLines.map(line => line.period),
    ])].sort() as FinancePeriod[];
    if (!periods.length) {skippedBills.push({billLegacyId: bill.legacyId, reason: 'No applicable Period'}); continue;}
    const bankPaise = summaryMoney(summary, ['bank'], `Stored Bank for ${bill.legacyId}`)
      ?? optionalMoneyPaise(rawBill.bank, `Bank for ${bill.legacyId}`) ?? 0;
    const previousAdvancePaise = summaryMoney(summary, ['advanceDue', 'advance'], `Stored Advance Due for ${bill.legacyId}`) ?? 0;
    const previousBalancePaise = summaryMoney(summary, ['balanceDue', 'balance'], `Stored Balance Due for ${bill.legacyId}`) ?? 0;
    const handCash = optionalMoneyPaise(rawBill.handCash, `Hand Cash for ${bill.legacyId}`);
    const handVoucher = optionalMoneyPaise(rawBill.handVoucher, `Hand Voucher for ${bill.legacyId}`);
    const manualCashReceiptPaise = summaryMoney(summary, ['received'], `Stored Cash Receipt for ${bill.legacyId}`)
      ?? (handCash !== null || handVoucher !== null ? (handCash ?? 0) + (handVoucher ?? 0) : null);
    const outstandingOverdue: OutstandingOverdueInput[] = [];
    if (profile.legacyId) {
      for (const issue of input.bookIssues) {
        if (issue.profileLegacyId !== profile.legacyId) continue;
        for (const book of issue.books ?? []) {
          const itemKey = text(book.itemKey ?? book.bookLegacyId);
          const bookLegacyId = text(book.bookLegacyId ?? itemKey);
          if (!bookLegacyId) continue;
          const deadlineDate = isoDateOrNull(book.deadlineDate);
          if (!deadlineDate || billDate <= deadlineDate) continue;
          const returnKey = `${String(issue._id)}|${bookLegacyId}`;
          const returnedAt = returnDates.get(returnKey);
          if (returnedAt && returnedAt <= billDate) continue;
          if (currentLines.some(line => line.issueId === String(issue._id) && (line.bookLegacyId === bookLegacyId || line.itemKey === itemKey))) continue;
          const group = normalizeGroup(book.group, book.period, periods);
          const period = normalizePeriod(book.period, group);
          outstandingOverdue.push({issueId: String(issue._id), itemKey, number: text(book.number ?? book.bookLegacyId),
            group, period, deadlineDate});
        }
      }
    }
    const baseInput: FieldBillInput = {
      billDate, periods, lines: currentLines, specialCollections: historical.specialCollections,
      manualCashReceiptPaise, manualZero: {}, bankPaise, previousAdvancePaise, previousBalancePaise,
      outstandingOverdue, priorTimely: [...priorTimely.values()], config: historical.config, thresholds: thresholdDoc.thresholds as CategoryThresholds,
    };
    let calculation = calculateFieldBill(baseInput);
    const manualZero: Partial<Record<FinanceGroup, ManualZeroInput>> = {};
    const autoMatchesLegacy = calculation.autoDebtDeductionApplied && zeroFlags.every(Boolean);
    if (!autoMatchesLegacy && zeroFlags.some(Boolean)) {
      for (const group of ['G1', 'G2'] as FinanceGroup[]) {
        const index = group === 'G1' ? 0 : 1;
        if (zeroFlags[index]) manualZero[group] = {enabled: true, reason: 'Legacy recorded zeroed Allowance'};
      }
      calculation = calculateFieldBill({...baseInput, manualZero});
    }
    const finalInput: FieldBillInput = {...baseInput, manualZero};
    calculation = applyStoredLegacySummary(calculation, rawBill, zeroFlags);
    calculation.billDate = billDate;
    const financialId = new ObjectId();
    const completedAt = new Date(`${billDate}T12:00:00.000Z`);
    const snapshot = {
      version: 1, kind: 'Completed', billDate, calculatedAt: completedAt.toISOString(), calculatedBy: null,
      calculation,
      input: {
        billDate, periods, lines: finalInput.lines, specialCollections: finalInput.specialCollections ?? [],
        manualCashReceiptPaise: finalInput.manualCashReceiptPaise ?? null, manualZero: finalInput.manualZero ?? {},
        bankPaise: finalInput.bankPaise ?? 0, previousAdvancePaise: finalInput.previousAdvancePaise ?? 0,
        previousBalancePaise: finalInput.previousBalancePaise ?? 0,
        priorTimely: finalInput.priorTimely ?? [], outstandingOverdue: finalInput.outstandingOverdue ?? [],
      },
      legacySource: {summary: rawBill.summary ?? null, commissionSettlement: rawBill.commissionSettlement ?? null,
        categoryFacts: rawBill.categoryFacts ?? null, extension: rawBill.extension ?? 0},
    };
    fieldBillFinancials.push({
      _id: financialId, billId: bill._id, billLegacyId: bill.legacyId, profileId: profile._id,
      profileLegacyId: profile.legacyId, operationId: `legacy-finance:${bill.legacyId}`,
      status: 'Completed', billDate, completedAt, completedBy: null, currentVersion: 1, versions: [snapshot],
      createdAt: completedAt, updatedAt: completedAt,
    });
    const seededProfile = seededByProfile.get(profile.legacyId) ?? [];
    for (const [index, group] of calculation.groups.entries()) {
      if (!group.active) continue;
      categoryHistories.push({
        profileId: profile._id, profileLegacyId: profile.legacyId, group: group.group, period: group.period,
        billId: bill._id, financialId, billDate, baseCategory: group.category.baseCategory,
        category: group.category.category, xClassification: group.category.xClassification,
        reason: group.category.reason, actorId: null, revision: 1, createdAt: completedAt, updatedAt: completedAt,
      });
      const chainByIssue = new Map(group.category.chains.map(chain => [chain.issueId, chain.baseCategory]));
      for (const prior of seededProfile) {
        if (prior.group !== group.group) continue;
        const sharedBases = prior.lines.map(line => chainByIssue.get(line.issueId)).filter((value): value is BaseCategory => value !== undefined);
        if (!sharedBases.length) continue;
        const latestChain = sharedBases.reduce((best, value) => highestBase(best, value), 'UN' as BaseCategory);
        const promoted = highestBase(prior.baseCategory, latestChain);
        if (promoted === prior.baseCategory) continue;
        prior.baseCategory = promoted;
        prior.revision++;
        categoryHistories.push({
          profileId: profile._id, profileLegacyId: profile.legacyId, group: prior.group,
          period: prior.group === 'G1' ? 1 : 2, billId: prior.billId, financialId: prior.financialId,
          billDate: prior.billDate, baseCategory: promoted,
          category: `${promoted}${prior.xClassification ? 'X' : ''}`, xClassification: prior.xClassification,
          reason: `Cumulative timely Collection promotion from later historical Bill ${bill.legacyId}.`,
          actorId: null, revision: prior.revision, createdAt: completedAt, updatedAt: completedAt,
        });
      }
      seededProfile.push({
        billId: bill._id, financialId, billDate, completedAt, group: group.group,
        baseCategory: group.category.baseCategory, xClassification: group.category.xClassification,
        lines: currentLines, revision: 1,
      });
    }
    seededByProfile.set(profile.legacyId, seededProfile);
    for (const line of calculation.groups.flatMap(group => group.category.chains)) {
      if (!line.issueId) continue;
      const group = calculation.groups.find(item => item.category.chains.some(chain => chain.issueId === line.issueId))?.group;
      if (!group) continue;
      const timelyLines = currentLines.filter(item => item.issueId === line.issueId && item.group === group
        && item.returnDate !== null && item.returnDate <= item.deadlineDate && item.collectionPaise > 0);
      if (!timelyLines.length) continue;
      const key = `${line.issueId}:${group}:${timelyLines[0].period}`;
      const existing = priorTimely.get(key);
      priorTimely.set(key, {issueId: line.issueId, group, period: timelyLines[0].period,
        amountPaise: (existing?.amountPaise ?? 0) + timelyLines.reduce((total, item) => total + item.collectionPaise, 0)});
    }
  }
  return {
    profileFinanceConfigs: profileConfigs,
    categoryThresholdConfigs: [thresholdDoc],
    fieldBillFinancials,
    categoryHistories,
    skippedBills,
    pendingBillsExcluded,
  };
}
