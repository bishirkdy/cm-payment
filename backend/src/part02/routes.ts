import {Router, type Request} from 'express';
import mongoose, {Types} from 'mongoose';
import {z} from 'zod';
import {adminOnly, authenticate, isLegacyReadOnly, actorId } from '../auth.js';
import {
  AdminHistory, CashPosition, Department, DepartmentLabelMapping, PartnerLedgerEntry, Profile, SlrAgreement, SlrPayment,
} from '../models.js';
import {MoneyError, formatPaise, parseRupeesToPaise} from '../domain/money.js';
import {todayIso, toLegacyDate, validIsoDate, type SlrScheduleType} from '../domain/dates.js';
import {computeSlrPayment, slrEligibleForNewAgreement, slrNext} from '../domain/slr.js';
import type {Capability} from '../permissions/policy.js';
import {policyFor, type UserIdentity} from '../permissions/service.js';
import {
  attendanceForProfile, boxHistoryForProfile, calendarForProfile, collectionsForProfile, departmentForProfile, profileRecord, profileSummary,
  resolveProfile, sectionsDataForProfile, serializeSlrAgreement, slrEligibilityFor, type LeanDoc,
} from './views.js';
import {searchRecords} from '../domain/search.js';

export const part02Routes = Router();
const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const fail = (status: number, code: string, message: string) => Object.assign(Error(message), {status, code});
const exportFormats = ['print', 'download', 'share'] as const;
type ExportFormat = typeof exportFormats[number];

function requireMigrated() {
  if (isLegacyReadOnly()) throw fail(409, 'LEGACY_READ_ONLY', 'This Part 02 view is available after the verified migration.');
}

async function profileFromParam(req: Request, profileId: string): Promise<LeanDoc> {
  if (profileId === 'me') {
    const ownLegacyId = resProfileId(req);
    if (!ownLegacyId) throw fail(409, 'PROFILE_UNMAPPED', 'No Profile is assigned to this user.');
    const own = await Profile.findOne({legacyId: ownLegacyId}).lean();
    if (!own) throw fail(404, 'NOT_FOUND', 'Assigned Profile was not found.');
    return own as LeanDoc;
  }
  const profile = await resolveProfile(profileId);
  if (!profile) throw fail(404, 'NOT_FOUND', 'Profile not found.');
  return profile;
}

function currentUser(req: Request): UserIdentity {
  const user = (req as Request & {res?: {locals?: {user?: UserIdentity}}}).res?.locals?.user;
  if (!user) throw fail(401, 'UNAUTHENTICATED', 'Authentication is required.');
  return user;
}

function resProfileId(req: Request): string | null {
  const user = (req as Request & {res?: {locals?: {user?: UserIdentity}}}).res?.locals?.user;
  return user?.profileId ? String(user.profileId) : null;
}

function requireSectionAccess(policy: Awaited<ReturnType<typeof policyFor>>, capability: string, profile: LeanDoc) {
  if (!policy.can(capability as Capability, 'view', profileRecord(profile))) throw fail(403, 'FORBIDDEN', 'This Profile section is not permitted.');
}

async function sectionsFor(req: Request, profile: LeanDoc) {
  const policy = await policyFor(currentUser(req));
  const data = await sectionsDataForProfile(profile);
  const visible = data.sections.filter(section => policy.can(section.capability as Capability, 'view', profileRecord(profile)));
  if (!visible.length) throw fail(403, 'FORBIDDEN', 'No Profile section is permitted for this Profile.');
  return {profile: data.summary, sections: visible, visibleCapabilities: visible.map(section => section.capability)};
}

part02Routes.get('/profiles/:profileId/sections', authenticate, async (req, res) => {
  requireMigrated();
  const profile = await profileFromParam(req, z.string().max(120).parse(req.params.profileId));
  res.json(await sectionsFor(req, profile));
});

part02Routes.get('/profiles/:profileId/calendar', authenticate, async (req, res) => {
  requireMigrated();
  const profile = await profileFromParam(req, z.string().max(120).parse(req.params.profileId));
  const policy = await policyFor(res.locals.user);
  requireSectionAccess(policy, 'contacts.profile.calendar', profile);
  res.json({profile: profileSummary(profile), calendar: await calendarForProfile(profile)});
});

