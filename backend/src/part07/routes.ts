import crypto from 'node:crypto';
import {Router, type Response} from 'express';
import mongoose, {Types, type ClientSession} from 'mongoose';
import {z} from 'zod';
import {authenticate, isLegacyReadOnly, actorId as toActorId} from '../auth.js';
import {DigitalBook, DigitalBookMovement, DigitalCustomer, DigitalHandover, DigitalOperation, DigitalPurpose, DigitalReceipt, Profile, Sequence} from '../models.js';
import {bookRange, customerIdentity, digitalError, receiptAmounts} from '../domain/digitalReceipts.js';
import {validIsoDate} from '../domain/dates.js';
import {departmentForProfile, profileRecord, resolveProfile, type LeanDoc} from '../part02/views.js';
import type {Capability} from '../permissions/policy.js';
import {policyFor, type UserIdentity} from '../permissions/service.js';

export const part07Routes = Router();
const opId = z.string().min(8).max(120);
const id = z.string().regex(/^[a-f\d]{24}$/i);
const iso = z.string().refine(validIsoDate, 'Enter a valid YYYY-MM-DD date.');
type Policy = Awaited<ReturnType<typeof policyFor>>;
const base = 'transactions.digitalPayment' as const;
const migrated = () => {if (isLegacyReadOnly()) throw digitalError(409, 'LEGACY_READ_ONLY', 'Digital Payment writes require the verified migration.');};
const fingerprint = (kind: string, input: unknown, actor: string) => crypto.createHash('sha256').update(JSON.stringify({kind, input, actor})).digest('hex');

function identity(res: Response) {
  const user = res.locals.user as UserIdentity;
  const departmentId = user.activeDepartmentId ? String(user.activeDepartmentId) : '';
  if (!departmentId || !user.departmentIds?.some(item => String(item) === departmentId))
    throw digitalError(403, 'DEPARTMENT_REQUIRED', 'Select an assigned active Department.');
  return {user, actorId: String(user._id), departmentId, profileLegacyId: String(user.profileId ?? ''), admin: String(user.role).toLowerCase() === 'admin'};
}

function requireAccess(policy: Policy, node: Capability, operation: 'view' | 'operate', profile?: LeanDoc) {
  if (!policy.can(node, operation, profile ? profileRecord(profile) : undefined))
    throw digitalError(403, 'FORBIDDEN', 'Digital Payment access is not configured for this Department and Profile.');
}

async function eligibleProfile(value: string, categories: string[] = ['office', 'management']) {
  const profile = await resolveProfile(value);
  if (!profile) throw digitalError(404, 'PROFILE_NOT_FOUND', 'Profile not found.');
  const department = await departmentForProfile(profile);
  if (!department || !categories.includes(department.category) || !profile.legacyId)
    throw digitalError(409, 'DIGITAL_PROFILE_NOT_ELIGIBLE', 'Select a mapped Office or Management Profile.');
  return profile;
}

async function paymentProfile(res: Response, value: string, node: Capability, operation: 'view' | 'operate') {
  const actor = identity(res), policy = await policyFor(actor.user);
  const profile = await eligibleProfile(value === 'me' ? actor.profileLegacyId : value);
  if (policy.category === 'office' && !actor.admin && profile.legacyId !== actor.profileLegacyId)
    throw digitalError(403, 'FORBIDDEN', 'Only your own Digital Book allocation may be used.');
  requireAccess(policy, node, operation, profile);
  return {actor, policy, profile};
}

