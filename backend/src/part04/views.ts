import crypto from 'node:crypto';
import mongoose, {Types} from 'mongoose';
import {
  Bill, BookIssue, BookReturn, CashPosition, CategoryHistory, CategoryThresholdConfig, Department, FieldBillFinancial,
  PartnerLedgerEntry, PermissionLetter, Profile, ProfileFinanceConfig,
} from '../models.js';
import {addDays, parseLegacyDate, todayIso, validIsoDate} from '../domain/dates.js';
import {
  DEFAULT_CATEGORY_THRESHOLDS, FinanceError, allowanceBpsFor, calculateFieldBill, commissionBpsFor,
  parsePercentToBps, percentBpsToText, validateFinanceConfig, validateThresholds,
  type CategoryThresholds, type FieldBillCalculation, type FieldBillInput, type FieldBillLineInput, type FinanceConfig,
  type FinanceGroup, type FinancePeriod, type ManualZeroInput, type OutstandingOverdueInput, type PriorTimelyInput,
  type SpecialCollectionInput, type SpecialCommissionConfig,
} from '../domain/finance.js';
import {formatPaise} from '../domain/money.js';
import type {Capability} from '../permissions/policy.js';
import {profileRecord, profileSummary, departmentForProfile, type LeanDoc} from '../part02/views.js';
import {outstandingForProfile} from '../part03/views.js';

export const FINANCE_CAPABILITY_VIEW = 'transactions.bills';
export const FINANCE_CAPABILITY_OPERATE = 'transactions.bills';

export function defaultThresholds(): CategoryThresholds {
  return {...DEFAULT_CATEGORY_THRESHOLDS};
}

export function periodsFor(profile: LeanDoc): FinancePeriod[] {
  return [...new Set((Array.isArray(profile.periods) ? profile.periods : []).map(Number).filter((value: number): value is FinancePeriod => value === 1 || value === 2))].sort() as FinancePeriod[];
}