part02Routes.get('/profiles/:profileId/attendance', authenticate, async (req, res) => {
  requireMigrated();
  const profile = await profileFromParam(req, z.string().max(120).parse(req.params.profileId));
  const policy = await policyFor(res.locals.user);
  requireSectionAccess(policy, 'contacts.profile.attendance', profile);
  res.json({profile: profileSummary(profile), periods: await attendanceForProfile(profile), generatedAt: new Date().toISOString()});
});

part02Routes.get('/profiles/:profileId/attendance/export', authenticate, async (req, res) => {
  requireMigrated();
  const format = z.enum(exportFormats).parse(req.query.format) as ExportFormat;
  const profile = await profileFromParam(req, z.string().max(120).parse(req.params.profileId));
  const policy = await policyFor(res.locals.user);
  requireSectionAccess(policy, `contacts.profile.attendance.${format}`, profile);
  const periods = await attendanceForProfile(profile);
  const headers = ['Period', 'Profile Name', 'Attendance Date', 'Bill No', 'Other Bills On Date', 'Pending Attendance'];
  const rows = periods.flatMap(report => report.rows.length
    ? report.rows.map(row => [report.period, profile.name, row.date, row.billNo, row.otherBills.map(bill => bill.billNo).join(', ') || '—', row === report.rows[0] ? report.pendingSummary : '—'])
    : [[report.period, profile.name, 'Not Attended', '—', '—', report.pendingSummary]]);
  res.json({format, title: `Attendance — ${profile.name}`, filename: `attendance-${profile.legacyId ?? String(profile._id)}`, generatedAt: new Date().toISOString(), headers, rows, periods});
});

part02Routes.get('/boxes/history', authenticate, async (req, res) => {
  requireMigrated();
  const profileId = z.string().min(1).max(120).parse(req.query.profileId);
  const profile = await profileFromParam(req, profileId);
  const policy = await policyFor(res.locals.user);
  if (!policy.can('inventory.boxes.history', 'view', profileRecord(profile))) throw fail(403, 'FORBIDDEN', 'Box History requires authorized view access.');
  res.json({profile: profileSummary(profile), boxes: await boxHistoryForProfile(profile)});
});


part02Routes.get('/search', authenticate, async (req, res) => {
  if (isLegacyReadOnly()) throw fail(409, 'LEGACY_READ_ONLY', 'Search is available after the verified migration.');
  const kind = z.enum(['location', 'book', 'leaf', 'digital']).parse(req.query.kind ?? 'book');
  const q = z.string().max(120).default('').parse(req.query.q ?? '');
  const policy = await policyFor(res.locals.user);
  if (!policy.can('search', 'view')) throw fail(403, 'FORBIDDEN', 'Search access is not permitted.');
  res.json(await searchRecords(kind, q, policy, 100));
});
part02Routes.get('/boxes/history/export', authenticate, async (req, res) => {
  requireMigrated();
  const format = z.enum(exportFormats).parse(req.query.format) as ExportFormat;
  const profile = await profileFromParam(req, z.string().min(1).max(120).parse(req.query.profileId));
  const policy = await policyFor(res.locals.user);
  if (!policy.can(`inventory.boxes.history.${format}` as Capability, 'view', profileRecord(profile))) throw fail(403, 'FORBIDDEN', 'Box History export access is not permitted.');
  const boxes = await boxHistoryForProfile(profile);
  const headers = ['Date', 'Returned Box', 'Customer Issued', 'Customer Returned', 'Lost Return', 'Balance In Hand', 'Box Issued'];
  res.json({format, title: `Box History — ${profile.name}`, filename: `box-history-${profile.legacyId ?? String(profile._id)}`, generatedAt: new Date().toISOString(),
    headers, rows: boxes.map(box => [box.date, box.returned || '—', box.customerIssued || '—', box.customerReturned || '—', box.lostReturn || '—', box.balance, box.boxIssued || '—']), boxes});
});