async function operate<T>(res: Response, operationId: string, kind: string, input: unknown, action: (session: ClientSession) => Promise<T>) {
  const actor = identity(res);
  const hash = fingerprint(kind, input, actor.actorId);
  const replay = async () => {
    const previous = await DigitalOperation.findOne({operationId}).lean();
    if (!previous) return null;
    if (previous.kind !== kind || previous.fingerprint !== hash || String(previous.actorId) !== actor.actorId)
      throw digitalError(409, 'IDEMPOTENCY_CONFLICT', 'Operation ID was already used for a different Digital Payment action.');
    return JSON.parse(previous.responseJson) as T;
  };
  const previous = await replay();
  if (previous !== null) return {data: previous, created: false};
  const session = await mongoose.startSession();
  try {
    let data: T | undefined, created = false;
    try {
      await session.withTransaction(async () => {
        const prior = await DigitalOperation.findOne({operationId}).session(session).lean();
        if (prior) {
          if (prior.kind !== kind || prior.fingerprint !== hash || String(prior.actorId) !== String(toActorId({ _id: actor.actorId })) && String(prior.actorId) !== actor.actorId)
            throw digitalError(409, 'IDEMPOTENCY_CONFLICT', 'Operation ID was already used for a different Digital Payment action.');
          data = JSON.parse(prior.responseJson) as T; return;
        }
        data = await action(session);
        await DigitalOperation.create([{operationId, kind, fingerprint: hash, responseJson: JSON.stringify(data),
          actorId: toActorId({ _id: actor.actorId }), departmentId: new Types.ObjectId(actor.departmentId)}], {session});
        created = true;
      });
    } catch (error) {
      if ((error as {code?: number}).code === 11000) {
        const concurrent = await replay();
        if (concurrent !== null) return {data: concurrent, created: false};
      }
      throw error;
    }
    if (data === undefined) throw Error('Digital operation committed without a result');
    return {data, created};
  } finally {await session.endSession();}
}

function bookView(book: LeanDoc) {
  return {id: String(book._id), legacyId: book.legacyId, type: book.type, bookAccount: book.bookAccount ?? '', bookNo: book.bookNo, firstLeaf: book.firstLeaf,
    lastLeaf: book.lastLeaf, usedLeaves: book.usedLeaves ?? 0, status: book.status, profileLegacyId: book.profileLegacyId ?? null};
}
function receiptView(receipt: LeanDoc) {
  return {id: String(receipt._id), legacyId: receipt.legacyId, bookId: String(receipt.bookId), bookNo: receipt.bookNo,
    bookType: receipt.bookType, leaf: receipt.leaf, receiptNumber: receipt.receiptNumber, date: receipt.date,
    customerId: String(receipt.customerId), customerName: receipt.customerName, customerMobile: receipt.customerMobile,
    customerPlace: receipt.customerPlace, ownerProfileLegacyId: receipt.ownerProfileLegacyId,
    profileLegacyId: receipt.profileLegacyId, actorId: receipt.actorId ? String(receipt.actorId) : null,
    cashPaise: receipt.cashPaise, bankPaise: receipt.bankPaise, totalPaise: receipt.totalPaise, purposes: receipt.purposes ?? [],
    description: receipt.description ?? '', receiverName: receipt.receiverName ?? ''};
}

part07Routes.get('/digital-payments', authenticate, async (_req, res) => {
  migrated();
  const actor = identity(res), policy = await policyFor(actor.user);
  const permissions = {
    payment: policy.can('transactions.digitalPayment.payment', 'view'),
    createPayment: policy.can('transactions.digitalPayment.payment', 'operate'),
    customers: policy.can('transactions.digitalPayment.customers', 'view'),
    collection: policy.can('transactions.digitalPayment.collection', 'view'),
    handover: policy.can('transactions.digitalPayment.handover', 'view'),
    purpose: policy.can('transactions.digitalPayment.purpose', 'view'),
    purposeOverview: policy.can('transactions.digitalPayment.purpose.manage', 'view'),
    managePurpose: actor.admin && policy.can('transactions.digitalPayment.purpose.manage', 'operate'),
    manageBooks: actor.admin && policy.can('inventory.digitalBooks', 'view'),
  };
  if (!Object.values(permissions).some(Boolean)) throw digitalError(403, 'FORBIDDEN', 'Digital Payment access is not configured.');
  const profiles = policy.category === 'office' && !actor.admin
    ? await Profile.find({legacyId: actor.profileLegacyId}).lean() as LeanDoc[]
    : await Profile.find({status: {$ne: 'Archive'}}).sort({name: 1}).limit(500).lean() as LeanDoc[];
  const authorized = [];
  for (const profile of profiles) {
    const department = await departmentForProfile(profile);
    if (!department || !['office', 'management'].includes(department.category)) continue;
    if (permissions.payment && policy.can('transactions.digitalPayment.payment', 'view', profileRecord(profile))
      || permissions.handover && policy.can('transactions.digitalPayment.handover', 'view', profileRecord(profile))
      || permissions.manageBooks && actor.admin)
      authorized.push({id: String(profile._id), legacyId: profile.legacyId, name: profile.name, category: department.category});
  }
  res.json({permissions, profiles: authorized});
});

