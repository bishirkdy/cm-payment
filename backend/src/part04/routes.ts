import {Router, type Request} from 'express';
import {Types} from 'mongoose';
import {z} from 'zod';
import {adminOnly, authenticate, isLegacyReadOnly, actorId } from '../auth.js';
import {Bill, PermissionLetter} from '../models.js';
import {validIsoDate} from '../domain/dates.js';
import {FinanceError} from '../domain/finance.js';
import type {Capability} from '../permissions/policy.js';
import {policyFor, type UserIdentity} from '../permissions/service.js';
import {profileRecord, profileSummary, resolveProfile, type LeanDoc} from '../part02/views.js';
import {
  attachPermissionLetter, billDetailForFinance, calculateBillForProfile, canOperateFinance, canViewFinance, classifyBillDateValid,
  completeFieldBill, donePermissionLetter, fieldBillLinesFor, financeConfigForProfile, financeReports, financeThresholdsView,
  permissionLetterAttachment, reviseFieldBillDate, saveFieldBillDraft, serializeFinancial, serializePermissionLetter,
  updateFinanceConfig, updateThresholds, workbenchForFinance,
} from './views.js';

export const part04Routes = Router();
const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const isoDate = z.string().refine(validIsoDate, 'Use YYYY-MM-DD.');
const fail = (status: number, code: string, message: string, details?: unknown) => Object.assign(Error(message), {status, code, details});
const migrated = (message: string) => fail(409, 'LEGACY_READ_ONLY', message);

function requireMigrated(message = 'Part 04 Field Bill financial processing is available after the verified migration.') {
  if (isLegacyReadOnly()) throw migrated(message);
}

function currentUser(req: Request): UserIdentity {
  const user = (req as Request & {res?: {locals?: {user?: UserIdentity}}}).res?.locals?.user;
  if (!user) throw fail(401, 'UNAUTHENTICATED', 'Authentication is required.');
  return user;
}

async function currentProfile(req: Request, profileId: string): Promise<LeanDoc> {
  const profile = await resolveProfile(profileId);
  if (!profile) throw fail(404, 'NOT_FOUND', 'Profile not found.');
  return profile;
}

async function currentBill(profile: LeanDoc, billId: string): Promise<LeanDoc> {
  const bill = objectId.safeParse(billId).success
    ? await Bill.findOne({_id: new Types.ObjectId(billId), profileLegacyId: profile.legacyId}).lean() as LeanDoc | null
    : await Bill.findOne({legacyId: billId, profileLegacyId: profile.legacyId}).lean() as LeanDoc | null;
  if (!bill) throw fail(404, 'BILL_NOT_FOUND', 'Field Bill record was not found for this Profile.');
  if (String((bill as any).billType ?? '').trim().toLowerCase() !== 'field') throw fail(409, 'NOT_FIELD_BILL', 'Only Field Bills can be processed in Field Bill finance.');
  return bill;
}

const percent = z.union([z.string().max(30), z.number()]);
const manualZeroGroup = z.object({enabled: z.boolean(), reason: z.string().max(500).optional()}).strict();
const manualZeroSchema = z.object({G1: manualZeroGroup.optional(), G2: manualZeroGroup.optional()}).strict();
const specialCollectionsSchema = z.array(z.object({
  specialId: z.string().min(1).max(100), group: z.enum(['G1', 'G2']), collectionPaise: z.number().int().min(0),
}).strict()).max(100);
const lineAmountsSchema = z.array(z.object({itemKey: z.string().min(1).max(250), collectionPaise: z.number().int().min(0)}).strict()).max(500);

const calculationInput = z.object({
  billDate: isoDate.optional(),
  lineAmounts: lineAmountsSchema.optional(),
  specialCollections: specialCollectionsSchema.optional(),
  manualCashReceiptPaise: z.number().int().min(0).nullable().optional(),
  manualZero: manualZeroSchema.optional(),
  bankPaise: z.number().int().min(0).optional(),
  previousAdvancePaise: z.number().int().min(0).optional(),
  previousBalancePaise: z.number().int().min(0).optional(),
}).strict();

const configInput = z.object({
  operationId: z.string().min(8).max(120),
  generalCommissionOne: percent.optional(), generalCommissionTwo: percent.optional(),
  generalAllowanceOne: percent.optional(), generalAllowanceTwo: percent.optional(),
  specialCommissions: z.array(z.object({
    specialId: z.string().max(100).optional(), name: z.string().trim().min(1).max(120),
    group: z.enum(['G1', 'G2']).optional(), percent,
  }).strict()).max(100).optional(),
}).strict();