async function collectionView(req: Request, kind: 'tracking'): Promise<LeanDoc>;
async function collectionView(req: Request, kind: 'byOthers'): Promise<LeanDoc>;
async function collectionView(req: Request, kind: 'tracking' | 'byOthers'): Promise<LeanDoc> {
  requireMigrated();
  const profile = await profileFromParam(req, z.string().min(1).max(120).parse(req.query.profileId));
  const policy = await policyFor(currentUser(req));
  const capability = kind === 'tracking' ? 'inventory.boxes.collectionTracking' : 'inventory.boxes.collectedByOthers';
  if (!policy.can(capability, 'view', profileRecord(profile))) throw fail(403, 'FORBIDDEN', 'Collection view requires authorized access.');
  const view = await collectionsForProfile(profile);
  const from = typeof req.query.from === 'string' && req.query.from ? z.string().refine(validIsoDate, 'Use YYYY-MM-DD').parse(req.query.from) : null;
  const to = typeof req.query.to === 'string' && req.query.to ? z.string().refine(validIsoDate, 'Use YYYY-MM-DD').parse(req.query.to) : null;
  if (from && to && from > to) throw fail(400, 'INVALID_RANGE', 'From date cannot be after To date.');
  const result = kind === 'tracking' ? view.tracking : view.byOthers;
  const rows = result.rows.filter(row => (!from || row.date >= from) && (!to || row.date <= to));
  return {profile: result.profile, rows, totalPaise: rows.reduce((total, row) => total + row.amountPaise, 0), from, to};
}

part02Routes.get('/collections/tracking', authenticate, async (req, res) => {
  res.json(await collectionView(req, 'tracking'));
});

part02Routes.get('/collections/tracking/export', authenticate, async (req, res) => {
  const format = z.enum(exportFormats).parse(req.query.format) as ExportFormat;
  const data = await collectionView(req, 'tracking');
  const policy = await policyFor(res.locals.user);
  const profile = await profileFromParam(req, z.string().min(1).max(120).parse(req.query.profileId));
  if (!policy.can(`inventory.boxes.collectionTracking.${format}` as Capability, 'view', profileRecord(profile))) throw fail(403, 'FORBIDDEN', 'Collection Tracking export access is not permitted.');
  const headers = ['Date', 'Time', 'Customer Name', 'Mobile Number', 'Customer Owner', 'Collected By', 'Amount'];
  res.json({...data, format, title: `Collection Tracking — ${profile.name}`, filename: `collection-tracking-${profile.legacyId ?? String(profile._id)}`, generatedAt: new Date().toISOString(),
    headers, rows: data.rows.map((row: LeanDoc) => [row.date, row.time, row.customerName, row.mobile, row.ownerProfileName, row.collectedByName, formatPaise(row.amountPaise)])});
});

part02Routes.get('/collections/by-others', authenticate, async (req, res) => {
  res.json(await collectionView(req, 'byOthers'));
});

part02Routes.get('/collections/by-others/export', authenticate, async (req, res) => {
  const format = z.enum(exportFormats).parse(req.query.format) as ExportFormat;
  const data = await collectionView(req, 'byOthers');
  const policy = await policyFor(res.locals.user);
  const profile = await profileFromParam(req, z.string().min(1).max(120).parse(req.query.profileId));
  if (!policy.can(`inventory.boxes.collectedByOthers.${format}` as Capability, 'view', profileRecord(profile))) throw fail(403, 'FORBIDDEN', 'Collected by Others export access is not permitted.');
  const headers = ['Date', 'Time', 'Collected By', 'Customer Owner', 'Customer Name', 'Mobile Number', 'Amount'];
  res.json({...data, format, title: `Collected by Others — ${profile.name}`, filename: `collected-by-others-${profile.legacyId ?? String(profile._id)}`, generatedAt: new Date().toISOString(),
    headers, rows: data.rows.map((row: LeanDoc) => [row.date, row.time, row.collector, row.ownerProfileName, row.customerName, row.mobile, formatPaise(row.amountPaise)])});
});

// ----- SLR Advance -----