part07Routes.get('/digital-payments/books', authenticate, async (req, res) => {
  migrated();
  const {actor, policy} = await paymentProfile(res, z.string().min(1).parse(req.query.profileId ?? 'me'), 'transactions.digitalPayment.payment', 'view');
  if (!actor.profileLegacyId && !actor.admin) throw digitalError(403, 'PROFILE_REQUIRED', 'A linked Profile is required.');
  const target = z.string().min(1).parse(req.query.profileId ?? 'me');
  const profile = await eligibleProfile(target === 'me' ? actor.profileLegacyId : target);
  requireAccess(policy, 'transactions.digitalPayment.payment', 'view', profile);
  const books = await DigitalBook.find({profileLegacyId: profile.legacyId, status: 'Issued'}).sort({type: 1, bookNo: 1}).lean() as LeanDoc[];
  const results = [];
  for (const book of books) {
    const used = new Set((await DigitalReceipt.find({bookId: book._id}, {leaf: 1}).lean()).map(row => Number(row.leaf)));
    let nextLeaf = Number(book.firstLeaf);
    while (nextLeaf <= Number(book.lastLeaf) && used.has(nextLeaf)) nextLeaf++;
    results.push({...bookView(book), nextLeaf: nextLeaf <= Number(book.lastLeaf) ? nextLeaf : null,
      remaining: Math.max(0, Number(book.lastLeaf) - Number(book.firstLeaf) + 1 - used.size)});
  }
  res.json({profile: {id: String(profile._id), legacyId: profile.legacyId, name: profile.name}, books: results});
});

part07Routes.get('/digital-payments/inventory', authenticate, async (req, res) => {
  migrated();
  const actor = identity(res), policy = await policyFor(actor.user);
  if (!actor.admin) throw digitalError(403, 'ADMIN_REQUIRED', 'Digital Book administration is reserved for Admin.');
  requireAccess(policy, 'inventory.digitalBooks', 'view');
  const status = z.enum(['Available', 'Issued', 'Collected', 'All']).default('All').parse(req.query.status ?? 'All');
  const books = await DigitalBook.find(status === 'All' ? {} : {status}).sort({normalizedType: 1, bookNo: 1}).limit(500).lean() as LeanDoc[];
  const movements = await DigitalBookMovement.find({}).sort({createdAt: -1}).limit(100).lean();
  res.json({books: books.map(bookView), movements: movements.map(row => ({id: String(row._id), kind: row.kind,
    profileLegacyId: row.profileLegacyId, bookIds: row.bookIds.map(String), date: row.date, actorId: String(row.actorId)}))});
});

const generateInput = z.object({operationId: opId, type: z.string().trim().min(1).max(100), bookAccount: z.string().trim().max(120).default(''), firstBookNo: z.number().int().positive(),
  count: z.number().int().min(1).max(1000), firstLeaf: z.number().int().positive(), leavesPerBook: z.number().int().min(1).max(10000), date: iso}).strict();
