import {Router} from 'express';
import {z} from 'zod';
import {authenticate, isLegacyReadOnly, actorId } from '../auth.js';
import {policyFor} from '../permissions/service.js';
import {profileRecord, resolveProfile, type LeanDoc} from '../part02/views.js';
import {assertNonFieldProfile, createNonFieldBill, deleteDraft, eligibleOfficeProfiles, nonFieldWorkbench, returnNonCollected, saveNonFieldDraft} from '../domain/nonFieldBills.js';
import {BillDraft} from '../models.js';

export const part06Routes = Router();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const lineInput = z.object({
  bookLegacyId: z.string().min(1).max(200),
  status: z.enum(['Collected', 'Partial', 'Lost', 'Non Collected']),
  amountPaise: z.number().int().min(0),
  leaves: z.array(z.number().int().positive()).max(5000).optional(),
  lostReason: z.string().max(1000).optional(),
  lostDocument: z.unknown().optional(),
}).strict();
const fail = (status: number, code: string, message: string) => Object.assign(Error(message), {status, code});
const migrated = () => fail(409, 'LEGACY_READ_ONLY', 'This Part 06 operation is available after the verified migration.');

async function currentProfile(profileId: string): Promise<LeanDoc> {
  const profile = await resolveProfile(profileId);
  if (!profile) throw fail(404, 'NOT_FOUND', 'Profile not found.');
  return profile;
}

part06Routes.get('/non-field-bills/profiles', authenticate, async (req, res) => {
  if (isLegacyReadOnly()) throw migrated();
  const policy = await policyFor(res.locals.user);
  if (!policy.can('transactions.bills', 'view')) throw fail(403, 'FORBIDDEN', 'Non-Field Bill access is not permitted.');
  const search = z.string().max(100).default('').parse(req.query.search ?? '');
  res.json({profiles: await eligibleOfficeProfiles(search, policy)});
});

part06Routes.get('/non-field-bills/profiles/:profileId/workbench', authenticate, async (req, res) => {
  if (isLegacyReadOnly()) throw migrated();
  const profile = await currentProfile(z.string().min(1).max(120).parse(req.params.profileId));
  const policy = await policyFor(res.locals.user);
  if (!policy.can('transactions.bills', 'view', profileRecord(profile))) throw fail(403, 'FORBIDDEN', 'Non-Field Bill access is not permitted.');
  res.json(await nonFieldWorkbench(profile));
});

part06Routes.post('/non-field-bills/drafts', authenticate, async (req, res) => {
  if (isLegacyReadOnly()) throw migrated();
  const input = z.object({operationId: z.string().min(8).max(120).optional(), profileId: z.string().min(1).max(120), draftId: z.string().regex(/^[a-f\d]{24}$/i).optional(), expectedVersion: z.number().int().min(0).optional(), date: isoDate, billNo: z.string().max(60).optional(), note: z.string().max(2000).optional(), lines: z.array(lineInput).min(1).max(200)}).strict().parse(req.body);
  const profile = await currentProfile(input.profileId);
  const policy = await policyFor(res.locals.user);
  if (!policy.isAdmin || !policy.can('transactions.bills', 'operate', profileRecord(profile))) throw fail(403, 'FORBIDDEN', 'Non-Field Bill operation is reserved for authorized Admin users.');
  const result = await saveNonFieldDraft(profile, input, actorId(res.locals.user));
  res.status(result.created ? 201 : 200).json(result);
});

part06Routes.delete('/non-field-bills/drafts/:draftId', authenticate, async (req, res) => {
  if (isLegacyReadOnly()) throw migrated();
  const draft = await BillDraft.findById(z.string().regex(/^[a-f\d]{24}$/i).parse(req.params.draftId)).lean() as LeanDoc | null;
  if (!draft) throw fail(404, 'NOT_FOUND', 'Pending draft was not found.');
  const profile = await currentProfile(String(draft.profileId));
  const policy = await policyFor(res.locals.user);
  if (!policy.isAdmin || !policy.can('transactions.bills', 'operate', profileRecord(profile))) throw fail(403, 'FORBIDDEN', 'Non-Field Bill operation is reserved for authorized Admin users.');
  res.json(await deleteDraft(profile, String(draft._id)));
});

part06Routes.post('/non-field-bills', authenticate, async (req, res) => {
  if (isLegacyReadOnly()) throw migrated();
  const input = z.object({operationId: z.string().min(8).max(120), profileId: z.string().min(1).max(120), draftId: z.string().regex(/^[a-f\d]{24}$/i).optional(), date: isoDate, billNo: z.string().max(60).optional(), note: z.string().max(2000).optional(), lines: z.array(lineInput).min(1).max(200)}).strict().parse(req.body);
  const profile = await currentProfile(input.profileId);
  const policy = await policyFor(res.locals.user);
  if (!policy.isAdmin || !policy.can('transactions.bills', 'operate', profileRecord(profile))) throw fail(403, 'FORBIDDEN', 'Non-Field Bill operation is reserved for authorized Admin users.');
  const result = await createNonFieldBill(profile, input, actorId(res.locals.user));
  res.status(result.created ? 201 : 200).json(result);
});

part06Routes.post('/non-field-bills/return-non-collected', authenticate, async (req, res) => {
  if (isLegacyReadOnly()) throw migrated();
  const input = z.object({operationId: z.string().min(8).max(120), profileId: z.string().min(1).max(120), date: isoDate, bookLegacyIds: z.array(z.string().min(1).max(200)).min(1).max(200)}).strict().parse(req.body);
  const profile = await currentProfile(input.profileId);
  const policy = await policyFor(res.locals.user);
  if (!policy.isAdmin || !policy.can('transactions.bills', 'operate', profileRecord(profile))) throw fail(403, 'FORBIDDEN', 'Non-Field Bill operation is reserved for authorized Admin users.');
  await assertNonFieldProfile(profile);
  res.json(await returnNonCollected(profile, input, actorId(res.locals.user)));
});
