import {Router, type Request} from 'express';
import mongoose, {Types} from 'mongoose';
import {z} from 'zod';
import {adminOnly, authenticate, isLegacyReadOnly, actorId } from '../auth.js';
import {Bill, Book, BookIssue, BookReturn, PermissionLetter, Profile, ProfilePeriodConfig, UrgentIssueAuthorization} from '../models.js';
import {todayIso, validIsoDate} from '../domain/dates.js';
import {
  BookIssueError, BOOK_ISSUE_RULE_VERSION, buildIssueSnapshots, isReturnedBookStatus, normalizePeriods, validateReturnSelection,
} from '../domain/bookIssues.js';
import type {Capability} from '../permissions/policy.js';
import {policyFor, type UserIdentity} from '../permissions/service.js';
import {profileRecord, profileSummary, resolveProfile, type LeanDoc} from '../part02/views.js';
import {applyOtherIssue} from '../domain/bookTypeIssueBalance.js';
import {listProfilesForBookIssue, outstandingForProfile, validateIssueProfile, workbenchForProfile} from './views.js';

export const part03Routes = Router();
const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const isoDate = z.string().refine(validIsoDate, 'Use YYYY-MM-DD.');
const bookSelection = z.object({bookLegacyId: z.string().min(1).max(200), requestedGroup: z.string().max(20).optional().nullable()}).strict();
const fail = (status: number, code: string, message: string, details?: unknown) => Object.assign(Error(message), {status, code, details});
const migrated = (message: string) => fail(409, 'LEGACY_READ_ONLY', message);