part07Routes.post('/digital-payments/books', authenticate, async (req, res) => {
  migrated();
  const input = generateInput.parse(req.body), actor = identity(res), policy = await policyFor(actor.user);
  if (!actor.admin) throw digitalError(403, 'ADMIN_REQUIRED', 'Only Admin may generate Digital Books.');
  requireAccess(policy, 'inventory.digitalBooks.create', 'operate');
  const ranges = bookRange(input.type, input.firstBookNo, input.count, input.firstLeaf, input.leavesPerBook);
  const normalizedType = input.type.toLocaleLowerCase('en-IN').replace(/\s+/g, ' ');
  const result = await operate(res, input.operationId, 'book.generate', input, async session => {
    // Serialize range generation of the same Type in independent transactions.
    await Sequence.findOneAndUpdate({key: `digital-type:${normalizedType}`}, {$inc: {value: 1}}, {upsert: true, session});
    const existing = await DigitalBook.find({normalizedType}).session(session).lean();
    for (const range of ranges) if (existing.some(book => book.normalizedBookNo === range.bookNo
      || Number(book.firstLeaf) <= range.lastLeaf && Number(book.lastLeaf) >= range.firstLeaf))
      throw digitalError(409, 'DUPLICATE_BOOK_OR_LEAF', 'A Digital Book number or leaf range is already assigned to this Type.');
    const docs = await DigitalBook.create(ranges.map(range => ({legacyId: `DBOOK_${new Types.ObjectId().toHexString()}`,
      type: input.type, bookAccount: input.bookAccount, bookNo: range.bookNo, normalizedType, normalizedBookNo: range.bookNo, firstLeaf: range.firstLeaf,
      lastLeaf: range.lastLeaf, status: 'Available', usedLeaves: 0,
      rawJson: JSON.stringify({type: input.type, no: Number(range.bookNo), first: range.firstLeaf, last: range.lastLeaf, status: 'Available'})})), {session, ordered: true});
    return {books: docs.map(book => bookView(book.toObject()))};
  });
  res.status(result.created ? 201 : 200).json({...result.data, created: result.created});
});

const movementInput = z.object({operationId: opId, profileId: z.string().min(1).max(120), bookIds: z.array(id).min(1).max(100), date: iso}).strict();
for (const kind of ['Issue', 'Return'] as const) {
  part07Routes.post(`/digital-payments/books/${kind.toLowerCase()}`, authenticate, async (req, res) => {
    migrated();
    const input = movementInput.parse(req.body), actor = identity(res), policy = await policyFor(actor.user);
    if (!actor.admin) throw digitalError(403, 'ADMIN_REQUIRED', 'Only Admin may move Digital Book stock.');
    requireAccess(policy, kind === 'Issue' ? 'inventory.digitalBooks.issue' : 'inventory.digitalBooks.return', 'operate');
    const profile = await eligibleProfile(input.profileId);
    if (kind === 'Issue' && profile.status === 'Archive') throw digitalError(409, 'PROFILE_ARCHIVED', 'Archived Profiles cannot receive Digital Books.');
    if (new Set(input.bookIds).size !== input.bookIds.length) throw digitalError(409, 'DUPLICATE_BOOK', 'Select each Book only once.');
    const result = await operate(res, input.operationId, `book.${kind}`, input, async session => {
      const books = await DigitalBook.find({_id: {$in: input.bookIds.map(value => new Types.ObjectId(value))}}).session(session);
      if (books.length !== input.bookIds.length) throw digitalError(409, 'BOOK_NOT_FOUND', 'One or more Digital Books were not found.');
      const seen = new Set<string>();
      if (kind === 'Issue') {
        const existing = await DigitalBook.find({profileLegacyId: profile.legacyId, status: {$in: ['Issued', 'Collected']}}).session(session);
        for (const book of existing) seen.add(book.normalizedType);
      }
      const before = books.map(book => bookView(book.toObject()));
      for (const book of books) {
        if (kind === 'Issue') {
          if (book.status !== 'Available' || book.profileLegacyId) throw digitalError(409, 'BOOK_NOT_AVAILABLE', 'Digital Book is not available for Issue.');
          if (seen.has(book.normalizedType)) throw digitalError(409, 'TYPE_ALREADY_ISSUED', 'Return the existing Digital Book of this Type before reissue.');
          seen.add(book.normalizedType);
        } else if (!['Issued', 'Collected'].includes(book.status) || book.profileLegacyId !== profile.legacyId)
          throw digitalError(409, 'BOOK_NOT_ISSUED', 'Digital Book does not belong to this Profile.');
        const updated = await DigitalBook.updateOne({_id: book._id, status: book.status, profileLegacyId: book.profileLegacyId ?? null},
          {$set: kind === 'Issue' ? {status: 'Issued', profileLegacyId: profile.legacyId, profileId: profile._id, departmentId: profile.departmentId}
            : {status: Number(book.usedLeaves ?? 0) ? 'Collected' : 'Available', profileLegacyId: null, profileId: null, departmentId: null}}, {session});
        if (!updated.matchedCount) throw digitalError(409, 'BOOK_CHANGED', 'Digital Book stock changed during the operation.');
      }
      const after = await DigitalBook.find({_id: {$in: books.map(book => book._id)}}).session(session).lean();
      await DigitalBookMovement.create([{operationId: input.operationId, kind, bookIds: books.map(book => book._id),
        profileId: profile._id, profileLegacyId: profile.legacyId, departmentId: new Types.ObjectId(actor.departmentId),
        actorId: toActorId({ _id: actor.actorId }), date: input.date, fingerprint: fingerprint(`book.${kind}`, input, actor.actorId),
        beforeJson: JSON.stringify(before), afterJson: JSON.stringify(after.map(bookView)), rawJson: '{}'}], {session});
      return {books: after.map(bookView), profileLegacyId: profile.legacyId};
    });
    res.status(result.created ? 201 : 200).json({...result.data, created: result.created});
  });
}