part04Routes.get('/profiles/:profileId/finance-config', authenticate, async (req, res) => {
  requireMigrated('Finance settings are available after the verified migration.');
  const profile = await currentProfile(req, z.string().max(120).parse(req.params.profileId));
  const policy = await policyFor(res.locals.user);
  const allowed = await canViewFinance(policy, profile) || policy.can('contacts.profile.salary', 'view', profileRecord(profile));
  if (!allowed) throw fail(403, 'FORBIDDEN', 'Finance settings are not permitted for this Profile.');
  const config = await financeConfigForProfile(profile);
  res.json({...config, permissions: {
    view: allowed,
    editGeneralCommission: policy.can('contacts.profile.commission.general', 'operate', profileRecord(profile)),
    editSpecialCommission: policy.can('contacts.profile.commission.special', 'operate', profileRecord(profile)),
    editAllowance: policy.can('contacts.profile.allowance', 'operate', profileRecord(profile)),
  }});
});

part04Routes.put('/profiles/:profileId/finance-config', authenticate, async (req, res) => {
  requireMigrated();
  const input = configInput.parse(req.body);
  const profile = await currentProfile(req, z.string().max(120).parse(req.params.profileId));
  const policy = await policyFor(res.locals.user);
  const checks: Array<{requested: boolean; capability: Capability; label: string}> = [
    {requested: input.generalCommissionOne !== undefined || input.generalCommissionTwo !== undefined,
      capability: 'contacts.profile.commission.general', label: 'General Commission'},
    {requested: input.specialCommissions !== undefined, capability: 'contacts.profile.commission.special', label: 'Special Commission'},
    {requested: input.generalAllowanceOne !== undefined || input.generalAllowanceTwo !== undefined,
      capability: 'contacts.profile.allowance', label: 'Allowance'},
  ];
  if (!checks.some(item => item.requested)) throw fail(400, 'NO_CHANGES', 'Provide at least one finance configuration value to save.');
  for (const check of checks) {
    if (check.requested && !policy.can(check.capability, 'operate', profileRecord(profile))) {
      throw fail(403, 'FORBIDDEN', `${check.label} configuration is not permitted for this Profile.`);
    }
  }
  const result = await updateFinanceConfig(profile, input, actorId(res.locals.user));
  res.json(result);
});

part04Routes.get('/finance/thresholds', authenticate, async (_req, res) => {
  requireMigrated('Category thresholds are available after the verified migration.');
  const policy = await policyFor(res.locals.user);
  if (!policy.can('transactions.bills', 'view')) throw fail(403, 'FORBIDDEN', 'Category threshold view access is required.');
  res.json(await financeThresholdsView());
});

const thresholdInput = z.object({
  operationId: z.string().min(8).max(120),
  c1Paise: z.number().int().nonnegative().optional(), c2Paise: z.number().int().nonnegative().optional(),
  c3Paise: z.number().int().nonnegative().optional(), c4Paise: z.number().int().nonnegative().optional(),
  c5Paise: z.number().int().nonnegative().optional(),
  c1: z.number().int().nonnegative().optional(), c2: z.number().int().nonnegative().optional(),
  c3: z.number().int().nonnegative().optional(), c4: z.number().int().nonnegative().optional(),
  c5: z.number().int().nonnegative().optional(),
}).strict();

part04Routes.put('/finance/thresholds', authenticate, adminOnly, async (req, res) => {
  requireMigrated();
  const input = thresholdInput.parse(req.body);
  const policy = await policyFor(res.locals.user);
  if (!policy.can('transactions.bills', 'operate')) throw fail(403, 'FORBIDDEN', 'Admin category threshold configuration authority is required.');
  res.json(await updateThresholds(input, actorId(res.locals.user)));
});

part04Routes.get('/profiles/:profileId/finance-workbench', authenticate, async (req, res) => {
  requireMigrated('Field Bill workbench is available after the verified migration.');
  const profile = await currentProfile(req, z.string().max(120).parse(req.params.profileId));
  const policy = await policyFor(res.locals.user);
  if (!await canViewFinance(policy, profile)) throw fail(403, 'FORBIDDEN', 'Field Bill workbench is not permitted for this Profile.');
  const data = await workbenchForFinance(profile);
  const process = await canOperateFinance(policy, res.locals.user, profile);
  const admin = String(res.locals.user?.role ?? '').toLowerCase() === 'admin';
  res.json({...data, permissions: {
    view: true, process,
    reviseDate: admin && process,
    manualOverrides: process,
    configureGeneralCommission: policy.can('contacts.profile.commission.general', 'operate', profileRecord(profile)),
    configureSpecialCommission: policy.can('contacts.profile.commission.special', 'operate', profileRecord(profile)),
    configureAllowance: policy.can('contacts.profile.allowance', 'operate', profileRecord(profile)),
    configureThresholds: admin && policy.can('transactions.bills', 'operate') && process,
    permissionLetterAttach: process,
    permissionLetterDone: process,
  }});
});