function requireMigrated(message = 'Part 03 Book Issue operations are available after the verified migration.') {
  if (isLegacyReadOnly()) throw migrated(message);
}
function currentUser(req: Request): UserIdentity {
  const user = resLocalsUser(req);
  if (!user) throw fail(401, 'UNAUTHENTICATED', 'Authentication is required.');
  return user;
}
function resLocalsUser(req: Request): UserIdentity | undefined {
  return (req as Request & {res?: {locals?: {user?: UserIdentity}}}).res?.locals?.user;
}
async function currentProfile(req: Request, profileId: string): Promise<LeanDoc> {
  const profile = await resolveProfile(profileId);
  if (!profile) throw fail(404, 'NOT_FOUND', 'Profile not found.');
  return profile;
}
function generatedId(prefix: string) {
  return `${prefix}_${new Types.ObjectId().toHexString()}`;
}
function rawObject(rawJson: unknown): Record<string, unknown> {
  if (typeof rawJson !== 'string' || !rawJson) return {};
  try { const value: unknown = JSON.parse(rawJson); return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; } catch { return {}; }
}
function bookSnapshot(book: LeanDoc) {
  const raw = rawObject(book.rawJson);
  return {
    bookLegacyId: book.legacyId as string,
    number: String(book.bookNo || raw.number || raw.no || ''),
    type: String(book.type || raw.type || ''),
    serial: String(raw.serial ?? raw.serialNo ?? raw.bookSerial ?? ''),
    code: String(raw.code ?? ''),
  };
}
function itemKeyFor(issue: LeanDoc, item: LeanDoc, index = 0) {
  return String(item.itemKey || item.bookLegacyId || `${issue.legacyId ?? String(issue._id)}:${index}`);
}
function compareIssue(existing: LeanDoc, profile: LeanDoc, issueDate: string, issueKind: string, items: Array<{bookLegacyId: string; requestedGroup?: string | null}>) {
  const existingItems = (existing.books ?? []).map((book: LeanDoc) => ({bookLegacyId: book.bookLegacyId, requestedGroup: book.group}));
  const normalized = (value: Array<{bookLegacyId: string; requestedGroup?: string | null}>) => value.map(item => ({bookLegacyId: item.bookLegacyId, requestedGroup: item.requestedGroup ?? null}));
  return existing.profileLegacyId === profile.legacyId && existing.issueDate === issueDate && existing.issueKind === issueKind &&
    JSON.stringify(normalized(existingItems)) === JSON.stringify(normalized(items));
}
function serializeIssue(issue: LeanDoc) {
  return {id: String(issue._id), legacyId: issue.legacyId ?? null, operationId: issue.operationId ?? null,
    profileId: issue.profileId ? String(issue.profileId) : null, profileLegacyId: issue.profileLegacyId,
    issueDate: issue.issueDate, issueKind: issue.issueKind ?? 'Normal', urgentReason: issue.urgentReason ?? '',
    operatorId: issue.operatorId ? String(issue.operatorId) : null, ruleVersion: issue.ruleVersion ?? BOOK_ISSUE_RULE_VERSION,
    books: (issue.books ?? []).map((book: LeanDoc) => ({itemKey: book.itemKey, bookLegacyId: book.bookLegacyId ?? null,
      number: book.number ?? '', type: book.type ?? '', serial: book.serial ?? '', code: book.code ?? '',
      status: book.status ?? '', group: book.group ?? null, period: book.period ?? null,
      periodSource: book.periodSource ?? 'unresolved', deadlineDate: book.deadlineDate ?? null}))};
}
function serializeReturn(entry: LeanDoc) {
  return {id: String(entry._id), legacyId: entry.legacyId ?? null, operationId: entry.operationId ?? null,
    profileId: String(entry.profileId), profileLegacyId: entry.profileLegacyId,
    issueId: entry.issueId ? String(entry.issueId) : null, issueLegacyId: entry.issueLegacyId ?? null,
    billId: entry.billId ? String(entry.billId) : null, billLegacyId: entry.billLegacyId ?? null,
    status: entry.status, date: entry.date, completionDate: entry.completionDate ?? null,
    items: (entry.items ?? []).map((item: LeanDoc) => ({itemKey: item.itemKey, bookLegacyId: item.bookLegacyId ?? null, number: item.number ?? '',
      type: item.type ?? '', serial: item.serial ?? '', group: item.group ?? null, period: item.period ?? null,
      issueDate: item.issueDate ?? '', deadlineDate: item.deadlineDate ?? null}))};
}
async function findIssueForProfile(profile: LeanDoc, id: string, session?: mongoose.ClientSession) {
  const query = objectId.safeParse(id).success ? {$or: [{_id: new Types.ObjectId(id)}, {legacyId: id}]} : {legacyId: id};
  let q = BookIssue.findOne({...query, profileLegacyId: profile.legacyId});
  if (session) q = q.session(session);
  const issue = await q.lean();
  if (!issue) throw fail(404, 'ISSUE_NOT_FOUND', 'Book Issue record was not found for this Profile.');
  return issue as LeanDoc;
}
async function issueBooksInTransaction(input: {operationId: string; profile: LeanDoc; issueDate: string; books: Array<{bookLegacyId: string; requestedGroup?: string | null}>;
  issueKind: 'Normal' | 'Urgent'; urgentReason?: string; operatorId: unknown; actorIsAdmin?: boolean; urgentAuthorization?: LeanDoc | null}) {
  const {profile, issueDate, books, issueKind, operatorId} = input;
  let result: LeanDoc | undefined;
  let created = false;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const existing = await BookIssue.findOne({operationId: input.operationId}).session(session).lean();
      if (existing) {
        if (!compareIssue(existing as LeanDoc, profile, issueDate, issueKind, books)) {
          throw fail(409, 'IDEMPOTENCY_CONFLICT', 'Operation ID was already used for a different Book Issue.');
        }
        result = existing as LeanDoc;
        return;
      }
      const current = await Profile.findById(profile._id).session(session).lean() as LeanDoc | null;
      if (!current) throw fail(404, 'NOT_FOUND', 'Profile not found.');
      const department = await validateIssueProfile(current, {adminOnlyOffice: true, actorIsAdmin: input.actorIsAdmin === true});
      const isOffice = department?.category === 'office';
      const isOther = department?.category === 'other';
      let permissionLetter: LeanDoc | null = null;
      if (issueKind === 'Normal' && !isOffice && !isOther) {
        const outstanding = await outstandingForProfile(current);
        if (outstanding.length) {
          permissionLetter = await PermissionLetter.findOne({profileId: current._id, status: 'Done', usedAt: null})
            .sort({doneAt: 1, _id: 1}).session(session).lean() as LeanDoc | null;
          if (!permissionLetter) {
            const labels = outstanding.slice(0, 5).map(book => `${book.number || book.bookLegacyId || book.itemKey} (${book.type || 'Book'})`);
            throw fail(409, 'OUTSTANDING_BOOKS', `Return all previously issued physical books before a new normal Book Issue. Outstanding: ${labels.join(', ')}${outstanding.length > labels.length ? ` and ${outstanding.length - labels.length} more` : ''}.`, {outstanding});
          }
        }
      }
      const ids = books.map(book => book.bookLegacyId);
      if (new Set(ids).size !== ids.length) throw new BookIssueError('DUPLICATE_BOOK', 'A selected book appears more than once.');
      const bookDocs = await Book.find({legacyId: {$in: ids}}).session(session);
      if (bookDocs.length !== ids.length) throw fail(409, 'BOOK_NOT_FOUND', 'One or more selected physical books were not found.');
      const byId = new Map(bookDocs.map(book => [book.legacyId, book]));
      const snapshots = isOffice
        ? books.map(book => { const doc = byId.get(book.bookLegacyId)!; return {...bookSnapshot(doc), status: 'Issued', group: null, period: null, periodSource: 'unresolved' as const, deadlineDate: null}; })
        : buildIssueSnapshots(issueDate, current.periods ?? [], books.map(book => {
            const doc = byId.get(book.bookLegacyId)!;
            return {...bookSnapshot(doc), requestedGroup: book.requestedGroup};
          }), input.operationId);
      for (const snapshot of snapshots) {
        const book = byId.get(snapshot.bookLegacyId)!;
        if (String(book.status ?? '').trim().toLowerCase() !== 'available' || book.issuedToLegacyId) {
          throw fail(409, 'BOOK_NOT_AVAILABLE', `Book ${snapshot.number || snapshot.bookLegacyId} is not available.`);
        }
      }
      if (issueKind === 'Urgent') {
        const auth = input.urgentAuthorization;
        if (!auth || auth.usedAt) throw fail(409, 'URGENT_NOT_AUTHORIZED', 'A valid unused Urgent Issue authorization is required for today.');
      }
      if (isOther && issueKind === 'Normal') await applyOtherIssue(String(current.legacyId), issueDate, snapshots, session);
      const profileLock = await Profile.updateOne({_id: current._id, version: current.version}, {$inc: {version: 1}}, {session});
      if (!profileLock.modifiedCount) throw fail(409, 'CONCURRENT_UPDATE', 'Profile changed during Book Issue. Reload and retry.');
      const issueLegacyId = generatedId('BI');
      const operatorObjectId = new Types.ObjectId(String(operatorId));
      const issueDoc = {
        legacyId: issueLegacyId, operationId: input.operationId,
        profileLegacyId: current.legacyId, profileId: current._id,
        departmentId: current.departmentId ?? undefined, issueDate, issueKind,
        urgentReason: input.urgentReason ?? '', operatorId: operatorObjectId, ruleVersion: BOOK_ISSUE_RULE_VERSION,
        books: snapshots, rawJson: JSON.stringify({issueLegacyId, operationId: input.operationId, issueDate, issueKind,
          urgentReason: input.urgentReason ?? '', profileLegacyId: current.legacyId, departmentId: current.departmentId ? String(current.departmentId) : null,
          operatorId: String(operatorObjectId), ruleVersion: BOOK_ISSUE_RULE_VERSION, books: snapshots}),
      };
      const [issue] = await BookIssue.create([issueDoc], {session});
      for (const snapshot of snapshots) {
        const book = byId.get(snapshot.bookLegacyId)!;
        const updated = await Book.updateOne({_id: book._id, issuedToLegacyId: null, status: {$regex: /^available$/i}},
          {$set: {status: 'Issued', issuedToLegacyId: current.legacyId, profileLegacyId: current.legacyId, issueDate, group: snapshot.group ?? null}}, {session});
        if (!updated.modifiedCount) throw fail(409, 'BOOK_NOT_AVAILABLE', `Book ${snapshot.number || snapshot.bookLegacyId} changed during Book Issue.`);
      }
      if (issueKind === 'Urgent') {
        const auth = input.urgentAuthorization!;
        const consumed = await UrgentIssueAuthorization.updateOne({_id: auth._id, usedAt: null}, {$set: {usedAt: new Date(), usedByIssueId: issue._id}}, {session});
        if (!consumed.modifiedCount) throw fail(409, 'URGENT_ALREADY_USED', 'Urgent Issue authorization was already used today.');
      }
      if (issueKind === 'Normal' && permissionLetter) {
        const consumed = await PermissionLetter.findOneAndUpdate({_id: permissionLetter._id, status: 'Done', usedAt: null}, {
          $set: {status: 'Used', usedAt: new Date(), usedByIssueId: issue._id},
          $push: {events: {type: 'Used', at: new Date().toISOString(), by: String(operatorObjectId), note: 'Consumed by successful Normal Book Issue'}},
        }, {session, new: true});
        if (!consumed) throw fail(409, 'PERMISSION_LETTER_ALREADY_USED', 'Permission Letter was already used by another Book Issue.');
      }
      result = issue.toObject() as LeanDoc;
      created = true;
    });
    return {issue: result!, created};
  } finally { await session.endSession(); }
}