part07Routes.get('/digital-payments/customers', authenticate, async (req, res) => {
  migrated();
  const actor = identity(res), policy = await policyFor(actor.user);
  requireAccess(policy, 'transactions.digitalPayment.customers', 'view');
  const needle = z.string().max(100).default('').parse(req.query.search ?? '').toLowerCase();
  const rows = await DigitalCustomer.find({}).sort({name: 1}).limit(500).lean() as LeanDoc[];
  const profiles = await Profile.find({legacyId: {$in: rows.map(row => row.ownerProfileLegacyId)}}, {legacyId: 1, departmentId: 1}).lean() as LeanDoc[];
  const byLegacy = new Map(profiles.map(profile => [profile.legacyId, profile]));
  res.json({customers: rows.filter(row => {
    const owner = byLegacy.get(row.ownerProfileLegacyId);
    return owner && policy.can('transactions.digitalPayment.customers', 'view', profileRecord(owner))
      && [row.name, row.mobile, row.place].some(value => String(value ?? '').toLowerCase().includes(needle));
  }).slice(0, 100).map(row => ({id: String(row._id), legacyId: row.legacyId, name: row.name,
    mobile: row.mobile, place: row.place, ownerProfileLegacyId: row.ownerProfileLegacyId}))});
});

part07Routes.post('/digital-payments/customers', authenticate, async (req, res) => {
  migrated();
  const input = z.object({operationId: opId, profileId: z.string().min(1), name: z.string().trim().min(1).max(200),
    mobile: z.string().trim().min(1).max(30), place: z.string().trim().max(200).default('')}).strict().parse(req.body);
  const {actor, policy, profile} = await paymentProfile(res, input.profileId, 'transactions.digitalPayment.customers', 'operate');
  const key = customerIdentity(input.name, input.mobile);
  const result = await operate(res, input.operationId, 'customer.create', input, async session => {
    const existing = await DigitalCustomer.findOne({identityKey: key}).session(session).lean();
    if (existing) return {customer: {id: String(existing._id), name: existing.name, mobile: existing.mobile,
      place: existing.place, ownerProfileLegacyId: existing.ownerProfileLegacyId}, existing: true};
    const [created] = await DigitalCustomer.create([{legacyId: `DCUST_${new Types.ObjectId().toHexString()}`, identityKey: key,
      name: input.name, mobile: input.mobile, place: input.place, ownerProfileLegacyId: profile.legacyId, ownerProfileId: profile._id,
      createdByUserId: toActorId({ _id: actor.actorId }), rawJson: JSON.stringify({name: input.name, mobile: input.mobile, place: input.place})}], {session});
    return {customer: {id: String(created._id), name: created.name, mobile: created.mobile,
      place: created.place, ownerProfileLegacyId: created.ownerProfileLegacyId}, existing: false};
  });
  res.status(result.created && !result.data.existing ? 201 : 200).json(result.data);
});