part04Routes.get('/field-bills/:billId', authenticate, async (req, res) => {
  requireMigrated('Field Bill details are available after the verified migration.');
  const profile = await currentProfile(req, z.string().max(120).parse(req.query.profileId));
  const bill = await currentBill(profile, z.string().max(120).parse(req.params.billId));
  const policy = await policyFor(res.locals.user);
  if (!await canViewFinance(policy, profile)) throw fail(403, 'FORBIDDEN', 'Field Bill details are not permitted for this Profile.');
  res.json({...await billDetailForFinance(profile, bill), permissions: {
    process: await canOperateFinance(policy, res.locals.user, profile),
    reviseDate: String(res.locals.user?.role ?? '').toLowerCase() === 'admin' && await canOperateFinance(policy, res.locals.user, profile),
  }});
});

part04Routes.post('/field-bills/:billId/calculate', authenticate, async (req, res) => {
  requireMigrated();
  const input = calculationInput.parse(req.body);
  const profile = await currentProfile(req, z.string().max(120).parse(req.query.profileId));
  const bill = await currentBill(profile, z.string().max(120).parse(req.params.billId));
  const policy = await policyFor(res.locals.user);
  if (!await canOperateFinance(policy, res.locals.user, profile)) throw fail(403, 'FORBIDDEN', 'Field Bill calculation is not permitted for this Profile.');
  const {calculation, input: snapshotInput} = await calculateBillForProfile(profile, bill, input);
  res.json({profile: profileSummary(profile), billId: String(bill._id), calculation, input: snapshotInput});
});

part04Routes.put('/field-bills/:billId/draft', authenticate, async (req, res) => {
  requireMigrated();
  const input = calculationInput.extend({operationId: z.string().min(8).max(120)}).strict().parse(req.body);
  const {operationId, ...options} = input;
  const profile = await currentProfile(req, z.string().max(120).parse(req.query.profileId));
  const bill = await currentBill(profile, z.string().max(120).parse(req.params.billId));
  const policy = await policyFor(res.locals.user);
  if (!await canOperateFinance(policy, res.locals.user, profile)) throw fail(403, 'FORBIDDEN', 'Field Bill Draft save is not permitted for this Profile.');
  const calculated = await calculateBillForProfile(profile, bill, options);
  const financial = await saveFieldBillDraft(profile, bill, operationId, calculated.calculation, calculated.input, actorId(res.locals.user));
  res.json({financial});
});

part04Routes.post('/field-bills/:billId/complete', authenticate, async (req, res) => {
  requireMigrated();
  const input = calculationInput.extend({operationId: z.string().min(8).max(120)}).strict().parse(req.body);
  const {operationId, ...options} = input;
  const profile = await currentProfile(req, z.string().max(120).parse(req.query.profileId));
  const bill = await currentBill(profile, z.string().max(120).parse(req.params.billId));
  const policy = await policyFor(res.locals.user);
  if (!await canOperateFinance(policy, res.locals.user, profile)) throw fail(403, 'FORBIDDEN', 'Field Bill completion is not permitted for this Profile.');
  const calculated = await calculateBillForProfile(profile, bill, options);
  const result = await completeFieldBill(profile, bill, operationId, calculated.calculation, calculated.input, actorId(res.locals.user));
  res.status(result.created ? 201 : 200).json({financial: result.financial, created: result.created});
});

part04Routes.post('/field-bills/:billId/revise', authenticate, adminOnly, async (req, res) => {
  requireMigrated();
  const input = calculationInput.extend({operationId: z.string().min(8).max(120), billDate: isoDate}).strict().parse(req.body);
  const {operationId, billDate, ...options} = input;
  const profile = await currentProfile(req, z.string().max(120).parse(req.query.profileId));
  const bill = await currentBill(profile, z.string().max(120).parse(req.params.billId));
  const policy = await policyFor(res.locals.user);
  if (!await canOperateFinance(policy, res.locals.user, profile)) throw fail(403, 'FORBIDDEN', 'Admin Field Bill date revision authority is required.');
  const revisedBillDate = classifyBillDateValid(billDate);
  const result = await reviseFieldBillDate(profile, bill, operationId, revisedBillDate, actorId(res.locals.user), options);
  res.json({financial: result.financial, changed: result.changed});
});