function requirePolicy(policy: Awaited<ReturnType<typeof policyFor>>, capability: Capability, profile: LeanDoc, operation: 'view' | 'operate' = 'view') {
  if (!policy.can(capability, operation, profileRecord(profile))) throw fail(403, 'FORBIDDEN', 'This Book Issue action is not permitted.');
}

part03Routes.get('/book-issues/profiles', authenticate, async (req, res) => {
  requireMigrated('Book Issue search is available after the verified migration.');
  const policy = await policyFor(res.locals.user);
  if (!policy.can('inventory.bookIssues', 'view')) throw fail(403, 'FORBIDDEN', 'Book Issue view access is required.');
  const search = z.string().max(100).default('').parse(req.query.search ?? '');
  res.json({profiles: await listProfilesForBookIssue(search)});
});

part03Routes.get('/book-issues/profiles/:profileId', authenticate, async (req, res) => {
  requireMigrated('Book Issue workspace is available after the verified migration.');
  const profile = await currentProfile(req, z.string().min(1).max(120).parse(req.params.profileId));
  const policy = await policyFor(res.locals.user);
  requirePolicy(policy, 'inventory.bookIssues', profile);
  const workbench = await workbenchForProfile(profile);
  res.json({...workbench, permissions: {
    issue: policy.can('inventory.bookIssues.issue', 'operate', profileRecord(profile)),
    urgent: policy.can('inventory.bookIssues.urgent', 'operate', profileRecord(profile)) && String(res.locals.user?.role).toLowerCase() === 'admin',
    return: policy.can('inventory.bookIssues.return', 'operate', profileRecord(profile)),
    configurePeriods: policy.can('contacts.profile.period', 'operate', profileRecord(profile)),
  }});
});