function parseRaw(value: unknown): Record<string, unknown> {
  if (typeof value !== 'string' || !value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch { return {}; }
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function objectIdOf(value: unknown): Types.ObjectId | undefined {
  if (value instanceof Types.ObjectId) return value;
  if (typeof value === 'string' && Types.ObjectId.isValid(value)) return new Types.ObjectId(value);
  return undefined;
}

function optionalPercent(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  try { return parsePercentToBps(value); } catch { return null; }
}

function legacyFinanceConfig(profile: LeanDoc): FinanceConfig {
  const salary = asObject(asObject(parseRaw(profile.legacyDataJson)).subData ? (asObject(parseRaw(profile.legacyDataJson)).subData as Record<string, unknown>).salary : {});
  const periods = periodsFor(profile);
  const specials: SpecialCommissionConfig[] = [];
  const rawSpecials = Array.isArray(salary.customCommissionPlans) ? salary.customCommissionPlans : [];
  const seenIds = new Set<string>();
  rawSpecials.forEach((value, index) => {
    const item = asObject(value);
    const name = String(item.name ?? item.title ?? item.label ?? '').trim();
    const bps = optionalPercent(item.percent ?? item.percentage ?? item.commission ?? item.rate ?? item.value);
    let group = item.group === 'G1' || item.group === 'G2' ? item.group as FinanceGroup : null;
    if (!group && periods.length === 1) group = periods[0] === 1 ? 'G1' : 'G2';
    if (!name || bps === null || !group) return;
    let specialId = String(item.specialId ?? item.id ?? `legacy-${index + 1}`).trim() || `legacy-${index + 1}`;
    while (seenIds.has(specialId)) specialId = `${specialId}-${index + 1}`;
    seenIds.add(specialId);
    specials.push({specialId, name, group, percentBps: bps});
  });
  return {
    generalCommissionOneBps: optionalPercent(salary.generalCommissionOne) ?? 0,
    generalCommissionTwoBps: optionalPercent(salary.generalCommissionTwo) ?? 0,
    generalAllowanceOneBps: optionalPercent(salary.generalAllowanceOne) ?? 0,
    generalAllowanceTwoBps: optionalPercent(salary.generalAllowanceTwo) ?? 0,
    specialCommissions: specials,
  };
}

function storedConfig(doc: LeanDoc): FinanceConfig {
  return validateFinanceConfig({
    generalCommissionOneBps: doc.generalCommissionOneBps ?? 0,
    generalCommissionTwoBps: doc.generalCommissionTwoBps ?? 0,
    generalAllowanceOneBps: doc.generalAllowanceOneBps ?? 0,
    generalAllowanceTwoBps: doc.generalAllowanceTwoBps ?? 0,
    specialCommissions: Array.isArray(doc.specialCommissions) ? doc.specialCommissions.map((item: LeanDoc) => ({
      specialId: String(item.specialId ?? ''), name: String(item.name ?? ''), group: item.group, percentBps: Number(item.percentBps ?? 0),
    })) : [],
  });
}

export async function resolveFinanceConfig(profile: LeanDoc) {
  const doc = await ProfileFinanceConfig.findOne({profileId: profile._id}).lean() as LeanDoc | null;
  return {doc, config: doc ? storedConfig(doc) : legacyFinanceConfig(profile)};
}

export function financeConfigView(profile: LeanDoc, doc: LeanDoc | null, config: FinanceConfig) {
  const periods = periodsFor(profile);
  return {
    profileId: String(profile._id), profileLegacyId: profile.legacyId ?? null, periods,
    activeGroups: periods.map(period => period === 1 ? 'G1' : 'G2'),
    persisted: !!doc, version: doc?.version ?? 0,
    updatedAt: doc?.updatedAt ?? null,
    config: {
      ...config,
      specialCommissions: config.specialCommissions.map(item => ({
        ...item, percent: percentBpsToText(item.percentBps), groupPeriod: item.group === 'G1' ? 1 : 2,
      })),
    },
    percentages: {
      generalCommissionOne: percentBpsToText(config.generalCommissionOneBps),
      generalCommissionTwo: percentBpsToText(config.generalCommissionTwoBps),
      generalAllowanceOne: percentBpsToText(config.generalAllowanceOneBps),
      generalAllowanceTwo: percentBpsToText(config.generalAllowanceTwoBps),
    },
    enabled: {
      generalCommissionOne: periods.includes(1), generalCommissionTwo: periods.includes(2),
      generalAllowanceOne: periods.includes(1), generalAllowanceTwo: periods.includes(2),
    },
    history: (doc?.history ?? []).slice(-20).map((entry: LeanDoc) => ({
      version: entry.version ?? null, operationId: entry.operationId ?? null, changedBy: entry.changedBy ?? null,
      changedAt: entry.changedAt ?? entry.createdAt ?? null, config: entry.config ?? null,
    })),
  };
}

export async function financeConfigForProfile(profile: LeanDoc) {
  const {doc, config} = await resolveFinanceConfig(profile);
  return financeConfigView(profile, doc, config);
}

export interface FinanceConfigUpdate {
  operationId: string;
  generalCommissionOne?: string | number;
  generalCommissionTwo?: string | number;
  generalAllowanceOne?: string | number;
  generalAllowanceTwo?: string | number;
  specialCommissions?: Array<{specialId?: string; name: string; group?: string; percent: string | number}>;
}

function resolveSpecialGroup(value: string | undefined, periods: FinancePeriod[]): FinanceGroup {
  if (value !== undefined && value !== null && value !== '') {
    if (value !== 'G1' && value !== 'G2') throw new FinanceError('INVALID_GROUP', 'Special Commission Group must be G1 or G2.');
    const period = value === 'G1' ? 1 : 2;
    if (!periods.includes(period)) throw new FinanceError('GROUP_NOT_APPLICABLE', `${value} is not applicable to this Profile's configured Periods.`);
    return value;
  }
  if (periods.length === 1) return periods[0] === 1 ? 'G1' : 'G2';
  if (!periods.length) throw new FinanceError('PERIOD_NOT_CONFIGURED', 'Configure Period One or Period Two before adding a Special Commission.');
  throw new FinanceError('SPECIAL_GROUP_REQUIRED', 'Select Group One or Group Two for the Special Commission.');
}

export async function updateFinanceConfig(profile: LeanDoc, input: FinanceConfigUpdate, actorId: unknown, now = new Date()) {
  const session = await mongoose.startSession();
  try {
    let changed = false;
    let resultingConfig: FinanceConfig | undefined;
    let resultingDoc: LeanDoc | null = null;
    await session.withTransaction(async () => {
      const doc = await ProfileFinanceConfig.findOne({profileId: profile._id}).session(session).lean() as LeanDoc | null;
      if (doc && (doc.history ?? []).some((entry: LeanDoc) => entry?.operationId === input.operationId)) {
        resultingConfig = storedConfig(doc); resultingDoc = doc; return;
      }
      const prior = doc ? storedConfig(doc) : legacyFinanceConfig(profile);
      const periods = periodsFor(profile);
      const next: FinanceConfig = {...prior, specialCommissions: prior.specialCommissions.map(item => ({...item}))};
      if (input.generalCommissionOne !== undefined) next.generalCommissionOneBps = parsePercentToBps(input.generalCommissionOne, 'General Commission One');
      if (input.generalCommissionTwo !== undefined) next.generalCommissionTwoBps = parsePercentToBps(input.generalCommissionTwo, 'General Commission Two');
      if (input.generalAllowanceOne !== undefined) next.generalAllowanceOneBps = parsePercentToBps(input.generalAllowanceOne, 'General Allowance One');
      if (input.generalAllowanceTwo !== undefined) next.generalAllowanceTwoBps = parsePercentToBps(input.generalAllowanceTwo, 'General Allowance Two');
      if (input.specialCommissions !== undefined) {
        const ids = new Set<string>();
        next.specialCommissions = input.specialCommissions.map(item => {
          const name = String(item.name ?? '').trim();
          if (!name) throw new FinanceError('INVALID_SPECIAL_COMMISSION', 'Every Special Commission needs a name.');
          const group = resolveSpecialGroup(item.group, periods);
          let specialId = String(item.specialId ?? '').trim();
          if (!specialId) specialId = `SC_${new Types.ObjectId().toHexString()}`;
          if (!/^[A-Za-z0-9_.:-]{1,100}$/.test(specialId)) throw new FinanceError('INVALID_SPECIAL_COMMISSION', 'Special Commission ID has an unsupported format.');
          if (ids.has(specialId)) throw new FinanceError('DUPLICATE_SPECIAL_COMMISSION', 'Special Commission IDs must be unique.', 409);
          ids.add(specialId);
          return {specialId, name, group, percentBps: parsePercentToBps(item.percent, `Special Commission ${name}`)};
        });
      }
      const validated = validateFinanceConfig(next);
      if (JSON.stringify(prior) === JSON.stringify(validated)) {resultingConfig = prior; resultingDoc = doc; return;}
      const version = (doc?.version ?? 0) + 1;
      const history = {
        version, operationId: input.operationId, changedBy: actorId ? String(actorId) : null, changedAt: now.toISOString(),
        config: validated, previousConfig: prior,
      };
      if (doc) {
        const updated = await ProfileFinanceConfig.updateOne({_id: doc._id, version: doc.version}, {
          $set: {generalCommissionOneBps: validated.generalCommissionOneBps, generalCommissionTwoBps: validated.generalCommissionTwoBps,
            generalAllowanceOneBps: validated.generalAllowanceOneBps, generalAllowanceTwoBps: validated.generalAllowanceTwoBps,
            specialCommissions: validated.specialCommissions, version},
          $push: {history},
        }, {session});
        if (!updated.modifiedCount) throw new FinanceError('CONCURRENT_UPDATE', 'Finance configuration changed during save. Reload and retry.', 409);
      } else {
        await ProfileFinanceConfig.create([{profileId: profile._id, profileLegacyId: profile.legacyId ?? '', ...validated, version, history: [history]}], {session});
      }
      resultingDoc = await ProfileFinanceConfig.findOne({profileId: profile._id}).session(session).lean() as LeanDoc | null;
      resultingConfig = validated; changed = true;
    });
    return {changed, config: financeConfigView(profile, resultingDoc, resultingConfig!)};
  } finally { await session.endSession(); }
}

export async function thresholdsFor() {
  const doc = await CategoryThresholdConfig.findOne({key: 'default'}).lean() as LeanDoc | null;
  if (doc && doc.thresholds) {
    return {doc, thresholds: validateThresholds({
      c1Paise: Number(doc.thresholds.c1Paise), c2Paise: Number(doc.thresholds.c2Paise), c3Paise: Number(doc.thresholds.c3Paise),
      c4Paise: Number(doc.thresholds.c4Paise), c5Paise: Number(doc.thresholds.c5Paise),
    })};
  }
  return {doc, thresholds: defaultThresholds()};
}

export function thresholdsView(doc: LeanDoc | null, thresholds: CategoryThresholds) {
  const labels = {c1Paise: 'C1', c2Paise: 'C2', c3Paise: 'C3', c4Paise: 'C4', c5Paise: 'C5'} as const;
  return {
    key: 'default', persisted: !!doc, version: doc?.version ?? 0, updatedAt: doc?.updatedAt ?? null, thresholds,
    display: Object.fromEntries(Object.entries(thresholds).map(([key, value]) => [key, formatPaise(value)])) as Record<keyof CategoryThresholds, string>,
    history: (doc?.history ?? []).slice(-20).map((entry: LeanDoc) => ({version: entry.version ?? null, operationId: entry.operationId ?? null,
      changedBy: entry.changedBy ?? null, changedAt: entry.changedAt ?? entry.createdAt ?? null, thresholds: entry.thresholds ?? null,
      previousThresholds: entry.previousThresholds ?? null})),
  };
}

export async function financeThresholdsView() {
  const {doc, thresholds} = await thresholdsFor();
  return thresholdsView(doc, thresholds);
}

export interface ThresholdUpdate {
  operationId: string;
  c1Paise?: number | string; c2Paise?: number | string; c3Paise?: number | string; c4Paise?: number | string; c5Paise?: number | string;
  c1?: number | string; c2?: number | string; c3?: number | string; c4?: number | string; c5?: number | string;
}

function thresholdNumber(value: unknown): number {
  const number = typeof value === 'string' && value.trim() ? Number(value) : value;
  if (!Number.isSafeInteger(number) || Number(number) < 0) throw new FinanceError('INVALID_THRESHOLD', 'Category thresholds must be non-negative integer paise.');
  return Number(number);
}

export async function updateThresholds(input: ThresholdUpdate, actorId: unknown, now = new Date()) {
  const session = await mongoose.startSession();
  try {
    let changed = false;
    let resultDoc: LeanDoc | null = null;
    let resultThresholds: CategoryThresholds | undefined;
    await session.withTransaction(async () => {
      const doc = await CategoryThresholdConfig.findOne({key: 'default'}).session(session).lean() as LeanDoc | null;
      if (doc && (doc.history ?? []).some((entry: LeanDoc) => entry?.operationId === input.operationId)) {
        resultDoc = doc; resultThresholds = doc.thresholds; return;
      }
      const prior = doc?.thresholds ? validateThresholds({...doc.thresholds}) : defaultThresholds();
      const next = {
        c1Paise: input.c1Paise !== undefined || input.c1 !== undefined ? thresholdNumber(input.c1Paise ?? input.c1) : prior.c1Paise,
        c2Paise: input.c2Paise !== undefined || input.c2 !== undefined ? thresholdNumber(input.c2Paise ?? input.c2) : prior.c2Paise,
        c3Paise: input.c3Paise !== undefined || input.c3 !== undefined ? thresholdNumber(input.c3Paise ?? input.c3) : prior.c3Paise,
        c4Paise: input.c4Paise !== undefined || input.c4 !== undefined ? thresholdNumber(input.c4Paise ?? input.c4) : prior.c4Paise,
        c5Paise: input.c5Paise !== undefined || input.c5 !== undefined ? thresholdNumber(input.c5Paise ?? input.c5) : prior.c5Paise,
      };
      const validated = validateThresholds(next);
      if (JSON.stringify(prior) === JSON.stringify(validated)) {resultDoc = doc; resultThresholds = prior; return;}
      const version = (doc?.version ?? 0) + 1;
      const history = {version, operationId: input.operationId, changedBy: actorId ? String(actorId) : null,
        changedAt: now.toISOString(), thresholds: validated, previousThresholds: prior};
      if (doc) {
        const updated = await CategoryThresholdConfig.updateOne({_id: doc._id, version: doc.version}, {
          $set: {thresholds: validated, version}, $push: {history},
        }, {session});
        if (!updated.modifiedCount) throw new FinanceError('CONCURRENT_UPDATE', 'Category thresholds changed during save. Reload and retry.', 409);
      } else {
        await CategoryThresholdConfig.create([{key: 'default', thresholds: validated, version, history: [history]}], {session});
      }
      resultDoc = await CategoryThresholdConfig.findOne({key: 'default'}).session(session).lean() as LeanDoc | null;
      resultThresholds = validated; changed = true;
    });
    return {changed, thresholds: thresholdsView(resultDoc, resultThresholds!)};
  } finally { await session.endSession(); }
}

export function financeConfigSummary(config: FinanceConfig, periods: FinancePeriod[]) {
  return {
    periods,
    generalCommission: periods.map(period => ({group: period === 1 ? 'G1' : 'G2', period, bps: commissionBpsFor(config, period === 1 ? 'G1' : 'G2'),
      percent: percentBpsToText(commissionBpsFor(config, period === 1 ? 'G1' : 'G2'))})),
    generalAllowance: periods.map(period => ({group: period === 1 ? 'G1' : 'G2', period, bps: allowanceBpsFor(config, period === 1 ? 'G1' : 'G2'),
      percent: percentBpsToText(allowanceBpsFor(config, period === 1 ? 'G1' : 'G2'))})),
    specialCommissions: config.specialCommissions.filter(item => periods.includes(item.group === 'G1' ? 1 : 2)).map(item => ({
      ...item, percent: percentBpsToText(item.percentBps), period: item.group === 'G1' ? 1 : 2,
    })),
  };
}

function validBillDate(value: unknown, fallback?: unknown): string {
  if (typeof value === 'string' && validIsoDate(value)) return value;
  if (typeof fallback === 'string' && validIsoDate(fallback)) return fallback;
  return todayIso();
}

function normalizeGroup(value: unknown, periodValue: unknown, profile: LeanDoc): FinanceGroup {
  if (value === 'G1' || value === 'G2') return value;
  const normalized = String(value ?? '').trim().toUpperCase();
  if (normalized === 'G1' || normalized === 'G2') return normalized;
  const period = Number(periodValue);
  if (period === 1) return 'G1';
  if (period === 2) return 'G2';
  const periods = periodsFor(profile);
  return periods.includes(2) && !periods.includes(1) ? 'G2' : 'G1';
}

function normalizePeriod(value: unknown, group: FinanceGroup): FinancePeriod {
  const period = Number(value);
  if (period === 1 || period === 2) return period;
  return group === 'G1' ? 1 : 2;
}

function isoDateOrNull(value: unknown): string | null {
  if (typeof value === 'string' && validIsoDate(value)) return value;
  return parseLegacyDate(value);
}

function legacyAmountPaise(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const number = Number(typeof value === 'string' ? value.replace(/,/g, '').trim() : value);
  if (!Number.isFinite(number) || number < 0) return null;
  return Math.round(number * 100);
}

function isCompletedBill(bill: LeanDoc, raw: Record<string, unknown>): boolean {
  const status = String(bill.status ?? raw.status ?? '').trim().toLowerCase();
  if (status) return status === 'completed' || status === 'paid';
  if (bill.archived === true) return false;
  return String(bill.billType ?? raw.billType ?? 'Field').trim().toLowerCase() === 'field';
}

interface BillLineSeed {
  index: number;
  itemKey: string;
  bookLegacyId: string;
  number: string;
  type: string;
  group: FinanceGroup;
  period: FinancePeriod;
  issueDate: string | null;
  deadlineDate: string | null;
  batchId: string;
  extension: number;
  rawAmountPaise: number | null;
  fallbackReturnDate: string | null;
}

function billLineSeeds(bill: LeanDoc, raw: Record<string, unknown>, profile: LeanDoc): BillLineSeed[] {
  const rawItems = Array.isArray(raw.items) ? raw.items as LeanDoc[] : [];
  const rawLines = Array.isArray(raw.lines) ? raw.lines as LeanDoc[] : [];
  const billLines = Array.isArray(bill.lines) ? bill.lines as LeanDoc[] : [];
  const count = Math.max(rawItems.length, rawLines.length, billLines.length);
  const extensionRaw = Number(bill.extension ?? raw.extension ?? 0);
  const extension = Number.isFinite(extensionRaw) && extensionRaw > 0 ? Math.trunc(extensionRaw) : 0;
  const billDateIso = isoDateOrNull(bill.dateIso) ?? parseLegacyDate(bill.date) ?? parseLegacyDate(raw.date);
  const completed = isCompletedBill(bill, raw);
  const fallbackReturnDate = completed ? isoDateOrNull(bill.completionDate ?? raw.completionDate ?? bill.dateIso ?? bill.date ?? raw.date) ?? billDateIso : null;
  const seeds: BillLineSeed[] = [];
  const usedKeys = new Set<string>();
  for (let index = 0; index < count; index++) {
    const rawItem = asObject(rawItems[index]);
    const rawLine = asObject(rawLines[index]);
    const billLine = asObject(billLines[index]);
    const before = asObject(rawLine.before);
    const snapshot = asObject(before.issueSnapshot);
    const bookLegacyId = String(rawItem.bookLegacyId ?? rawItem.bookId ?? rawLine.bookId ?? rawLine.bookLegacyId ?? billLine.bookLegacyId ?? '').trim();
    const baseItemKey = String(rawItem.itemKey ?? rawLine.itemKey ?? billLine.itemKey ?? (bookLegacyId || `${bill.legacyId ?? bill._id}:${index}`)).trim();
    const itemKey = usedKeys.has(baseItemKey) ? `${baseItemKey}:${index}` : baseItemKey;
    usedKeys.add(itemKey);
    const periodValue = rawItem.period ?? rawLine.period ?? snapshot.period ?? billLine.period;
    const group = normalizeGroup(rawItem.group ?? rawLine.group ?? snapshot.group ?? billLine.group, periodValue, profile);
    const period = normalizePeriod(periodValue, group);
    const issueDate = isoDateOrNull(rawItem.issueDate ?? rawLine.issueDate ?? snapshot.issueDate ?? before.issueDate ?? billLine.issueDate);
    const dueCandidate = isoDateOrNull(rawItem.deadlineDate ?? rawLine.deadlineDate ?? snapshot.dueDate ?? billLine.deadlineDate);
    const baseDeadline = dueCandidate ?? (issueDate ? addDays(issueDate, period === 1 ? 40 : 70) : null);
    seeds.push({
      index, itemKey, bookLegacyId, number: String(rawItem.number ?? rawItem.bookNo ?? rawLine.number ?? billLine.number ?? ''),
      type: String(rawItem.type ?? rawLine.type ?? billLine.type ?? ''), group, period, issueDate,
      deadlineDate: baseDeadline ? addDays(baseDeadline, extension) : null,
      batchId: String(rawItem.issueLegacyId ?? rawLine.issueLegacyId ?? rawLine.batchId ?? snapshot.batchId ?? '').trim(),
      extension, rawAmountPaise: legacyAmountPaise(rawItem.amount ?? rawLine.amount ?? billLine.amountStored), fallbackReturnDate,
    });
  }
  return seeds;
}

export function billLineSummaries(bill: LeanDoc, profile: LeanDoc) {
  const raw = parseRaw(bill.rawJson);
  return billLineSeeds(bill, raw, profile).map(seed => ({
    bookLegacyId: seed.bookLegacyId, number: seed.number, type: seed.type, group: seed.group,
    issueDate: seed.issueDate ?? '', itemKey: seed.itemKey, period: seed.period, deadlineDate: seed.deadlineDate,
  }));
}

function matchingReturnDate(returns: LeanDoc[], billId: string, itemKey: string): string | null {
  for (const entry of returns) {
    if (String(entry.billId ?? '') !== billId || entry.status !== 'Completed') continue;
    for (const item of entry.items ?? []) {
      if (String(item.itemKey ?? '') === itemKey) return isoDateOrNull(entry.completionDate ?? entry.date);
    }
  }
  return null;
}

function issueItemFor(issue: LeanDoc | null, seed: BillLineSeed): LeanDoc | undefined {
  const books = Array.isArray(issue?.books) ? issue.books as LeanDoc[] : [];
  return books.find(book => String(book.itemKey ?? '') === seed.itemKey)
    ?? books.find(book => String(book.itemKey ?? '') === seed.bookLegacyId)
    ?? books.find(book => String(book.bookLegacyId ?? '') === seed.bookLegacyId);
}

export async function fieldBillLinesFor(profile: LeanDoc, bill: LeanDoc, lineAmounts: Array<{itemKey: string; collectionPaise: number}> = []) {
  const billId = String(bill._id);
  const raw = parseRaw(bill.rawJson);
  const seeds = billLineSeeds(bill, raw, profile);
  const returnEntries = await BookReturn.find({billId: bill._id}).lean() as LeanDoc[];
  const rawIssueLegacyId = String(raw.issueLegacyId ?? raw.issueId ?? '').trim();
  const candidateIssueIds = [...new Set([rawIssueLegacyId, ...seeds.map(seed => seed.batchId)].filter(Boolean))];
  const bookIds = [...new Set(seeds.map(seed => seed.bookLegacyId).filter(Boolean))];
  const linkedIssueIds = [...new Set(returnEntries.map(entry => entry.issueId ? String(entry.issueId) : '').filter(Boolean))];
  const queries: Array<Record<string, unknown>> = [];
  if (candidateIssueIds.length) queries.push({legacyId: {$in: candidateIssueIds}});
  if (linkedIssueIds.length) queries.push({_id: {$in: linkedIssueIds.map(value => objectIdOf(value)).filter((value): value is Types.ObjectId => !!value)}});
  if (profile.legacyId && (bookIds.length || seeds.length)) {
    const keys = [...new Set([...bookIds, ...seeds.map(seed => seed.itemKey)].filter(Boolean))];
    queries.push({profileLegacyId: profile.legacyId, $or: [{'books.itemKey': {$in: keys}}, {'books.bookLegacyId': {$in: keys}}]});
  }
  const fetched = queries.length ? await BookIssue.find({$or: queries}).lean() as LeanDoc[] : [];
  const issues = [...new Map(fetched.map(issue => [String(issue._id), issue])).values()];
  const issueByLegacy = new Map(issues.map(issue => [String(issue.legacyId ?? ''), issue]));
  const issueById = new Map(issues.map(issue => [String(issue._id), issue]));
  const findIssue = (seed: BillLineSeed): LeanDoc | null => {
    if (rawIssueLegacyId && issueByLegacy.has(rawIssueLegacyId)) return issueByLegacy.get(rawIssueLegacyId)!;
    if (seed.batchId && issueByLegacy.has(seed.batchId)) return issueByLegacy.get(seed.batchId)!;
    for (const entry of returnEntries) {
      if (!entry.issueId) continue;
      const entries = Array.isArray(entry.items) ? entry.items as LeanDoc[] : [];
      if (!entries.some(item => [seed.itemKey, seed.bookLegacyId].includes(String(item.itemKey ?? '')))) continue;
      const linked = issueById.get(String(entry.issueId));
      if (linked) return linked;
    }
    return issues.find(issue => {
      if (seed.issueDate && issue.issueDate && seed.issueDate !== issue.issueDate) return false;
      const books = Array.isArray(issue.books) ? issue.books as LeanDoc[] : [];
      return books.some(book => String(book.itemKey ?? '') === seed.itemKey
        || (!!seed.bookLegacyId && (String(book.itemKey ?? '') === seed.bookLegacyId || String(book.bookLegacyId ?? '') === seed.bookLegacyId)));
    }) ?? null;
  };
  const amounts = new Map(lineAmounts.map(item => [String(item.itemKey), Number(item.collectionPaise ?? 0)]));
  const billDateIso = isoDateOrNull(bill.dateIso) ?? parseLegacyDate(bill.date) ?? parseLegacyDate(raw.date);
  let resolvedIssue: LeanDoc | null = null;
  const lines: FieldBillLineInput[] = seeds.map(seed => {
    const issue = findIssue(seed);
    if (!resolvedIssue && issue) resolvedIssue = issue;
    const issueItem = issueItemFor(issue, seed);
    const issueDate = seed.issueDate ?? isoDateOrNull(issueItem?.issueDate) ?? isoDateOrNull(issue?.issueDate) ?? billDateIso ?? todayIso();
    const issueItemDeadline = isoDateOrNull(issueItem?.deadlineDate);
    const deadlineDate = seed.deadlineDate ?? addDays(issueItemDeadline ?? addDays(issueDate, seed.period === 1 ? 40 : 70), seed.extension);
    const returnDate = matchingReturnDate(returnEntries, billId, seed.itemKey)
      ?? (seed.bookLegacyId ? matchingReturnDate(returnEntries, billId, seed.bookLegacyId) : null)
      ?? seed.fallbackReturnDate;
    const issueId = issue ? String(issue._id) : seed.batchId || rawIssueLegacyId || (issueDate ? `legacy-issue:${issueDate}` : `bill:${bill.legacyId ?? billId}`);
    return {
      itemKey: seed.itemKey, issueId, bookLegacyId: seed.bookLegacyId ?? String(issueItem?.bookLegacyId ?? ''),
      number: seed.number || String(issueItem?.number ?? ''), group: seed.group, period: seed.period,
      issueDate, deadlineDate, returnDate,
      collectionPaise: amounts.has(seed.itemKey) ? amounts.get(seed.itemKey)! : (seed.rawAmountPaise ?? 0),
    };
  });
  return {lines, returnEntries, issue: resolvedIssue, raw};
}

function calculationPeriodsFor(profile: LeanDoc, bill: LeanDoc, raw: Record<string, unknown>, lines: FieldBillLineInput[]): FinancePeriod[] {
  const periods = new Set<FinancePeriod>(periodsFor(profile));
  if (isCompletedBill(bill, raw)) {
    const candidates = [
      ...(Array.isArray(bill.periods) ? bill.periods : []),
      ...(Array.isArray(raw.periods) ? raw.periods : []),
      ...lines.map(line => line.period),
    ];
    for (const value of candidates) {
      const period = Number(value);
      if (period === 1 || period === 2) periods.add(period);
    }
  }
  return [...periods].sort() as FinancePeriod[];
}

export interface BillCalculationOptions {
  billDate?: string;
  lineAmounts?: Array<{itemKey: string; collectionPaise: number}>;
  specialCollections?: SpecialCollectionInput[];
  manualCashReceiptPaise?: number | null;
  manualZero?: Partial<Record<FinanceGroup, ManualZeroInput>>;
  bankPaise?: number;
  previousAdvancePaise?: number;
  previousBalancePaise?: number;
  priorTimelyOverride?: PriorTimelyInput[];
}

async function linkedPriorTimely(profile: LeanDoc, excludeBillId: string | null): Promise<PriorTimelyInput[]> {
  const docs = await FieldBillFinancial.find({profileId: profile._id, status: 'Completed', ...(excludeBillId ? {billId: {$ne: new Types.ObjectId(excludeBillId)}} : {})}).lean() as LeanDoc[];
  const result: PriorTimelyInput[] = [];
  for (const doc of docs) {
    const versions = Array.isArray(doc.versions) ? doc.versions : [];
    const latest = versions.find((version: LeanDoc) => Number(version.version) === Number(doc.currentVersion)) ?? versions.at(-1);
    if (!latest) continue;
    const lines = Array.isArray(latest.input?.lines) ? latest.input.lines : [];
    for (const line of lines) {
      const group = line.group === 'G1' || line.group === 'G2' ? line.group as FinanceGroup : null;
      const period = line.period === 1 || line.period === 2 ? line.period as FinancePeriod : null;
      const collection = Number(line.collectionPaise ?? 0);
      if (!group || !period || !line.issueId || collection <= 0 || !line.returnDate || !line.deadlineDate) continue;
      if (String(line.returnDate) <= String(line.deadlineDate)) {
        result.push({issueId: String(line.issueId), group, period, amountPaise: collection});
      }
    }
  }
  return result;
}

async function latestOtherBalance(profile: LeanDoc, excludeBillId: string): Promise<number> {
  const doc = await FieldBillFinancial.findOne({profileId: profile._id, status: 'Completed', billId: {$ne: new Types.ObjectId(excludeBillId)}}).sort({completedAt: -1, _id: -1}).lean() as LeanDoc | null;
  if (!doc) return 0;
  const latest = (doc.versions ?? []).find((version: LeanDoc) => Number(version.version) === Number(doc.currentVersion)) ?? (doc.versions ?? []).at(-1);
  return Number(latest?.calculation?.balanceDuePaise ?? latest?.calculation?.closingBalancePaise ?? 0) || 0;
}

export async function calculateBillForProfile(profile: LeanDoc, bill: LeanDoc | null, options: BillCalculationOptions = {}) {
  const {config} = await resolveFinanceConfig(profile);
  const {thresholds} = await thresholdsFor();
  const billDate = validBillDate(options.billDate, bill?.dateIso ?? bill?.date);
  if (!bill) throw new FinanceError('BILL_REQUIRED', 'A Field Bill record is required for financial processing.', 400);
  const {lines, raw} = await fieldBillLinesFor(profile, bill, options.lineAmounts ?? []);
  if (!lines.length) throw new FinanceError('NO_BILL_LINES', 'This Bill has no physical book lines to calculate.');
  const periods = calculationPeriodsFor(profile, bill, raw, lines);
  const outstandingOverdue: OutstandingOverdueInput[] = [];
  if (profile.legacyId) {
    const outstanding = await outstandingForProfile(profile, billDate);
    for (const item of outstanding) {
      const group = item.group === 'G1' || item.group === 'G2' ? item.group : (item.period === 1 ? 'G1' : item.period === 2 ? 'G2' : null);
      const period = item.period === 1 || item.period === 2 ? item.period : null;
      outstandingOverdue.push({issueId: item.issueId, itemKey: item.itemKey, number: item.number, group, period, deadlineDate: item.deadlineDate});
    }
  }
  const priorTimely = options.priorTimelyOverride ?? await linkedPriorTimely(profile, String(bill._id));
  const previousBalancePaise = options.previousBalancePaise ?? await latestOtherBalance(profile, String(bill._id));
  const input: FieldBillInput = {
    billDate, periods, lines, specialCollections: options.specialCollections ?? [],
    manualCashReceiptPaise: options.manualCashReceiptPaise ?? null, manualZero: options.manualZero ?? {},
    bankPaise: options.bankPaise ?? 0, previousAdvancePaise: options.previousAdvancePaise ?? Number(profile.advancePaise ?? 0),
    previousBalancePaise, outstandingOverdue, priorTimely, config, thresholds,
  };
  const calculation = calculateFieldBill(input);
  return {calculation, input};
}

export function versionSnapshot(calculation: FieldBillCalculation, input: FieldBillInput, version: number, actorId: unknown, kind: 'Draft' | 'Completed' | 'Revision', at = new Date()) {
  return {
    version, kind, billDate: calculation.billDate, calculatedAt: at.toISOString(), calculatedBy: actorId ? String(actorId) : null,
    calculation, input: {
      billDate: input.billDate, periods: input.periods, lines: input.lines, specialCollections: input.specialCollections ?? [],
      manualCashReceiptPaise: input.manualCashReceiptPaise ?? null, manualZero: input.manualZero ?? {}, bankPaise: input.bankPaise ?? 0,
      previousAdvancePaise: input.previousAdvancePaise ?? 0, previousBalancePaise: input.previousBalancePaise ?? 0,
      priorTimely: input.priorTimely ?? [], outstandingOverdue: input.outstandingOverdue ?? [],
    },
  };
}

export function latestVersion(doc: LeanDoc | null | undefined): LeanDoc | null {
  if (!doc) return null;
  const versions = Array.isArray(doc.versions) ? doc.versions : [];
  return versions.find((version: LeanDoc) => Number(version.version) === Number(doc.currentVersion)) ?? versions.at(-1) ?? null;
}

export function serializeFinancial(doc: LeanDoc) {
  const latest = latestVersion(doc);
  const calc = latest?.calculation as FieldBillCalculation | undefined;
  const groups = (calc?.groups ?? []).map(group => ({
    group: group.group, period: group.period, active: group.active, collectionPaise: group.collectionPaise,
    generalCollectionPaise: group.generalCollectionPaise, specialCollectionPaise: group.specialCollectionPaise,
    generalCommissionPercentBps: group.generalCommissionPercentBps, generalCommissionPaise: group.generalCommissionPaise,
    specialCommissions: group.specialCommissions, commissionPaise: group.commissionPaise, netAfterCommissionPaise: group.netAfterCommissionPaise,
    generalAllowancePercentBps: group.generalAllowancePercentBps, calculatedAllowancePaise: group.calculatedAllowancePaise,
    overdueWithheldPaise: group.overdueWithheldPaise, manualZeroWithheldPaise: group.manualZeroWithheldPaise,
    debtWithheldPaise: group.debtWithheldPaise, allowancePaise: group.allowancePaise, netAfterAllowancePaise: group.netAfterAllowancePaise,
    lateCollectionPaise: group.lateCollectionPaise, category: group.category, deductionReasons: group.deductionReasons,
  }));
  return {
    id: String(doc._id), billId: doc.billId ? String(doc.billId) : null, billLegacyId: doc.billLegacyId ?? null,
    profileId: String(doc.profileId), profileLegacyId: doc.profileLegacyId ?? null, operationId: doc.operationId,
    status: doc.status, billDate: doc.billDate, currentVersion: doc.currentVersion,
    completedAt: doc.completedAt ?? null, completedBy: doc.completedBy ? String(doc.completedBy) : null,
    createdAt: doc.createdAt ?? null, updatedAt: doc.updatedAt ?? null,
    versionCount: Array.isArray(doc.versions) ? doc.versions.length : 0,
    calculation: calc ? {
      ruleVersion: calc.ruleVersion, billDate: calc.billDate, periods: calc.periods, groups: groups.map(group => ({
        ...group,
        category: {...group.category, category: String(group.category.category), baseCategory: String(group.category.baseCategory),
          reason: group.category.reason, xClassification: group.category.xClassification},
      })),
      totalCollectionPaise: calc.totalCollectionPaise, commissionPaise: calc.commissionPaise,
      calculatedAllowancePaise: calc.calculatedAllowancePaise, allowancePaise: calc.allowancePaise, netAmountPaise: calc.netAmountPaise,
      bankAmountPaise: calc.bankAmountPaise, advanceDuePaise: calc.advanceDuePaise, balanceDuePaise: calc.balanceDuePaise,
      expectedCashReceiptPaise: calc.expectedCashReceiptPaise, cashReceiptPaise: calc.cashReceiptPaise,
      advancePaidPaise: calc.advancePaidPaise, balancePaidPaise: calc.balancePaidPaise, previousBalancePaidPaise: calc.previousBalancePaidPaise,
      debtPaidComponentPaise: calc.debtPaidComponentPaise, newDebtPaise: calc.newDebtPaise, closingAdvancePaise: calc.closingAdvancePaise,
      closingBalancePaise: calc.closingBalancePaise, manualCashOverrideApplied: calc.manualCashOverrideApplied,
      autoDebtDeductionApplied: calc.autoDebtDeductionApplied, deductions: calc.deductions,
      totalOverdueWithheldPaise: calc.totalOverdueWithheldPaise, totalDebtWithheldPaise: calc.totalDebtWithheldPaise,
      totalManualZeroWithheldPaise: calc.totalManualZeroWithheldPaise, configSnapshot: calc.configSnapshot,
      thresholdSnapshot: calc.thresholdSnapshot, lineCount: calc.lineCount,
    } : null,
    input: latest?.input ?? null,
    versions: (doc.versions ?? []).map((version: LeanDoc) => ({version: version.version, kind: version.kind ?? null, billDate: version.billDate,
      calculatedAt: version.calculatedAt ?? null, calculatedBy: version.calculatedBy ?? null,
      netAmountPaise: version.calculation?.netAmountPaise ?? null, cashReceiptPaise: version.calculation?.cashReceiptPaise ?? null})),
  };
}

function highestCategory(left: unknown, right: unknown): string {
  const ranks: Record<string, number> = {C1: 5, C2: 4, C3: 3, C4: 2, C5: 1, UN: 0};
  const l = String(left ?? 'UN').replace(/X$/i, '');
  const r = String(right ?? 'UN').replace(/X$/i, '');
  return (ranks[r] ?? 0) > (ranks[l] ?? 0) ? r : l;
}

export async function recordCategoryHistory(profile: LeanDoc, bill: LeanDoc, financialId: unknown, calculation: FieldBillCalculation, actorId: unknown, session?: mongoose.ClientSession) {
  const queryOptions = session ? {session} : {};
  const financialObjectId = objectIdOf(financialId);
  if (!financialObjectId) throw new FinanceError('INVALID_FINANCIAL_ID', 'Financial history requires a stable Field Bill ID.', 400);
  const actorObjectId = objectIdOf(actorId) ?? undefined;
  const chains = new Map<string, {issueId: string; group: FinanceGroup; period: FinancePeriod; baseCategory: string; timelyPaise: number}>();
  for (const group of calculation.groups) {
    for (const chain of group.category.chains ?? []) chains.set(`${chain.issueId}:${group.group}`, {issueId: chain.issueId, group: group.group, period: group.period, baseCategory: chain.baseCategory, timelyPaise: chain.timelyPaise});
  }
  const inserts: Record<string, unknown>[] = [];
  for (const group of calculation.groups) {
    if (!group.active) continue;
    const last = await CategoryHistory.findOne({financialId: financialObjectId, group: group.group}).sort({revision: -1}).session(session ?? null).lean();
    inserts.push({
      profileId: profile._id, profileLegacyId: profile.legacyId ?? '', group: group.group, period: group.period,
      billId: bill._id, financialId: financialObjectId, billDate: calculation.billDate, baseCategory: String(group.category.baseCategory),
      category: String(group.category.category), xClassification: group.category.xClassification, reason: group.category.reason,
      actorId: actorObjectId, revision: Number(last?.revision ?? 0) + 1,
    });
  }
  const priorDocs = await FieldBillFinancial.find({profileId: profile._id, status: 'Completed', billId: {$ne: new Types.ObjectId(String(bill._id))}}).session(session ?? null).lean() as LeanDoc[];
  for (const doc of priorDocs) {
    const latest = latestVersion(doc);
    const lines = Array.isArray(latest?.input?.lines) ? latest.input.lines : [];
    const affected = new Map<string, {issueId: string; group: FinanceGroup; period: FinancePeriod; chainBase: string}>();
    for (const line of lines) {
      const group = line.group === 'G1' || line.group === 'G2' ? line.group as FinanceGroup : null;
      if (!group) continue;
      const chain = chains.get(`${line.issueId}:${group}`);
      if (!chain) continue;
      affected.set(group, {issueId: chain.issueId, group, period: chain.period, chainBase: chain.baseCategory});
    }
    for (const item of affected.values()) {
      const last = await CategoryHistory.findOne({financialId: doc._id, group: item.group}).sort({revision: -1}).session(session ?? null).lean() as LeanDoc | null;
      const previousBase = String(last?.baseCategory ?? latest?.calculation?.groups?.find((group: LeanDoc) => group.group === item.group)?.category?.baseCategory ?? 'UN');
      const promotedBase = highestCategory(previousBase, item.chainBase);
      if (promotedBase === previousBase) continue;
      const x = last?.xClassification ?? false;
      inserts.push({
        profileId: profile._id, profileLegacyId: profile.legacyId ?? '', group: item.group, period: item.period, billId: doc.billId,
        financialId: doc._id, billDate: latest?.billDate ?? doc.billDate, baseCategory: promotedBase,
        category: `${promotedBase}${x ? 'X' : ''}`, xClassification: x,
        reason: `Cumulative timely Collection promotion from Issue ${item.issueId}; original financial values preserved.`,
        actorId: actorObjectId, revision: Number(last?.revision ?? 0) + 1,
      });
    }
  }
  if (inserts.length) await CategoryHistory.insertMany(inserts, {ordered: true, ...queryOptions});
  return inserts.length;
}

export function serializeCategoryHistory(entry: LeanDoc) {
  return {id: String(entry._id), profileId: String(entry.profileId), group: entry.group, period: entry.period,
    billId: entry.billId ? String(entry.billId) : null, financialId: entry.financialId ? String(entry.financialId) : null,
    billDate: entry.billDate, baseCategory: entry.baseCategory, category: entry.category,
    xClassification: entry.xClassification === true, reason: entry.reason ?? '', actorId: entry.actorId ? String(entry.actorId) : null,
    revision: entry.revision ?? 1, createdAt: entry.createdAt ?? null};
}

export function serializePermissionLetter(entry: LeanDoc, includeAttachment = false) {
  const base = {
    id: String(entry._id), operationId: entry.operationId, profileId: String(entry.profileId), profileLegacyId: entry.profileLegacyId ?? null,
    billId: entry.billId ? String(entry.billId) : null, financialId: entry.financialId ? String(entry.financialId) : null,
    note: entry.note ?? '', status: entry.status, attachedBy: entry.attachedBy ? String(entry.attachedBy) : null,
    doneBy: entry.doneBy ? String(entry.doneBy) : null, doneAt: entry.doneAt ?? null, usedAt: entry.usedAt ?? null,
    usedByIssueId: entry.usedByIssueId ? String(entry.usedByIssueId) : null, events: entry.events ?? [],
    createdAt: entry.createdAt ?? null, updatedAt: entry.updatedAt ?? null,
    attachment: {fileName: entry.attachment?.fileName ?? '', mimeType: entry.attachment?.mimeType ?? '',
      sizeBytes: entry.attachment?.sizeBytes ?? 0, sha256: entry.attachment?.sha256 ?? ''},
  };
  return includeAttachment ? {...base, contentBase64: entry.attachment?.contentBase64 ?? ''} : base;
}

function isFieldBillType(bill: LeanDoc): boolean {
  return String(bill.billType ?? '').trim().toLowerCase() === 'field';
}

export async function workbenchForFinance(profile: LeanDoc) {
  const [config, thresholdData, bills, financials, letters, histories, outstanding, department] = await Promise.all([
    financeConfigForProfile(profile),
    thresholdsFor(),
    Bill.find({profileLegacyId: profile.legacyId, billType: {$regex: /^field$/i}}).sort({dateIso: -1, _id: -1}).limit(100).lean() as Promise<LeanDoc[]>,
    FieldBillFinancial.find({profileId: profile._id}).sort({updatedAt: -1, _id: -1}).limit(100).lean() as Promise<LeanDoc[]>,
    PermissionLetter.find({profileId: profile._id}).sort({createdAt: -1, _id: -1}).limit(100).lean() as Promise<LeanDoc[]>,
    CategoryHistory.find({profileId: profile._id}).sort({createdAt: -1, _id: -1}).limit(200).lean() as Promise<LeanDoc[]>,
    profile.legacyId ? outstandingForProfile(profile, todayIso()) : Promise.resolve([]),
    departmentForProfile(profile),
  ]);
  const financialByBill = new Map(financials.map(doc => [String(doc.billId), doc]));
  const billViews = bills.filter(isFieldBillType).map(bill => {
    const financial = financialByBill.get(String(bill._id));
    const raw = parseRaw(bill.rawJson);
    return {
      id: String(bill._id), legacyId: bill.legacyId, billNo: bill.billNo ?? '', date: bill.date ?? '', dateIso: bill.dateIso ?? null,
      billType: 'Field', status: isCompletedBill(bill, raw) ? 'Completed' : String(bill.status ?? ''),
      completionDate: bill.completionDate ?? null, periods: bill.periods ?? [], lines: billLineSummaries(bill, profile),
      financial: financial ? serializeFinancial(financial) : null,
    };
  });
  const latestCategories = new Map<string, LeanDoc>();
  for (const entry of histories) {
    const key = `${entry.financialId ?? entry.billId}:${entry.group}`;
    if (!latestCategories.has(key)) latestCategories.set(key, entry);
  }
  return {
    profile: profileSummary(profile), department,
    config, thresholds: thresholdsView(thresholdData.doc, thresholdData.thresholds),
    financeSummary: financeConfigSummary(config.config, config.periods as FinancePeriod[]),
    bills: billViews, financials: financials.map(serializeFinancial),
    permissionLetters: letters.map(entry => serializePermissionLetter(entry)),
    categories: histories.map(serializeCategoryHistory),
    latestCategories: [...latestCategories.values()].map(serializeCategoryHistory),
    outstandingOverdueCount: outstanding.filter(item => item.deadlineDate && validIsoDate(item.deadlineDate) && todayIso() > item.deadlineDate).length,
    report: {
      completedBills: financials.filter(doc => doc.status === 'Completed').length,
      totalCashReceiptPaise: financials.filter(doc => doc.status === 'Completed').reduce((sum, doc) => sum + Number(latestVersion(doc)?.calculation?.cashReceiptPaise ?? 0), 0),
      totalCommissionPaise: financials.filter(doc => doc.status === 'Completed').reduce((sum, doc) => sum + Number(latestVersion(doc)?.calculation?.commissionPaise ?? 0), 0),
      totalAllowancePaise: financials.filter(doc => doc.status === 'Completed').reduce((sum, doc) => sum + Number(latestVersion(doc)?.calculation?.allowancePaise ?? 0), 0),
      permissionLetters: letters.length, usedPermissionLetters: letters.filter(entry => entry.status === 'Used').length,
      outstandingDebtPaise: financials.filter(doc => doc.status === 'Completed').reduce((sum, doc) => sum + Number(latestVersion(doc)?.calculation?.balanceDuePaise ?? 0), 0),
    },
  };
}

export async function billDetailForFinance(profile: LeanDoc, bill: LeanDoc) {
  const [financial, config, thresholds, linesData] = await Promise.all([
    FieldBillFinancial.findOne({billId: bill._id}).lean() as Promise<LeanDoc | null>,
    financeConfigForProfile(profile), thresholdsFor(), fieldBillLinesFor(profile, bill),
  ]);
  const latest = latestVersion(financial);
  return {
    bill: {id: String(bill._id), legacyId: bill.legacyId, billNo: bill.billNo ?? '', date: bill.date ?? '',
      dateIso: bill.dateIso ?? null, status: bill.status ?? '', completionDate: bill.completionDate ?? null,
      billType: bill.billType ?? 'Field', periods: bill.periods ?? []},
    lines: linesData.lines.map(line => ({...line, status: line.returnDate ? 'Returned' : 'Outstanding'})),
    config, thresholds: thresholdsView(thresholds.doc, thresholds.thresholds),
    financial: financial ? serializeFinancial(financial) : null,
    storedInput: latest?.input ?? null,
  };
}

export function classifyBillDateValid(value: unknown): string {
  if (typeof value !== 'string' || !validIsoDate(value)) throw new FinanceError('INVALID_DATE', 'Use a valid YYYY-MM-DD Bill Date.');
  return value;
}

export async function saveFieldBillDraft(profile: LeanDoc, bill: LeanDoc, operationId: string, calculation: FieldBillCalculation, input: FieldBillInput, actorId: unknown) {
  const existingOp = await FieldBillFinancial.findOne({operationId}).lean() as LeanDoc | null;
  if (existingOp && String(existingOp.billId) !== String(bill._id)) throw new FinanceError('IDEMPOTENCY_CONFLICT', 'Operation ID was already used for another Field Bill.', 409);
  const existing = await FieldBillFinancial.findOne({billId: bill._id}).lean() as LeanDoc | null;
  if (existing?.status === 'Completed') throw new FinanceError('BILL_ALREADY_COMPLETED', 'This Field Bill is already completed; use the authorized date revision workflow.', 409);
  if (existingOp && existing && String(existingOp._id) !== String(existing._id)) throw new FinanceError('IDEMPOTENCY_CONFLICT', 'Operation ID belongs to another Field Bill record.', 409);
  const snapshot = versionSnapshot(calculation, input, 1, actorId, 'Draft');
  let doc: LeanDoc | null;
  if (existing) {
    doc = await FieldBillFinancial.findOneAndUpdate({_id: existing._id, status: 'Draft'}, {
      $set: {operationId, billDate: calculation.billDate, currentVersion: 1, versions: [snapshot]},
    }, {new: true}).lean() as LeanDoc | null;
    if (!doc) throw new FinanceError('ENVIRONMENT_CONFLICT', 'Field Bill changed during Draft save. Reload and retry.', 409);
  } else {
    doc = (await FieldBillFinancial.create({billId: bill._id, billLegacyId: bill.legacyId ?? '', profileId: profile._id,
      profileLegacyId: profile.legacyId ?? '', operationId, status: 'Draft', billDate: calculation.billDate, currentVersion: 1, versions: [snapshot]})).toObject();
  }
  return serializeFinancial(doc);
}

export async function completeFieldBill(profile: LeanDoc, bill: LeanDoc, operationId: string, calculation: FieldBillCalculation, input: FieldBillInput, actorId: unknown) {
  const existing = await FieldBillFinancial.findOne({billId: bill._id}).lean() as LeanDoc | null;
  if (existing?.status === 'Completed') {
    if (existing.operationId === operationId) return {created: false, changed: false, financial: serializeFinancial(existing)};
    throw new FinanceError('BILL_ALREADY_COMPLETED', 'This Field Bill is already completed with another operation.', 409);
  }
  const otherOp = await FieldBillFinancial.findOne({operationId}).lean() as LeanDoc | null;
  if (otherOp && String(otherOp.billId) !== String(bill._id)) throw new FinanceError('IDEMPOTENCY_CONFLICT', 'Operation ID was already used for another Field Bill.', 409);
  let resultDoc: LeanDoc | undefined;
  let changed = false;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const current = await FieldBillFinancial.findOne({billId: bill._id}).session(session).lean() as LeanDoc | null;
      if (current?.status === 'Completed') {
        if (current.operationId === operationId) {resultDoc = current; changed = false; return;}
        throw new FinanceError('BILL_ALREADY_COMPLETED', 'This Field Bill is already completed with another operation.', 409);
      }
      const currentProfile = await Profile.findById(profile._id).session(session).lean() as LeanDoc | null;
      if (!currentProfile) throw new FinanceError('NOT_FOUND', 'Profile not found.', 404);
      const actorObjectId = objectIdOf(actorId);
      if (!actorObjectId) throw new FinanceError('UNAUTHENTICATED', 'A recorded operator is required to complete a Field Bill.', 401);
      const financialId: Types.ObjectId = current?._id ? new Types.ObjectId(String(current._id)) : new Types.ObjectId();
      const snapshot = versionSnapshot(calculation, input, 1, actorObjectId, 'Completed');
      if (current) {
        await FieldBillFinancial.updateOne({_id: current._id, status: 'Draft'}, {
          $set: {operationId, status: 'Completed', billDate: calculation.billDate, currentVersion: 1, versions: [snapshot],
            completedAt: new Date(), completedBy: actorObjectId},
        }, {session});
      } else {
        await FieldBillFinancial.create([{_id: financialId, billId: bill._id, billLegacyId: bill.legacyId ?? '', profileId: profile._id,
          profileLegacyId: profile.legacyId ?? '', operationId, status: 'Completed', billDate: calculation.billDate,
          currentVersion: 1, versions: [snapshot], completedAt: new Date(), completedBy: actorObjectId}], {session});
      }
      const profileUpdate = await Profile.updateOne({_id: currentProfile._id, version: currentProfile.version}, {
        $set: {advancePaise: calculation.closingAdvancePaise}, $inc: {version: 1},
      }, {session});
      if (!profileUpdate.modifiedCount) throw new FinanceError('CONCURRENT_UPDATE', 'Profile changed during Bill completion. Reload and retry.', 409);
      if (calculation.cashReceiptPaise > 0) {
        await CashPosition.updateOne({_id: 'primary'}, {$inc: {cashPaise: calculation.cashReceiptPaise}}, {upsert: true, session});
      }
      const priorLedger = await PartnerLedgerEntry.findOne({kind: 'fieldBill', fieldBillId: financialId}).session(session).lean();
      if (!priorLedger) {
        await PartnerLedgerEntry.create([{kind: 'fieldBill', fieldBillId: financialId, billId: bill._id, actorId: actorObjectId,
          profileId: profile._id, date: calculation.billDate, advancePaise: calculation.closingAdvancePaise,
          adjustmentPaise: calculation.cashReceiptPaise, balancePaise: calculation.closingBalancePaise,
          note: `Field Bill ${bill.billNo || bill.legacyId || ''}: Cash Receipt ${formatPaise(calculation.cashReceiptPaise)}, Allowance ${formatPaise(calculation.allowancePaise)}`}], {session});
      }
      const dateUpdate = await Bill.updateOne({_id: bill._id}, {$set: {date: calculation.billDate, dateIso: calculation.billDate,
        status: 'Completed', completionDate: calculation.billDate}}, {session});
      if (!dateUpdate.matchedCount) throw new FinanceError('BILL_NOT_FOUND', 'Bill record was not found.', 404);
      await recordCategoryHistory(profile, bill, financialId, calculation, actorId, session);
      resultDoc = await FieldBillFinancial.findById(financialId).session(session).lean() as LeanDoc;
      changed = true;
    });
    return {created: changed, changed, financial: serializeFinancial(resultDoc!)};
  } finally { await session.endSession(); }
}