part07Routes.get('/digital-payments/purposes', authenticate, async (req, res) => {
  migrated();
  const {profile, policy} = await paymentProfile(res, z.string().min(1).parse(req.query.profileId ?? 'me'), 'transactions.digitalPayment.purpose', 'view');
  requireAccess(policy, 'transactions.digitalPayment.payment', 'view', profile);
  const rows = await DigitalPurpose.find({active: true, $or: [{ownerProfileLegacyId: null}, {ownerProfileLegacyId: profile.legacyId}]}).sort({name: 1}).lean();
  res.json({purposes: rows.map(row => ({id: String(row._id), name: row.name, ownerProfileLegacyId: row.ownerProfileLegacyId ?? null}))});
});

part07Routes.get('/digital-payments/purpose-config', authenticate, async (_req, res) => {
  migrated();
  const policy = await policyFor(identity(res).user);
  requireAccess(policy, 'transactions.digitalPayment.purpose.manage', 'view');
  const [purposes, receipts] = await Promise.all([DigitalPurpose.find({}).sort({name: 1}).lean(), DigitalReceipt.find({}, {purposes: 1}).lean()]);
  const totals = new Map<string, number>();
  for (const receipt of receipts) for (const purpose of receipt.purposes ?? []) {
    const key = String(purpose.purposeId);
    totals.set(key, (totals.get(key) ?? 0) + Number(purpose.amountPaise ?? 0));
  }
  res.json({purposes: purposes.map(row => ({id: String(row._id), name: row.name, ownerProfileLegacyId: row.ownerProfileLegacyId ?? null,
    active: row.active, totalPaise: totals.get(String(row._id)) ?? 0}))});
});

part07Routes.post('/digital-payments/purposes', authenticate, async (req, res) => {
  migrated();
  const input = z.object({operationId: opId, name: z.string().trim().min(1).max(120), ownerProfileId: z.string().min(1).optional()}).strict().parse(req.body);
  const actor = identity(res), policy = await policyFor(actor.user);
  const profile = input.ownerProfileId ? await eligibleProfile(input.ownerProfileId) : null;
  if (profile) {
    if (!actor.admin && profile.legacyId !== actor.profileLegacyId) throw digitalError(403, 'FORBIDDEN', 'Only your own Purpose may be created.');
    requireAccess(policy, 'transactions.digitalPayment.purpose', 'operate', profile);
  } else {
    if (!actor.admin) throw digitalError(403, 'ADMIN_REQUIRED', 'Only Admin may configure common Purposes.');
    requireAccess(policy, 'transactions.digitalPayment.purpose.manage', 'operate');
  }
  const normalizedName = input.name.toLocaleLowerCase('en-IN').replace(/\s+/g, ' ');
  const result = await operate(res, input.operationId, 'purpose.create', input, async session => {
    const existing = await DigitalPurpose.findOne({normalizedName, ownerProfileLegacyId: profile?.legacyId ?? null}).session(session).lean();
    if (existing) throw digitalError(409, 'PURPOSE_EXISTS', 'A Purpose with this name already exists.');
    const [created] = await DigitalPurpose.create([{legacyId: `DPURPOSE_${new Types.ObjectId().toHexString()}`, name: input.name,
      normalizedName, ownerProfileLegacyId: profile?.legacyId ?? null, actorId: toActorId({ _id: actor.actorId }),
      rawJson: JSON.stringify({name: input.name, ownerId: profile?.legacyId ?? null})}], {session});
    return {id: String(created._id), name: created.name, ownerProfileLegacyId: created.ownerProfileLegacyId ?? null};
  });
  res.status(result.created ? 201 : 200).json(result.data);
});

const receiptInput = z.object({operationId: opId, profileId: z.string().min(1), bookId: id, leaf: z.number().int().positive(),
  customerId: id, date: iso, cash: z.string(), bank: z.string(),
  purposes: z.array(z.object({purposeId: id, amount: z.string().optional()}).strict()).min(1).max(20),
  description: z.string().max(500).default('')}).strict();