const normalIssueInput = z.object({
  operationId: z.string().min(8).max(120), profileId: z.string().min(1).max(120), issueDate: isoDate,
  books: z.array(bookSelection).min(1).max(100),
}).strict();

part03Routes.post('/book-issues', authenticate, async (req, res) => {
  requireMigrated();
  const input = normalIssueInput.parse(req.body);
  const profile = await currentProfile(req, input.profileId);
  const policy = await policyFor(res.locals.user);
  requirePolicy(policy, 'inventory.bookIssues.issue', profile, 'operate');
  const department = await validateIssueProfile(profile, {adminOnlyOffice: true, actorIsAdmin: policy.isAdmin === true});
  if ((department?.category === 'office' || department?.category === 'other') && !policy.isAdmin) throw fail(403, 'FORBIDDEN', 'Only an authorized Admin may issue physical books to this Profile.');
  const result = await issueBooksInTransaction({operationId: input.operationId, profile, issueDate: input.issueDate, books: input.books,
    issueKind: 'Normal', operatorId: actorId(res.locals.user), actorIsAdmin: policy.isAdmin === true});
  res.status(result.created ? 201 : 200).json({issue: serializeIssue(result.issue)});
});

const urgentAuthInput = z.object({profileId: z.string().min(1).max(120)}).strict();
part03Routes.post('/book-issues/urgent/authorize', authenticate, adminOnly, async (req, res) => {
  requireMigrated();
  const input = urgentAuthInput.parse(req.body);
  const profile = await currentProfile(req, input.profileId);
  const policy = await policyFor(currentUser(req));
  requirePolicy(policy, 'inventory.bookIssues.urgent', profile, 'operate');
  const department = await validateIssueProfile(profile, {adminOnlyOffice: true, actorIsAdmin: true});
  if (!department) throw fail(409, 'BOOK_ISSUE_NOT_APPLICABLE', 'Urgent Issue is not applicable.');
  const date = todayIso();
  const existing = await UrgentIssueAuthorization.findOne({profileLegacyId: profile.legacyId, date}).lean();
  if (existing) { res.json({authorization: {id: String(existing._id), profileId: input.profileId, date, authorizedAt: existing.authorizedAt,
    authorizedBy: String(existing.authorizedBy), usedAt: existing.usedAt ?? null, usedByIssueId: existing.usedByIssueId ? String(existing.usedByIssueId) : null}, existing: true}); return; }
  try {
    const [created] = await UrgentIssueAuthorization.create([{profileLegacyId: profile.legacyId, profileId: profile._id, date,
      authorizedAt: new Date(), authorizedBy: actorId(res.locals.user)}]);
    res.status(201).json({authorization: {id: String(created._id), profileId: input.profileId, date, authorizedAt: created.authorizedAt,
      authorizedBy: String(created.authorizedBy), usedAt: null, usedByIssueId: null}, existing: false});
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {
      const raced = await UrgentIssueAuthorization.findOne({profileLegacyId: profile.legacyId, date}).lean();
      if (raced) { res.json({authorization: {id: String(raced._id), profileId: input.profileId, date, authorizedAt: raced.authorizedAt,
        authorizedBy: String(raced.authorizedBy), usedAt: raced.usedAt ?? null, usedByIssueId: raced.usedByIssueId ? String(raced.usedByIssueId) : null}, existing: true}); return; }
    }
    throw error;
  }
});