part02Routes.get('/slr/profiles', authenticate, async (req, res) => {
  requireMigrated();
  const policy = await policyFor(res.locals.user);
  if (!policy.can('transactions.slr', 'view')) throw fail(403, 'FORBIDDEN', 'SLR Advance is not available to this user.');
  const search = z.string().max(100).default('').parse(req.query.search).trim().toLocaleLowerCase();
  const departments = await Department.find({category: {$in: ['field-executive', 'pro']}}).lean();
  const departmentById = new Map(departments.map(department => [String(department._id), department]));
  const profiles = await Profile.find({departmentId: {$in: departments.map(department => department._id)}, status: {$ne: 'Archive'}}).sort({name: 1, _id: 1}).lean();
  const agreements = await SlrAgreement.find({profileId: {$in: profiles.map(profile => profile._id)}}, {profileId: 1, remainingPaise: 1, next: 1}).lean();
  const byProfile = new Map<string, Array<{remainingPaise: number; next: string}>>();
  for (const agreement of agreements) {
    const key = String(agreement.profileId);
    if (!byProfile.has(key)) byProfile.set(key, []);
    byProfile.get(key)!.push({remainingPaise: agreement.remainingPaise ?? 0, next: agreement.next ?? ''});
  }
  const today = todayIso();
  const rows = (profiles as LeanDoc[]).filter(profile => !policy.can('transactions.slr', 'view', profileRecord(profile)) ? false
      : !search || String(profile.name).toLocaleLowerCase().includes(search) || String(profile.mobile).toLocaleLowerCase().includes(search))
    .slice(0, 100)
    .map(profile => {
      const department = departmentById.get(String(profile.departmentId))!;
      const list = byProfile.get(String(profile._id)) ?? [];
      return {...profileSummary(profile), department: {id: String(department._id), name: department.name, category: department.category},
        eligible: slrEligibleForNewAgreement(list, today), outstandingAgreements: list.filter(item => item.remainingPaise > 0).length};
    });
  res.json({today, profiles: rows});
});

async function agreementsForProfile(profile: LeanDoc, policy: Awaited<ReturnType<typeof policyFor>>) {
  if (!policy.can('transactions.slr', 'view', profileRecord(profile))) throw fail(403, 'FORBIDDEN', 'SLR agreements are not available for this Profile.');
  const agreements = await SlrAgreement.find({profileId: profile._id}).sort({serial: 1, _id: 1}).lean();
  return agreements.map(agreement => serializeSlrAgreement(agreement as LeanDoc, profile.name));
}

part02Routes.get('/slr/agreements', authenticate, async (req, res) => {
  requireMigrated();
  const policy = await policyFor(res.locals.user);
  if (!policy.can('transactions.slr', 'view')) throw fail(403, 'FORBIDDEN', 'SLR Advance is not available to this user.');
  const rawProfileId = z.string().max(120).optional().parse(req.query.profileId);
  if (rawProfileId) {
    const profile = await profileFromParam(req, rawProfileId);
    const agreements = await agreementsForProfile(profile, policy);
    const eligibility = await slrEligibilityFor(profile);
    res.json({profile: profileSummary(profile), eligibleForNewAgreement: eligibility.eligible, categoryEligible: eligibility.categoryEligible,
      scheduleEligible: eligibility.scheduleEligible, agreements});
    return;
  }
  const all = await SlrAgreement.find({}).sort({serial: 1, _id: 1}).limit(500).lean();
  const profileIds = [...new Set(all.map(agreement => String(agreement.profileId)))];
  const profiles = await Profile.find({_id: {$in: profileIds.map(id => new Types.ObjectId(id))}}).lean();
  const byId = new Map(profiles.map(profile => [String(profile._id), profile]));
  const allowed: Array<ReturnType<typeof serializeSlrAgreement>> = [];
  for (const agreement of all) {
    const profile = byId.get(String(agreement.profileId));
    if (!profile) continue;
    if (!policy.can('transactions.slr', 'view', profileRecord(profile))) continue;
    allowed.push(serializeSlrAgreement(agreement as LeanDoc, profile.name));
  }
  res.json({agreements: allowed});
});