part07Routes.post('/digital-payments/receipts', authenticate, async (req, res) => {
  migrated();
  const input = receiptInput.parse(req.body);
  const {actor, policy, profile} = await paymentProfile(res, input.profileId, 'transactions.digitalPayment.payment', 'operate');
  const amounts = receiptAmounts(input);
  const result = await operate(res, input.operationId, 'receipt.create', input, async session => {
    const book = await DigitalBook.findById(input.bookId).session(session).lean();
    if (!book || book.status !== 'Issued' || book.profileLegacyId !== profile.legacyId)
      throw digitalError(409, 'BOOK_NOT_ALLOCATED', 'Select an issued Digital Book from the operating Profile.');
    const firstLeaf = Number(book.firstLeaf), lastLeaf = Number(book.lastLeaf);
    if (!Number.isSafeInteger(firstLeaf) || !Number.isSafeInteger(lastLeaf) || firstLeaf <= 0 || lastLeaf < firstLeaf)
      throw digitalError(409, 'BOOK_RANGE_UNVERIFIED', 'Digital Book leaf range must be reconciled before receiving a Payment.');
    if (input.leaf < firstLeaf || input.leaf > lastLeaf) throw digitalError(409, 'LEAF_NOT_IN_BOOK', 'Leaf does not belong to this Digital Book.');
    const used = new Set((await DigitalReceipt.find({bookId: book._id}, {leaf: 1}).session(session).lean()).map(row => Number(row.leaf)));
    let nextLeaf = firstLeaf;
    while (nextLeaf <= lastLeaf && used.has(nextLeaf)) nextLeaf++;
    if (input.leaf !== nextLeaf) throw digitalError(409, 'LEAF_NOT_AVAILABLE', 'Use the next available receipt leaf.');
    const customer = await DigitalCustomer.findById(input.customerId).session(session).lean();
    if (!customer) throw digitalError(404, 'CUSTOMER_NOT_FOUND', 'Select an existing Digital Payment Customer.');
    const owner = await Profile.findOne({legacyId: customer.ownerProfileLegacyId}).session(session).lean();
    if (!owner || !policy.can('transactions.digitalPayment.customers', 'view', profileRecord(owner)))
      throw digitalError(403, 'FORBIDDEN', 'The selected Customer is outside the authorized Digital Payment scope.');
    const purposeIds = input.purposes.map(row => new Types.ObjectId(row.purposeId));
    const purposes = await DigitalPurpose.find({_id: {$in: purposeIds}, active: true,
      $or: [{ownerProfileLegacyId: null}, {ownerProfileLegacyId: profile.legacyId}]}).session(session).lean();
    if (purposes.length !== purposeIds.length) throw digitalError(409, 'PURPOSE_NOT_AVAILABLE', 'Select an available Purpose.');
    const byId = new Map(purposes.map(purpose => [String(purpose._id), purpose]));
    const snapshots = input.purposes.map((item, index) => {
      const purpose = byId.get(item.purposeId)!;
      return {purposeId: purpose._id, legacyId: purpose.legacyId, name: purpose.name, amountPaise: amounts.amounts[index]};
    });
    const [receipt] = await DigitalReceipt.create([{legacyId: `DREC_${new Types.ObjectId().toHexString()}`,
      operationId: input.operationId, fingerprint: fingerprint('receipt.create', input, actor.actorId),
      bookId: book._id, bookLegacyId: book.legacyId, bookNo: book.bookNo, bookType: book.type, leaf: input.leaf,
      receiptNumber: `${book.bookNo}/${input.leaf}`, customerId: customer._id, customerLegacyId: customer.legacyId,
      customerName: customer.name, customerMobile: customer.mobile, customerPlace: customer.place,
      ownerProfileLegacyId: customer.ownerProfileLegacyId, profileId: profile._id, profileLegacyId: profile.legacyId,
      actorId: toActorId({ _id: actor.actorId }), departmentId: new Types.ObjectId(actor.departmentId),
      date: input.date, occurredAt: new Date(), cashPaise: amounts.cashPaise, bankPaise: amounts.bankPaise,
      totalPaise: amounts.totalPaise, purposes: snapshots,
      description: input.description, receiverName: String((actor.user as LeanDoc).name ?? ''),
      rawJson: JSON.stringify({...input, cashPaise: amounts.cashPaise, bankPaise: amounts.bankPaise,
        purposes: snapshots.map(item => ({id: item.legacyId, name: item.name, amountPaise: item.amountPaise}))})}], {session});
    const count = Number(book.usedLeaves ?? 0);
    const update = await DigitalBook.updateOne({_id: book._id, profileLegacyId: profile.legacyId, status: 'Issued',
      usedLeaves: count}, {$set: {status: count + 1 === lastLeaf - firstLeaf + 1 ? 'Collected' : 'Issued'}, $inc: {usedLeaves: 1}}, {session});
    if (!update.matchedCount) throw digitalError(409, 'STOCK_CHANGED', 'Digital Book receipt stock changed; reload before saving.');
    return {receipt: receiptView(receipt.toObject())};
  });
  res.status(result.created ? 201 : 200).json({...result.data, created: result.created});
});