const urgentIssueInput = normalIssueInput.extend({urgentReason: z.string().trim().min(3).max(500), issueDate: isoDate}).strict();
part03Routes.post('/book-issues/urgent', authenticate, adminOnly, async (req, res) => {
  requireMigrated();
  const input = urgentIssueInput.parse(req.body);
  if (String(res.locals.user?.role).toLowerCase() !== 'admin') throw fail(403, 'FORBIDDEN', 'Only authorized Admin users may perform Urgent Book Issue.');
  const profile = await currentProfile(req, input.profileId);
  const policy = await policyFor(currentUser(req));
  requirePolicy(policy, 'inventory.bookIssues.urgent', profile, 'operate');
  await validateIssueProfile(profile, {adminOnlyOffice: true, actorIsAdmin: true});
  const date = todayIso();
  if (input.issueDate !== date) throw new BookIssueError('URGENT_DATE_REQUIRED', 'Urgent Book Issue must use today’s date and today’s authorization.');
  const existing = await BookIssue.findOne({operationId: input.operationId}).lean() as LeanDoc | null;
  if (existing) {
    const existingItems = (existing.books ?? []).map((book: LeanDoc) => ({bookLegacyId: book.bookLegacyId, requestedGroup: book.group}));
    const normalizedInput = input.books.map(book => ({bookLegacyId: book.bookLegacyId, requestedGroup: book.requestedGroup ?? null}));
    if (existing.profileLegacyId !== profile.legacyId || existing.issueKind !== 'Urgent' || existing.issueDate !== input.issueDate
      || existing.urgentReason !== input.urgentReason || JSON.stringify(existingItems.map((item: LeanDoc) => ({bookLegacyId: item.bookLegacyId, requestedGroup: item.requestedGroup ?? null}))) !== JSON.stringify(normalizedInput)) {
      throw fail(409, 'IDEMPOTENCY_CONFLICT', 'Operation ID was already used for a different Book Issue.');
    }
    res.json({issue: serializeIssue(existing)}); return;
  }
  const auth = await UrgentIssueAuthorization.findOne({profileLegacyId: profile.legacyId, date, usedAt: null}).lean() as LeanDoc | null;
  if (!auth) throw fail(409, 'URGENT_NOT_AUTHORIZED', 'Authorize Urgent Issue for this Profile today before issuing books.');
  const result = await issueBooksInTransaction({operationId: input.operationId, profile, issueDate: input.issueDate, books: input.books,
    issueKind: 'Urgent', urgentReason: input.urgentReason, operatorId: actorId(res.locals.user), actorIsAdmin: true, urgentAuthorization: auth});
  res.status(result.created ? 201 : 200).json({issue: serializeIssue(result.issue)});
});

const returnInput = z.object({
  operationId: z.string().min(8).max(120), profileId: z.string().min(1).max(120), issueId: z.string().min(1).max(120),
  itemKeys: z.array(z.string().min(1).max(250)).min(1).max(100), date: isoDate, billDate: isoDate.optional(),
  billNo: z.string().trim().max(60).optional(), pending: z.boolean().default(false),
}).strict();