part02Routes.post('/slr/agreements', authenticate, async (req, res) => {
  requireMigrated();
  const input = z.object({
    profileId: z.string().min(1).max(120),
    principalAmount: z.union([z.string(), z.number()]),
    installmentAmount: z.union([z.string(), z.number()]),
    n: z.number().int().min(1).max(100000),
    t: z.enum(['Day', 'Week', 'Month', 'Year']),
    start: z.string().refine(validIsoDate, 'Use YYYY-MM-DD'),
  }).strict().parse(req.body);
  const profile = await profileFromParam(req, input.profileId);
  const policy = await policyFor(res.locals.user);
  if (!policy.can('transactions.slr', 'operate', profileRecord(profile))) throw fail(403, 'FORBIDDEN', 'SLR agreement creation is not permitted.');
  const eligibility = await slrEligibilityFor(profile);
  if (!eligibility.categoryEligible) throw fail(409, 'SLR_PROFILE_NOT_ELIGIBLE', 'SLR agreements apply only to eligible Field Executive or PRO Profiles.');
  if (!eligibility.scheduleEligible) throw fail(409, 'SLR_INSTALLMENT_OVERDUE', 'New SLR agreements are blocked while an earlier installment is overdue.');
  let principalPaise: number, installmentPaise: number;
  try {
    principalPaise = parseRupeesToPaise(input.principalAmount, 'Principal amount');
    installmentPaise = parseRupeesToPaise(input.installmentAmount, 'Installment amount');
  } catch (error) {
    if (error instanceof MoneyError) throw fail(400, 'INVALID_AMOUNT', error.message);
    throw error;
  }
  if (principalPaise < 1 || installmentPaise < 1) throw fail(400, 'INVALID_AMOUNT', 'Principal and installment must be greater than zero.');
  if (installmentPaise > principalPaise) throw fail(400, 'INVALID_AMOUNT', 'Installment cannot exceed the principal amount.');
  let next: string;
  try {next = slrNext(input.start, input.n, input.t as SlrScheduleType);}
  catch (error) {throw fail(400, 'INVALID_SCHEDULE', (error as Error).message);}
  const today = todayIso();
  const session = await mongoose.startSession();
  try {
    let createdBody: unknown;
    await session.withTransaction(async () => {
      const currentProfile = await Profile.findById(profile._id).session(session);
      if (!currentProfile || currentProfile.status === 'Archive') throw fail(409, 'SLR_PROFILE_NOT_ELIGIBLE', 'Profile is not active for SLR.');
      const department = currentProfile.departmentId ? await Department.findById(currentProfile.departmentId).session(session).lean() : null;
      if (!department || !['field-executive', 'pro'].includes(department.category)) throw fail(409, 'SLR_PROFILE_NOT_ELIGIBLE', 'SLR agreements apply only to eligible Field Executive or PRO Profiles.');
      const existing = await SlrAgreement.find({profileId: currentProfile._id}, {remainingPaise: 1, next: 1}).session(session).lean();
      if (!slrEligibleForNewAgreement(existing.map(item => ({remainingPaise: item.remainingPaise ?? 0, next: item.next ?? ''})), today))
        throw fail(409, 'SLR_INSTALLMENT_OVERDUE', 'New SLR agreements are blocked while an earlier installment is overdue.');
      const last = await SlrAgreement.findOne({}, {serial: 1}).sort({serial: -1}).session(session).lean();
      const serial = Math.max(0, Number(last?.serial) || 0) + 1;
      const id = new Types.ObjectId();
      const [agreement] = await SlrAgreement.create([{_id: id, legacyId: `SLR_${id.toHexString()}`, profileLegacyId: currentProfile.legacyId ?? '', profileId: currentProfile._id,
        serial, date: today, principalPaise, remainingPaise: principalPaise, installmentPaise, n: input.n, t: input.t, start: input.start, next,
        partialPaise: 0, cycle: 1, history: [], creationReceiptId: `SLRC_${id.toHexString()}`, version: 0}], {session});
      createdBody = {agreement: serializeSlrAgreement(agreement.toObject() as LeanDoc, currentProfile.name, today)};
    });
    res.status(201).json(createdBody);
  } finally {await session.endSession();}
});

const optionalAmount = z.union([z.string(), z.number()]).nullable().optional();
const paymentInput = z.object({
  operationId: z.string().min(1).max(100),
  cashAmount: optionalAmount,
  voucherAmount: optionalAmount,
  transferAmount: optionalAmount,
}).strict();

function parseOptionalAmount(value: string | number | null | undefined, label: string): number {
  if (value === undefined || value === null || value === '') return 0;
  try {return parseRupeesToPaise(value, label);}
  catch (error) {if (error instanceof MoneyError) throw fail(400, 'INVALID_AMOUNT', error.message); throw error;}
}