export async function reviseFieldBillDate(profile: LeanDoc, bill: LeanDoc, operationId: string, billDate: string, actorId: unknown, overrides: BillCalculationOptions = {}) {
  const existing = await FieldBillFinancial.findOne({billId: bill._id, status: 'Completed'}).lean() as LeanDoc | null;
  if (!existing) throw new FinanceError('BILL_NOT_COMPLETED', 'Complete the Field Bill financially before an authorized Bill Date revision.', 409);
  const existingOp = (existing.versions ?? []).find((version: LeanDoc) => version.operationId === operationId || version.revisionOperationId === operationId);
  if (existingOp) return {changed: false, financial: serializeFinancial(existing)};
  const latest = latestVersion(existing);
  if (!latest) throw new FinanceError('BILL_NOT_COMPLETED', 'Completed Field Bill snapshot is missing.', 409);
  const priorInput = asObject(latest.input);
  const lineAmounts = overrides.lineAmounts ?? (Array.isArray(priorInput.lines) ? (priorInput.lines as LeanDoc[]).map(line => ({itemKey: String(line.itemKey), collectionPaise: Number(line.collectionPaise ?? 0)})) : []);
  const calculated = await calculateBillForProfile(profile, bill, {
    billDate, lineAmounts,
    specialCollections: overrides.specialCollections ?? (Array.isArray(priorInput.specialCollections) ? priorInput.specialCollections as SpecialCollectionInput[] : []),
    manualCashReceiptPaise: overrides.manualCashReceiptPaise ?? null,
    manualZero: overrides.manualZero ?? (asObject(priorInput.manualZero) as Partial<Record<FinanceGroup, ManualZeroInput>>),
    bankPaise: overrides.bankPaise ?? Number(priorInput.bankPaise ?? 0),
    previousAdvancePaise: overrides.previousAdvancePaise ?? Number(priorInput.previousAdvancePaise ?? 0),
    previousBalancePaise: overrides.previousBalancePaise ?? Number(priorInput.previousBalancePaise ?? 0),
  });
  const nextVersion = Number(existing.currentVersion ?? 1) + 1;
  const snapshot = {...versionSnapshot(calculated.calculation, calculated.input, nextVersion, actorId, 'Revision'), revisionOperationId: operationId, revisionReason: 'Authorized Bill Date correction'};
  let result: LeanDoc | null = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const updated = await FieldBillFinancial.updateOne({_id: existing._id, status: 'Completed', currentVersion: existing.currentVersion}, {
        $set: {billDate, currentVersion: nextVersion}, $push: {versions: snapshot},
      }, {session});
      if (!updated.modifiedCount) throw new FinanceError('CONCURRENT_UPDATE', 'Field Bill changed during date revision. Reload and retry.', 409);
      await Bill.updateOne({_id: bill._id}, {$set: {date: billDate, dateIso: billDate}}, {session});
      await recordCategoryHistory(profile, bill, existing._id, calculated.calculation, actorId, session);
      result = await FieldBillFinancial.findById(existing._id).session(session).lean() as LeanDoc | null;
    });
    return {changed: true, financial: serializeFinancial(result!)};
  } finally { await session.endSession(); }
}