part03Routes.post('/book-returns', authenticate, async (req, res) => {
  requireMigrated();
  const input = returnInput.parse(req.body);
  const profile = await currentProfile(req, input.profileId);
  const policy = await policyFor(res.locals.user);
  requirePolicy(policy, 'inventory.bookIssues.return', profile, 'operate');
  const department = await validateIssueProfile(profile, {adminOnlyOffice: true, actorIsAdmin: policy.isAdmin === true});
  if (department?.category === 'office' || department?.category === 'other') throw fail(409, 'NON_FIELD_RETURN_REQUIRED', 'This Profile must use Non-Field Bill return processing.');
  let result: LeanDoc | undefined;
  let created = false;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const existing = await BookReturn.findOne({operationId: input.operationId}).session(session).lean() as LeanDoc | null;
      if (existing) {
        const sameItems = JSON.stringify([...(existing.items ?? []).map((item: LeanDoc) => item.itemKey)].sort()) === JSON.stringify([...input.itemKeys].sort());
        const expectedStatus = input.pending ? 'Pending' : 'Completed';
        if (existing.profileLegacyId !== profile.legacyId || existing.status !== expectedStatus || existing.date !== input.date || !sameItems) {
          throw fail(409, 'IDEMPOTENCY_CONFLICT', 'Operation ID was already used for a different Book Return.');
        }
        result = existing; return;
      }
      const issue = await findIssueForProfile(profile, input.issueId, session);
      const issueItems = (issue.books ?? []).map((item: LeanDoc, index: number) => ({...item, itemKey: itemKeyFor(issue, item, index)}));
      const allIssueReturns = await BookReturn.find({issueId: issue._id}).session(session).lean();
      const pendingOverlap = allIssueReturns.filter(entry => entry.status === 'Pending' && (entry.items ?? []).some((item: LeanDoc) => input.itemKeys.includes(item.itemKey)));
      if (pendingOverlap.length) throw fail(409, 'RETURN_ALREADY_PENDING', 'A Pending Bill/Return already contains one or more selected books. Complete or resume that pending record instead.', {pendingReturnIds: pendingOverlap.map(entry => String(entry._id))});
      const alreadyReturned = new Set<string>();
      for (const entry of allIssueReturns) for (const item of entry.items ?? []) if (item.itemKey) alreadyReturned.add(item.itemKey);
      for (const item of issueItems) if (isReturnedBookStatus(item.status)) alreadyReturned.add(item.itemKey);
      const selected = validateReturnSelection(issueItems, alreadyReturned, input.itemKeys);
      const bookIds = selected.map(key => issueItems.find((item: LeanDoc) => item.itemKey === key)?.bookLegacyId).filter(Boolean) as string[];
      const bookDocs = await Book.find({legacyId: {$in: bookIds}}).session(session);
      const byId = new Map(bookDocs.map(book => [book.legacyId, book]));
      const snapshots = selected.map(key => {
        const item = issueItems.find((candidate: LeanDoc) => candidate.itemKey === key)!;
        const book = item.bookLegacyId ? byId.get(item.bookLegacyId) : undefined;
        if (!book) throw fail(409, 'BOOK_NOT_FOUND', `Physical book for ${item.number || key} was not found.`);
        if (!['issued', 'partial'].includes(String(book.status ?? '').trim().toLowerCase()) || book.issuedToLegacyId !== profile.legacyId) {
          throw fail(409, 'BOOK_NOT_ISSUED', `Book ${item.number || item.bookLegacyId} is not currently issued to this Profile.`);
        }
        return {itemKey: key, bookLegacyId: item.bookLegacyId ?? '', number: item.number ?? '', type: item.type ?? '',
          serial: item.serial ?? '', group: item.group ?? null, period: item.period ?? null,
          issueDate: issue.issueDate, deadlineDate: item.deadlineDate ?? null};
      });
      const status = input.pending ? 'Pending' : 'Completed';
      const completionDate = input.pending ? null : input.date;
      const billDate = input.pending ? (input.billDate ?? input.date) : input.date;
      const billLegacyId = generatedId('BILL');
      const billNo = input.billNo || `RET-${new Types.ObjectId().toHexString().slice(-8).toUpperCase()}`;
      const periods = [...new Set(snapshots.map(item => item.period).filter((value): value is number => value === 1 || value === 2))];
      const billRaw = {legacyId: billLegacyId, billNo, billType: 'Field', status, date: billDate, completionDate,
        profileLegacyId: profile.legacyId, operationId: input.operationId, issueLegacyId: issue.legacyId,
        items: snapshots};
      const [bill] = await Bill.create([{legacyId: billLegacyId, profileLegacyId: profile.legacyId, profileId: profile._id,
        billNo, date: billDate, dateIso: billDate, billType: 'Field', status, operationId: input.operationId,
        completionDate, archived: false, periods, period: periods.length === 1 ? periods[0] : null,
        lines: snapshots.map(item => ({bookLegacyId: item.bookLegacyId, number: item.number, type: item.type,
          group: item.group, issueDate: item.issueDate, amountStored: 0})), rawJson: JSON.stringify(billRaw)}], {session});
      const returnLegacyId = generatedId('BR');
      const returnRaw = {legacyId: returnLegacyId, operationId: input.operationId, profileLegacyId: profile.legacyId,
        issueId: String(issue._id), issueLegacyId: issue.legacyId, billId: String(bill._id), billLegacyId,
        status, date: input.date, completionDate, items: snapshots};
      const [entry] = await BookReturn.create([{legacyId: returnLegacyId, operationId: input.operationId,
        profileLegacyId: profile.legacyId, profileId: profile._id, issueId: issue._id, issueLegacyId: issue.legacyId,
        billId: bill._id, billLegacyId, status, date: input.date, completionDate,
        items: snapshots, operatorId: actorId(res.locals.user), rawJson: JSON.stringify(returnRaw)}], {session});
      if (status === 'Completed') {
        for (const item of snapshots) {
          if (!item.bookLegacyId) continue;
          const updated = await Book.updateOne({legacyId: item.bookLegacyId, issuedToLegacyId: profile.legacyId},
            {$set: {status: 'Available', issuedToLegacyId: null, profileLegacyId: null, issueDate: null, group: null}}, {session});
          if (!updated.modifiedCount) throw fail(409, 'BOOK_NOT_ISSUED', `Book ${item.number || item.bookLegacyId} changed during Return.`);
        }
      }
      result = entry.toObject() as LeanDoc;
      created = true;
    });
    res.status(created ? 201 : 200).json({bookReturn: serializeReturn(result!), billId: result!.billId ? String(result!.billId) : null});
  } finally { await session.endSession(); }
});