part07Routes.get('/digital-payments/receipts', authenticate, async (req, res) => {
  migrated();
  const {profile} = await paymentProfile(res, z.string().min(1).parse(req.query.profileId ?? 'me'), 'transactions.digitalPayment.payment', 'view');
  const rows = await DigitalReceipt.find({profileLegacyId: profile.legacyId}).sort({occurredAt: -1, _id: -1}).limit(200).lean();
  res.json({receipts: rows.map(receiptView)});
});

part07Routes.get('/digital-payments/receipts/:receiptId', authenticate, async (req, res) => {
  migrated();
  const receipt = await DigitalReceipt.findById(id.parse(req.params.receiptId)).lean();
  if (!receipt) throw digitalError(404, 'NOT_FOUND', 'Receipt was not found.');
  await paymentProfile(res, receipt.profileLegacyId, 'transactions.digitalPayment.payment', 'view');
  res.json({receipt: receiptView(receipt)});
});

part07Routes.get('/digital-payments/collections', authenticate, async (req, res) => {
  migrated();
  const actor = identity(res), policy = await policyFor(actor.user);
  requireAccess(policy, 'transactions.digitalPayment.collection', 'view');
  const search = z.string().max(100).default('').parse(req.query.search ?? '').toLowerCase();
  const from = z.union([iso, z.literal('')]).default('').parse(req.query.from ?? '');
  const to = z.union([iso, z.literal('')]).default('').parse(req.query.to ?? '');
  const rows = await DigitalReceipt.find({}).sort({occurredAt: -1, _id: -1}).limit(500).lean();
  const profiles = await Profile.find({legacyId: {$in: rows.map(row => row.profileLegacyId)}}, {legacyId: 1, departmentId: 1}).lean();
  const byLegacy = new Map(profiles.map(profile => [profile.legacyId, profile]));
  res.json({rows: rows.filter(row => {
    const profile = byLegacy.get(row.profileLegacyId);
    return profile && policy.can('transactions.digitalPayment.collection', 'view', profileRecord(profile))
      && (!from || row.date >= from) && (!to || row.date <= to)
      && [row.customerName, row.customerMobile, row.receiptNumber].some(value => String(value ?? '').toLowerCase().includes(search));
  }).slice(0, 200).map(receiptView)});
});

part07Routes.get('/digital-payments/handover', authenticate, async (req, res) => {
  migrated();
  const {profile} = await paymentProfile(res, z.string().min(1).parse(req.query.profileId ?? 'me'), 'transactions.digitalPayment.handover', 'view');
  const [receipts, history] = await Promise.all([
    DigitalReceipt.find({profileLegacyId: profile.legacyId}, {cashPaise: 1, bankPaise: 1}).lean(),
    DigitalHandover.find({profileLegacyId: profile.legacyId}).sort({date: -1, _id: -1}).limit(100).lean(),
  ]);
  const cashPaise = receipts.reduce((sum, row) => sum + Number(row.cashPaise), 0) - history.reduce((sum, row) => sum + Number(row.cashPaise), 0);
  const bankPaise = receipts.reduce((sum, row) => sum + Number(row.bankPaise), 0) - history.reduce((sum, row) => sum + Number(row.bankPaise), 0);
  res.json({profile: {legacyId: profile.legacyId, name: profile.name}, cashPaise, bankPaise,
    totalPaise: cashPaise + bankPaise, balanced: cashPaise >= 0 && bankPaise >= 0,
    history: history.map(row => ({id: String(row._id), date: row.date, status: row.status, cashierName: row.cashierName,
      cashPaise: row.cashPaise, bankPaise: row.bankPaise}))});
});