export interface PermissionLetterAttachInput {
  operationId: string;
  financialId?: string;
  billId?: string;
  fileName: string;
  mimeType: string;
  contentBase64: string;
  note?: string;
}

const ALLOWED_LETTER_MIME = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);
const MAX_LETTER_BYTES = 512 * 1024;

function attachmentTypeMatches(bytes: Buffer, mimeType: string): boolean {
  if (mimeType === 'application/pdf') return bytes.subarray(0, 5).toString('latin1') === '%PDF-';
  if (mimeType === 'image/png') return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mimeType === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === 'image/webp') return bytes.length >= 12 && bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP';
  return false;
}

function safeAttachmentFileName(value: string): string {
  const fileName = value.trim();
  if (!fileName || fileName.length > 200) throw new FinanceError('INVALID_ATTACHMENT', 'Attachment file name is required and must be at most 200 characters.');
  if (fileName === '.' || fileName === '..' || /[\\/\x00-\x1f\x7f]/.test(fileName)) {
    throw new FinanceError('INVALID_ATTACHMENT', 'Attachment file name must not contain path separators or control characters.');
  }
  return fileName;
}

export async function attachPermissionLetter(profile: LeanDoc, input: PermissionLetterAttachInput, actorId: unknown) {
  const existing = await PermissionLetter.findOne({operationId: input.operationId}).lean() as LeanDoc | null;
  if (existing) {
    if (String(existing.profileId) !== String(profile._id)) throw new FinanceError('IDEMPOTENCY_CONFLICT', 'Operation ID was already used for another Permission Letter.', 409);
    return {created: false, letter: serializePermissionLetter(existing)};
  }
  const mimeType = String(input.mimeType ?? '').trim().toLowerCase();
  if (!ALLOWED_LETTER_MIME.has(mimeType)) throw new FinanceError('UNSUPPORTED_ATTACHMENT', 'Permission Letter must be a PDF, PNG, JPEG or WebP attachment.');
  const rawContent = String(input.contentBase64 ?? '');
  const dataUri = /^data:([^;,]+);base64,/i.exec(rawContent);
  if (dataUri && dataUri[1].toLowerCase() !== mimeType) throw new FinanceError('ATTACHMENT_TYPE_MISMATCH', 'Attachment data URI type does not match its declared MIME type.');
  const base64 = rawContent.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  if (!base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new FinanceError('INVALID_ATTACHMENT', 'Attachment content must be valid base64.');
  const bytes = Buffer.from(base64, 'base64');
  if (!bytes.length || bytes.length > MAX_LETTER_BYTES) throw new FinanceError('ATTACHMENT_SIZE', 'Permission Letter attachment must be between 1 byte and 512 KB.');
  if (bytes.toString('base64').replace(/=+$/, '') !== base64.replace(/=+$/, '')) throw new FinanceError('INVALID_ATTACHMENT', 'Attachment content must be canonical base64.');
  if (!attachmentTypeMatches(bytes, mimeType)) throw new FinanceError('ATTACHMENT_TYPE_MISMATCH', 'Attachment content does not match its declared PDF, PNG, JPEG or WebP type.');
  const fileName = safeAttachmentFileName(input.fileName);
  let financial: LeanDoc | null = null;
  if (input.financialId && Types.ObjectId.isValid(input.financialId)) {
    financial = await FieldBillFinancial.findOne({_id: input.financialId, profileId: profile._id, status: 'Completed'}).lean() as LeanDoc | null;
    if (!financial) throw new FinanceError('FINANCIAL_NOT_FOUND', 'Completed Debt financial record was not found for this Profile.', 404);
  } else {
    const completed = await FieldBillFinancial.find({profileId: profile._id, status: 'Completed'}).sort({completedAt: -1, _id: -1}).lean() as LeanDoc[];
    for (const doc of completed) {
      const calc = latestVersion(doc)?.calculation as FieldBillCalculation | undefined;
      if (Number(calc?.balanceDuePaise ?? 0) > 0) {financial = doc; break;}
    }
    if (!financial) throw new FinanceError('NO_OUTSTANDING_DEBT', 'No completed Field Bill with outstanding Debt exists for this Permission Letter.', 409);
  }
  const calc = latestVersion(financial)?.calculation as FieldBillCalculation | undefined;
  if (Number(calc?.balanceDuePaise ?? 0) <= 0) throw new FinanceError('NO_OUTSTANDING_DEBT', 'Permission Letter requires an outstanding Debt balance.', 409);
  if (input.billId && String(financial.billId) !== input.billId) throw new FinanceError('BILL_MISMATCH', 'Selected Bill does not match the outstanding Debt record.');
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  const now = new Date();
  const actorObjectId = objectIdOf(actorId);
  if (!actorObjectId) throw new FinanceError('UNAUTHENTICATED', 'A recorded operator is required to attach a Permission Letter.', 401);
  const doc = (await PermissionLetter.create({operationId: input.operationId, profileId: profile._id, profileLegacyId: profile.legacyId ?? '',
    billId: financial.billId, financialId: financial._id,
    attachment: {fileName, mimeType, sizeBytes: bytes.length, sha256, contentBase64: base64},
    note: String(input.note ?? '').trim(), status: 'Attached', attachedBy: actorObjectId,
    events: [{type: 'Attached', at: now.toISOString(), by: String(actorObjectId), note: String(input.note ?? '').trim()}]})).toObject();
  return {created: true, letter: serializePermissionLetter(doc)};
}

export async function donePermissionLetter(letterId: string, actorId: unknown) {
  if (!Types.ObjectId.isValid(letterId)) throw new FinanceError('NOT_FOUND', 'Permission Letter not found.', 404);
  const letter = await PermissionLetter.findById(letterId).lean() as LeanDoc | null;
  if (!letter) throw new FinanceError('NOT_FOUND', 'Permission Letter not found.', 404);
  if (letter.status === 'Done') return {changed: false, letter: serializePermissionLetter(letter)};
  if (letter.status === 'Used') throw new FinanceError('LETTER_ALREADY_USED', 'A used Permission Letter cannot be marked Done again.', 409);
  const now = new Date();
  const actorObjectId = objectIdOf(actorId);
  if (!actorObjectId) throw new FinanceError('UNAUTHENTICATED', 'A recorded operator is required for Permission Letter Done.', 401);
  const updated = await PermissionLetter.findOneAndUpdate({_id: letterId, status: 'Attached'}, {
    $set: {status: 'Done', doneBy: actorObjectId, doneAt: now},
    $push: {events: {type: 'Done', at: now.toISOString(), by: String(actorObjectId), note: 'Permission Letter confirmed Done'}},
  }, {new: true}).lean() as LeanDoc | null;
  if (!updated) throw new FinanceError('CONCURRENT_UPDATE', 'Permission Letter changed during Done confirmation. Reload and retry.', 409);
  return {changed: true, letter: serializePermissionLetter(updated)};
}

export async function permissionLetterAttachment(letterId: string) {
  if (!Types.ObjectId.isValid(letterId)) throw new FinanceError('NOT_FOUND', 'Permission Letter not found.', 404);
  const letter = await PermissionLetter.findById(letterId).lean() as LeanDoc | null;
  if (!letter) throw new FinanceError('NOT_FOUND', 'Permission Letter not found.', 404);
  return {letter: serializePermissionLetter(letter), contentBase64: letter.attachment?.contentBase64 ?? ''};
}

export async function financeReports(search = '') {
  const term = search.trim();
  const profiles = await Profile.find(term ? {$or: [{name: {$regex: term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i'}}, {legacyId: {$regex: term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i'}}]} : {})
    .sort({name: 1, _id: 1}).limit(100).lean() as LeanDoc[];
  const profileIds = profiles.map(profile => profile._id);
  const [financials, letters, categories] = await Promise.all([
    FieldBillFinancial.find({profileId: {$in: profileIds}}).sort({completedAt: -1, _id: -1}).limit(500).lean() as Promise<LeanDoc[]>,
    PermissionLetter.find({profileId: {$in: profileIds}}).sort({createdAt: -1, _id: -1}).limit(500).lean() as Promise<LeanDoc[]>,
    CategoryHistory.find({profileId: {$in: profileIds}}).sort({createdAt: -1, _id: -1}).limit(500).lean() as Promise<LeanDoc[]>,
  ]);
  return {generatedAt: new Date().toISOString(), profiles: profiles.map(profileSummary),
    financials: financials.map(doc => ({...serializeFinancial(doc), profileName: profiles.find(profile => String(profile._id) === String(doc.profileId))?.name ?? ''})),
    permissionLetters: letters.map(entry => serializePermissionLetter(entry)), categories: categories.map(serializeCategoryHistory)};
}

type FinancePolicy = {can: (nodeId: Capability, operation: 'view' | 'operate', record?: {profileId?: string; departmentId?: string}) => boolean};

export async function canOperateFinance(policy: FinancePolicy, user: {activeDepartmentId?: unknown}, profile: LeanDoc, capability: Capability = FINANCE_CAPABILITY_OPERATE): Promise<boolean> {
  if (!policy.can(capability, 'operate', profileRecord(profile))) return false;
  if (!user.activeDepartmentId) return false;
  const department = await Department.findById(user.activeDepartmentId, {category: 1}).lean();
  if (!department) return false;
  return !['field-executive', 'pro'].includes(String(department.category ?? ''));
}

export async function canViewFinance(policy: FinancePolicy, profile: LeanDoc): Promise<boolean> {
  return policy.can(FINANCE_CAPABILITY_VIEW, 'view', profileRecord(profile));
}