const completeReturnInput = z.object({operationId: z.string().min(8).max(120), completionDate: isoDate}).strict();
part03Routes.post('/book-returns/:returnId/complete', authenticate, async (req, res) => {
  requireMigrated();
  const input = completeReturnInput.parse(req.body);
  const returnId = z.string().min(1).max(120).parse(req.params.returnId);
  const query = objectId.safeParse(returnId).success ? {$or: [{_id: new Types.ObjectId(returnId)}, {legacyId: returnId}]} : {legacyId: returnId};
  const preliminary = await BookReturn.findOne(query).lean() as LeanDoc | null;
  if (!preliminary) throw fail(404, 'NOT_FOUND', 'Book Return record not found.');
  const profile = await Profile.findById(preliminary.profileId).lean() as LeanDoc | null;
  if (!profile) throw fail(404, 'NOT_FOUND', 'Profile not found.');
  const policy = await policyFor(res.locals.user);
  requirePolicy(policy, 'inventory.bookIssues.return', profile, 'operate');
  const department = await validateIssueProfile(profile, {adminOnlyOffice: true, actorIsAdmin: policy.isAdmin === true});
  if (department?.category === 'office' || department?.category === 'other') throw fail(409, 'NON_FIELD_RETURN_REQUIRED', 'This Profile must use Non-Field Bill return processing.');
  returnCompleteTransaction(input, preliminary, profile, actorId(res.locals.user)).then(({entry, created}) => {
    res.status(created ? 200 : 200).json({bookReturn: serializeReturn(entry), billId: entry.billId ? String(entry.billId) : null, completed: true});
  });
});

async function returnCompleteTransaction(input: {operationId: string; completionDate: string}, preliminary: LeanDoc, profile: LeanDoc, _operatorId: unknown) {
  let result: LeanDoc | undefined;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const entry = await BookReturn.findById(preliminary._id).session(session).lean() as LeanDoc | null;
      if (!entry) throw fail(404, 'NOT_FOUND', 'Book Return record not found.');
      if (entry.status === 'Completed') {
        if (entry.completionDate && entry.completionDate !== input.completionDate) {
          throw fail(409, 'ALREADY_COMPLETED', 'This Return is already completed with a different completion date.');
        }
        result = entry; return;
      }
      const items = entry.items ?? [];
      if (!items.length) throw fail(409, 'EMPTY_RETURN', 'Pending Return has no books to complete.');
      for (const item of items) {
        if (!item.bookLegacyId) throw fail(409, 'BOOK_NOT_FOUND', `Physical book for ${item.number || item.itemKey} was not found.`);
        const updated = await Book.updateOne({legacyId: item.bookLegacyId, issuedToLegacyId: profile.legacyId},
          {$set: {status: 'Available', issuedToLegacyId: null, profileLegacyId: null, issueDate: null, group: null}}, {session});
        if (!updated.modifiedCount) throw fail(409, 'BOOK_NOT_ISSUED', `Book ${item.number || item.bookLegacyId} is not currently issued to this Profile.`);
      }
      if (!entry.billId) throw fail(409, 'BILL_NOT_FOUND', 'Pending Bill linked to this Return was not found.');
      const billUpdated = await Bill.updateOne({_id: entry.billId}, {$set: {date: input.completionDate, dateIso: input.completionDate,
        status: 'Completed', completionDate: input.completionDate}}, {session});
      if (!billUpdated.matchedCount) throw fail(409, 'BILL_NOT_FOUND', 'Pending Bill linked to this Return was not found.');
      const returnUpdated = await BookReturn.updateOne({_id: entry._id, status: 'Pending'},
        {$set: {status: 'Completed', completionDate: input.completionDate}}, {session});
      if (!returnUpdated.modifiedCount) throw fail(409, 'CONCURRENT_UPDATE', 'Return changed during Pending Bill completion. Reload and retry.');
      const updated = await BookReturn.findById(entry._id).session(session).lean() as LeanDoc | null;
      if (!updated) throw fail(404, 'NOT_FOUND', 'Book Return record not found.');
      result = updated;
    });
    return {entry: result!, created: false};
  } finally { await session.endSession(); }
}