part02Routes.post('/slr/agreements/:id/payments', authenticate, async (req, res) => {
  requireMigrated();
  const agreementId = z.string().regex(/^[a-f\d]{24}$/i).parse(req.params.id);
  const input = paymentInput.parse(req.body);
  const cashPaise = parseOptionalAmount(input.cashAmount, 'Cash amount');
  const voucherPaise = parseOptionalAmount(input.voucherAmount, 'Voucher amount');
  const transferPaise = parseOptionalAmount(input.transferAmount, 'Transfer amount');
  const agreementBefore = await SlrAgreement.findById(agreementId).lean();
  if (!agreementBefore) throw fail(404, 'NOT_FOUND', 'SLR agreement not found.');
  const profileBefore = await Profile.findById(agreementBefore.profileId).lean();
  if (!profileBefore) throw fail(404, 'NOT_FOUND', 'Agreement Profile was not found.');
  const policy = await policyFor(res.locals.user);
  if (!policy.can('transactions.slr.pay', 'operate', profileRecord(profileBefore as LeanDoc))) throw fail(403, 'FORBIDDEN', 'SLR payment access is not permitted.');
  const departmentBefore = await departmentForProfile(profileBefore as LeanDoc);
  if (!departmentBefore || !['field-executive', 'pro'].includes(departmentBefore.category) || profileBefore.status === 'Archive')
    throw fail(409, 'SLR_PROFILE_NOT_ELIGIBLE', 'Payments are allowed only for an operationally eligible SLR Profile.');
  if ((agreementBefore.remainingPaise ?? 0) <= 0) throw fail(409, 'SLR_COMPLETED', 'This SLR agreement is already fully paid.');
  const today = todayIso();
  const legacyDate = toLegacyDate(today);
  const session = await mongoose.startSession();
  let replayBody: unknown = null;
  let createdBody: unknown = null;
  try {
    await session.withTransaction(async () => {
      const existingPayment = await SlrPayment.findOne({operationId: input.operationId}).session(session);
      if (existingPayment) {
        if (String(existingPayment.agreementId) !== agreementId || String(existingPayment.profileId) !== String(profileBefore._id)
          || existingPayment.cashPaise !== cashPaise || existingPayment.voucherPaise !== voucherPaise || existingPayment.transferPaise !== transferPaise)
          throw fail(409, 'IDEMPOTENCY_CONFLICT', 'Operation ID was already used for a different SLR payment.');
        const agreement = await SlrAgreement.findById(agreementId).session(session).lean();
        let receipt;
        try {receipt = existingPayment.rawJson ? JSON.parse(existingPayment.rawJson) : null;} catch {receipt = null;}
        replayBody = {agreement: agreement ? serializeSlrAgreement(agreement as LeanDoc, profileBefore.name, today) : null, receipt};
        return;
      }
      const agreement = await SlrAgreement.findById(agreementId).session(session);
      if (!agreement) throw fail(404, 'NOT_FOUND', 'SLR agreement not found.');
      const profile = await Profile.findById(agreement.profileId).session(session);
      if (!profile) throw fail(404, 'NOT_FOUND', 'Agreement Profile was not found.');
      const department = profile.departmentId ? await Department.findById(profile.departmentId).session(session).lean() : null;
      if (!department || !['field-executive', 'pro'].includes(department.category) || profile.status === 'Archive')
        throw fail(409, 'SLR_PROFILE_NOT_ELIGIBLE', 'Payments are allowed only for an operationally eligible SLR Profile.');
      if (agreement.remainingPaise <= 0) throw fail(409, 'SLR_COMPLETED', 'This SLR agreement is already fully paid.');
      let computation;
      try {computation = computeSlrPayment(agreement as unknown as Parameters<typeof computeSlrPayment>[0],
        {cashPaise, voucherPaise, transferPaise}, profile.advancePaise);}
      catch (error) {
        const message = error instanceof Error ? error.message : 'Invalid SLR payment';
        if (/Insufficient Advance Balance/i.test(message)) throw fail(409, 'INSUFFICIENT_ADVANCE', message);
        if (/already fully paid/i.test(message)) throw fail(409, 'SLR_COMPLETED', message);
        throw fail(400, 'INVALID_SLR_PAYMENT', message);
      }
      const expectedAdvancePaise = profile.advancePaise - transferPaise + computation.excessPaise;
      if (!Number.isSafeInteger(expectedAdvancePaise) || expectedAdvancePaise < 0) throw fail(400, 'INVALID_SLR_PAYMENT', 'Advance balance cannot be negative.');
      const newAdvancePaise = expectedAdvancePaise;
      const paymentId = new Types.ObjectId();
      const receiptId = `SLRP_${paymentId.toHexString()}`;
      if (cashPaise || voucherPaise) {
        const cashPosition = await CashPosition.findById('primary').session(session).lean();
        const beforeCash = cashPosition?.cashPaise ?? 0;
        const beforeVoucher = cashPosition?.voucherPaise ?? 0;
        if (![beforeCash, beforeVoucher].every(value => Number.isSafeInteger(value) && value >= 0)) throw fail(409, 'CASH_RECONCILIATION', 'Handover funds require reconciliation.');
        const afterCash = beforeCash + cashPaise;
        const afterVoucher = beforeVoucher + voucherPaise;
        if (!Number.isSafeInteger(afterCash) || !Number.isSafeInteger(afterVoucher)) throw fail(400, 'AMOUNT_RANGE', 'Amount exceeds supported range.');
        const cashUpdate = await CashPosition.updateOne({_id: 'primary'}, {$set: {cashPaise: afterCash, voucherPaise: afterVoucher}}, {upsert: true, session});
        if (!cashUpdate.matchedCount && !cashUpdate.upsertedCount) throw fail(409, 'CASH_RECONCILIATION', 'Handover funds were not updated.');
        const reconciled = await CashPosition.findById('primary').session(session).lean();
        if ((reconciled?.cashPaise ?? 0) - beforeCash !== cashPaise || (reconciled?.voucherPaise ?? 0) - beforeVoucher !== voucherPaise)
          throw fail(409, 'CASH_RECONCILIATION', 'SLR funds reconciliation failed.');
      }
      const profileUpdate = await Profile.updateOne({_id: profile._id, version: profile.version}, {$set: {advancePaise: newAdvancePaise}, $inc: {version: 1}}, {session});
      if (!profileUpdate.modifiedCount) throw fail(409, 'CONCURRENT_UPDATE', 'Profile changed during the SLR payment; reload and try again.');
      const receipt = {
        id: receiptId, date: legacyDate, iso: today, capturedAt: today, name: profile.name, serial: agreement.serial,
        cashPaise, voucherPaise, transferPaise, receivedPaise: computation.totalReceivedPaise,
        totalPaise: computation.appliedPaise, appliedPaise: computation.appliedPaise, excessPaise: computation.excessPaise,
        duePaiseBefore: computation.duePaiseBefore, installmentPaise: agreement.installmentPaise, principalPaise: agreement.principalPaise,
        outstandingPaise: computation.remainingPaise, next: computation.previousNext, nextPayment: computation.nextPayment, scheduleLabel: computation.previousNext,
      };
      const historyEntry = {
        receiptId, date: legacyDate, capturedAt: today, cashPaise, voucherPaise, transferPaise, totalPaise: computation.totalReceivedPaise,
        appliedPaise: computation.appliedPaise, excessPaise: computation.excessPaise, principalPaise: agreement.principalPaise,
        outstandingPaise: computation.remainingPaise, duePaiseBefore: computation.duePaiseBefore, installmentPaise: agreement.installmentPaise,
        scheduleLabel: computation.previousNext, nextPayment: computation.nextPayment, note: '', actorId: actorId(res.locals.user), rawJson: JSON.stringify(receipt),
      };
      const agreementUpdate = await SlrAgreement.updateOne({_id: agreement._id, version: agreement.version}, {$set: {
        remainingPaise: computation.remainingPaise, partialPaise: computation.partialPaise, cycle: computation.cycle, next: computation.next,
      }, $push: {history: historyEntry}, $inc: {version: 1}}, {session});
      if (!agreementUpdate.modifiedCount) throw fail(409, 'CONCURRENT_UPDATE', 'SLR agreement changed during payment; reload and try again.');
      if (transferPaise > 0) {
        await PartnerLedgerEntry.create([{profileId: profile._id, kind: 'slrTransfer', slrAgreementId: agreement._id, actorId: actorId(res.locals.user),
          date: legacyDate, advancePaise: profile.advancePaise - transferPaise, adjustmentPaise: transferPaise, balancePaise: 0,
          note: `Transferred to SLR Advance — Agreement ${agreement.serial} — ₹${formatPaise(transferPaise)}`}], {session});
      }
      if (computation.excessPaise > 0) {
        await PartnerLedgerEntry.create([{profileId: profile._id, kind: 'slrExcess', slrAgreementId: agreement._id, actorId: actorId(res.locals.user),
          date: legacyDate, advancePaise: newAdvancePaise, adjustmentPaise: computation.excessPaise, balancePaise: 0,
          note: `By Agreement No. ${agreement.serial} — ₹${formatPaise(computation.excessPaise)}`}], {session});
      }
      await SlrPayment.create([{_id: paymentId, operationId: input.operationId, agreementId: agreement._id, profileId: profile._id, receiptId,
        date: legacyDate, capturedAt: today, cashPaise, voucherPaise, transferPaise, totalPaise: computation.totalReceivedPaise,
        appliedPaise: computation.appliedPaise, excessPaise: computation.excessPaise, duePaiseBefore: computation.duePaiseBefore,
        outstandingAfterPaise: computation.remainingPaise, actorId: actorId(res.locals.user), rawJson: JSON.stringify(receipt)}], {session});
      const updatedAgreement = {...agreement.toObject(), remainingPaise: computation.remainingPaise, partialPaise: computation.partialPaise,
        cycle: computation.cycle, next: computation.next, version: (agreement.version ?? 0) + 1, history: [...(agreement.history ?? []), historyEntry]};
      createdBody = {agreement: serializeSlrAgreement(updatedAgreement as LeanDoc, profile.name, today), receipt};
    });
    if (replayBody) {res.json(replayBody); return;}
    res.status(201).json(createdBody);
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 11000 && input.operationId) {
      const existing = await SlrPayment.findOne({operationId: input.operationId});
      if (existing) {
        if (String(existing.agreementId) !== agreementId || String(existing.profileId) !== String(profileBefore._id)
          || existing.cashPaise !== cashPaise || existing.voucherPaise !== voucherPaise || existing.transferPaise !== transferPaise) {
          res.status(409).json({code: 'IDEMPOTENCY_CONFLICT'}); return;
        }
        let receipt = null;
        try {receipt = existing.rawJson ? JSON.parse(existing.rawJson) : null;} catch {receipt = null;}
        const agreement = await SlrAgreement.findById(agreementId).lean();
        res.json({agreement: agreement ? serializeSlrAgreement(agreement as LeanDoc, profileBefore.name, today) : null, receipt});
        return;
      }
    }
    throw error;
  } finally {await session.endSession();}
});