part04Routes.get('/profiles/:profileId/permission-letters', authenticate, async (req, res) => {
  requireMigrated('Permission Letters are available after the verified migration.');
  const profile = await currentProfile(req, z.string().max(120).parse(req.params.profileId));
  const policy = await policyFor(res.locals.user);
  if (!await canViewFinance(policy, profile)) throw fail(403, 'FORBIDDEN', 'Permission Letter history is not permitted for this Profile.');
  const data = await workbenchForFinance(profile);
  res.json({profile: profileSummary(profile), permissionLetters: data.permissionLetters, categories: data.categories});
});

part04Routes.post('/profiles/:profileId/permission-letters', authenticate, async (req, res) => {
  requireMigrated();
  const input = z.object({
    operationId: z.string().min(8).max(120), financialId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
    billId: z.string().regex(/^[a-f\d]{24}$/i).optional(), fileName: z.string().trim().min(1).max(200),
    mimeType: z.enum(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']),
    contentBase64: z.string().min(1).max(1_000_000), note: z.string().max(1000).optional(),
  }).strict().parse(req.body);
  const profile = await currentProfile(req, z.string().max(120).parse(req.params.profileId));
  const policy = await policyFor(res.locals.user);
  if (!await canOperateFinance(policy, res.locals.user, profile)) throw fail(403, 'FORBIDDEN', 'Permission Letter attachment is not permitted for this Profile.');
  const result = await attachPermissionLetter(profile, input, actorId(res.locals.user));
  res.status(result.created ? 201 : 200).json({permissionLetter: result.letter, created: result.created});
});

part04Routes.get('/permission-letters/:letterId/attachment', authenticate, async (req, res) => {
  requireMigrated('Permission Letter attachments are available after the verified migration.');
  const letterId = z.string().max(120).parse(req.params.letterId);
  if (!Types.ObjectId.isValid(letterId)) throw fail(404, 'NOT_FOUND', 'Permission Letter not found.');
  const letter = await PermissionLetter.findById(letterId).lean() as LeanDoc | null;
  if (!letter) throw fail(404, 'NOT_FOUND', 'Permission Letter not found.');
  const profile = await resolveProfile(String(letter.profileId));
  if (!profile) throw fail(404, 'NOT_FOUND', 'Profile not found.');
  const policy = await policyFor(res.locals.user);
  if (!await canViewFinance(policy, profile)) throw fail(403, 'FORBIDDEN', 'Permission Letter attachment is not permitted for this Profile.');
  const result = await permissionLetterAttachment(letterId);
  res.json(result);
});

part04Routes.post('/permission-letters/:letterId/done', authenticate, async (req, res) => {
  requireMigrated();
  const letterId = z.string().max(120).parse(req.params.letterId);
  if (!Types.ObjectId.isValid(letterId)) throw fail(404, 'NOT_FOUND', 'Permission Letter not found.');
  const letter = await PermissionLetter.findById(letterId).lean() as LeanDoc | null;
  if (!letter) throw fail(404, 'NOT_FOUND', 'Permission Letter not found.');
  const profile = await resolveProfile(String(letter.profileId));
  if (!profile) throw fail(404, 'NOT_FOUND', 'Profile not found.');
  const policy = await policyFor(res.locals.user);
  if (!await canOperateFinance(policy, res.locals.user, profile)) throw fail(403, 'FORBIDDEN', 'Permission Letter Done confirmation is not permitted for this Profile.');
  const result = await donePermissionLetter(letterId, actorId(res.locals.user));
  res.json({permissionLetter: result.letter, changed: result.changed});
});

part04Routes.get('/finance/reports', authenticate, async (req, res) => {
  requireMigrated('Finance reports are available after the verified migration.');
  const policy = await policyFor(res.locals.user);
  if (!policy.can('transactions.bills', 'view')) throw fail(403, 'FORBIDDEN', 'Finance report view access is required.');
  const search = z.string().max(100).default('').parse(req.query.search ?? '');
  const report = await financeReports(search);
  const visibleProfiles = report.profiles.filter(profile => policy.can('transactions.bills', 'view',
    {profileId: profile.legacyId ?? profile.id, departmentId: profile.departmentId ?? undefined}));
  const allowedIds = new Set(visibleProfiles.map(profile => profile.id));
  res.json({...report, profiles: visibleProfiles,
    financials: report.financials.filter(entry => allowedIds.has(entry.profileId)),
    permissionLetters: report.permissionLetters.filter(entry => allowedIds.has(entry.profileId)),
    categories: report.categories.filter(entry => allowedIds.has(entry.profileId))});
});