part03Routes.get('/book-returns/pending', authenticate, async (req, res) => {
  requireMigrated();
  const profileId = z.string().min(1).max(120).parse(req.query.profileId);
  const profile = await currentProfile(req, profileId);
  const policy = await policyFor(res.locals.user);
  requirePolicy(policy, 'inventory.bookIssues.return', profile, 'view');
  const pending = await BookReturn.find({profileLegacyId: profile.legacyId, status: 'Pending'}).sort({date: 1, _id: 1}).lean();
  const billIds = pending.map(entry => entry.billId).filter(Boolean);
  const bills = billIds.length ? await Bill.find({_id: {$in: billIds}}).lean() : [];
  const byId = new Map(bills.map(bill => [String(bill._id), bill]));
  res.json({profile: profileSummary(profile), pendingBills: pending.map(entry => {
    const bill = entry.billId ? byId.get(String(entry.billId)) : undefined;
    return {...serializeReturn(entry as LeanDoc), billNo: bill?.billNo ?? '', billDate: bill?.date ?? '', billStatus: bill?.status ?? ''};
  })});
});

const periodInput = z.object({periods: z.array(z.number().int().min(1).max(2)).min(1).max(2), operationId: z.string().min(8).max(120).optional()}).strict();
part03Routes.put('/profiles/:profileId/periods', authenticate, async (req, res) => {
  requireMigrated('Period configuration is available after the verified migration.');
  const input = periodInput.parse(req.body);
  const periods = normalizePeriods(input.periods);
  if (!periods.length || new Set(input.periods).size !== input.periods.length) throw fail(400, 'INVALID_PERIODS', 'Select Period One, Period Two, or both, without duplicates.');
  const profile = await currentProfile(req, z.string().min(1).max(120).parse(req.params.profileId));
  const policy = await policyFor(res.locals.user);
  requirePolicy(policy, 'contacts.profile.period', profile, 'operate');
  let result: {changed: boolean; profile: LeanDoc; historyId: string | null; previousPeriods: number[]};
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const current = await Profile.findById(profile._id).session(session).lean() as LeanDoc | null;
      if (!current) throw fail(404, 'NOT_FOUND', 'Profile not found.');
      const previousPeriods = normalizePeriods(current.periods ?? []);
      if (JSON.stringify(previousPeriods) === JSON.stringify(periods) && (current.period ?? null) === (periods.includes(1) ? 1 : periods[0])) {
        result = {changed: false, profile: current, historyId: null, previousPeriods}; return;
      }
      const singular = periods.includes(1) ? 1 : periods[0];
      const updated = await Profile.updateOne({_id: current._id, version: current.version},
        {$set: {periods, period: singular}, $inc: {version: 1}}, {session});
      if (!updated.matchedCount) throw fail(409, 'CONCURRENT_UPDATE', 'Profile changed during Period configuration. Reload and retry.');
      const [history] = await ProfilePeriodConfig.create([{profileLegacyId: current.legacyId ?? '', profileId: current._id,
        periods, period: singular, previousPeriods, changedBy: actorId(res.locals.user)}], {session});
      const after = await Profile.findById(current._id).session(session).lean() as LeanDoc | null;
      result = {changed: true, profile: after!, historyId: String(history._id), previousPeriods};
    });
    res.json({changed: result!.changed, profile: profileSummary(result!.profile), periods, period: periods.includes(1) ? 1 : periods[0],
      previousPeriods: result!.previousPeriods, historyId: result!.historyId});
  } finally { await session.endSession(); }
});

part03Routes.get('/profiles/:profileId/period-history', authenticate, async (req, res) => {
  requireMigrated('Period history is available after the verified migration.');
  const profile = await currentProfile(req, z.string().min(1).max(120).parse(req.params.profileId));
  const policy = await policyFor(res.locals.user);
  if (!policy.can('contacts.profile.period', 'view', profileRecord(profile))) throw fail(403, 'FORBIDDEN', 'Period history is not permitted.');
  const history = await ProfilePeriodConfig.find({profileId: profile._id}).sort({createdAt: -1, _id: -1}).limit(100).lean();
  res.json({profile: profileSummary(profile), history: history.map(entry => ({id: String(entry._id), periods: entry.periods ?? [],
    period: entry.period ?? null, previousPeriods: entry.previousPeriods ?? [], changedBy: entry.changedBy ? String(entry.changedBy) : null,
    changedAt: entry.createdAt ?? null}))});
});

part03Routes.get('/book-issues/workbench', authenticate, async (req, res) => {
  requireMigrated('Book Issue workbench is available after the verified migration.');
  const profile = await currentProfile(req, z.string().min(1).max(120).parse(req.query.profileId));
  const policy = await policyFor(res.locals.user);
  requirePolicy(policy, 'inventory.bookIssues', profile);
  res.json(await workbenchForProfile(profile));
});