// ----- Admin raw Department label mapping -----

const labelMappingInput = z.object({label: z.string().min(1).max(200), departmentId: objectId}).strict();

part02Routes.put('/admin/department-label-mappings', authenticate, adminOnly, async (req, res) => {
  if (isLegacyReadOnly()) throw fail(409, 'LEGACY_READ_ONLY', 'Department label mapping is available after migration.');
  const input = labelMappingInput.parse(req.body);
  if (!await Department.exists({_id: input.departmentId})) throw fail(400, 'UNKNOWN_DEPARTMENT', 'Select a configured Department.');
  const session = await mongoose.startSession();
  try {
    let result: unknown;
    await session.withTransaction(async () => {
      const before = await DepartmentLabelMapping.findOne({label: input.label}).session(session).lean();
      await DepartmentLabelMapping.updateOne({label: input.label}, {$set: {departmentId: new Types.ObjectId(input.departmentId), mappedBy: actorId(res.locals.user)}}, {upsert: true, session});
      const updated = await Profile.updateMany({legacyDepartmentLabel: input.label}, {$set: {departmentId: new Types.ObjectId(input.departmentId)}}, {session});
      const department = await Department.findById(input.departmentId, {name: 1, category: 1}).session(session).lean();
      await AdminHistory.create([{actorId: actorId(res.locals.user), action: 'department.label.map', targetId: input.label,
        before: before ? {label: before.label, departmentId: String(before.departmentId)} : null,
        after: {label: input.label, departmentId: input.departmentId, updatedProfiles: updated.modifiedCount}}], {session});
      result = {label: input.label, departmentId: input.departmentId, department: department ? {id: String(department._id), name: department.name, category: department.category} : null,
        updatedProfiles: updated.modifiedCount};
    });
    res.json(result);
  } finally {await session.endSession();}
});

part02Routes.delete('/admin/department-label-mappings', authenticate, adminOnly, async (req, res) => {
  if (isLegacyReadOnly()) throw fail(409, 'LEGACY_READ_ONLY', 'Department label mapping is available after migration.');
  const {label} = z.object({label: z.string().min(1).max(200)}).strict().parse(req.body);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const mapping = await DepartmentLabelMapping.findOne({label}).session(session).lean();
      if (!mapping) throw fail(404, 'NOT_FOUND', 'Department label mapping not found.');
      await DepartmentLabelMapping.deleteOne({_id: mapping._id}, {session});
      await Profile.updateMany({legacyDepartmentLabel: label, departmentId: mapping.departmentId}, {$unset: {departmentId: ''}}, {session});
      await AdminHistory.create([{actorId: actorId(res.locals.user), action: 'department.label.unmap', targetId: label,
        before: {label, departmentId: String(mapping.departmentId)}, after: null}], {session});
    });
    res.json({label, mapped: false});
  } finally {await session.endSession();}
});
