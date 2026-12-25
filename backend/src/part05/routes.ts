import crypto from 'node:crypto';
import {Router, type Request, type Response} from 'express';
import mongoose, {Types, type ClientSession} from 'mongoose';
import {z} from 'zod';
import {adminOnly, authenticate, isLegacyReadOnly, actorId as toActorId} from '../auth.js';
import {BoxCollection, BoxCustomer, BoxInventoryConfig, BoxMove, BoxOperation, BoxOrder, BoxType, BoxUnit, Profile} from '../models.js';
import {BoxInventoryError, moveBoxUnit, type BoxCondition, type BoxMovement, type BoxUnitState} from '../domain/boxInventory.js';
import {todayIso, validIsoDate} from '../domain/dates.js';
import {parseRupeesToPaise} from '../domain/money.js';
import {profileRecord, profileSummary, type LeanDoc} from '../part02/views.js';
import type {Capability} from '../permissions/policy.js';
import {policyFor, type UserIdentity} from '../permissions/service.js';
import {boxFail, boxPermission, boxProfile, collectionDetails, collectionRows, customerRows, orderRows, unitRows, type BoxPolicy} from './views.js';

export const part05Routes = Router();
const operationId = z.string().min(8).max(120);
const isoDate = z.string().refine(validIsoDate, 'Use YYYY-MM-DD.');
const profileId = z.string().min(1).max(120);
const unitIds = z.array(z.string().min(1).max(150)).min(1).max(500);
const condition = z.enum(['Fresh', 'Used', 'Damaged', 'Lost']);
const id = z.string().regex(/^[a-f\d]{24}$/i);
const exportFormat = z.enum(['print', 'download', 'share']);

function requireMigrated() {
  if (isLegacyReadOnly()) throw boxFail(409, 'LEGACY_READ_ONLY', 'Box operations are available after verified migration.');
}

function actor(res: Response) {
  const user = res.locals.user as UserIdentity;
  const departmentId = user.activeDepartmentId ? String(user.activeDepartmentId) : '';
  if (!departmentId || !user.departmentIds?.some(value => String(value) === departmentId))
    throw boxFail(403, 'DEPARTMENT_REQUIRED', 'Select an assigned active Department.');
  return {user, departmentId, userId: String(user._id), admin: String(user.role).toLowerCase() === 'admin'};
}

async function context(res: Response, target: string, capability: Capability, admin = false) {
  const identity = actor(res);
  const profile = await boxProfile(target === 'me' ? String(identity.user.profileId ?? '') : target);
  const policy = await policyFor(identity.user);
  if (admin && !identity.admin) throw boxFail(403, 'ADMIN_REQUIRED', 'Only an authorized Administrator can move administrative stock.');
  if (policy.restrictedProfileOnly && identity.user.profileId !== profile.legacyId)
    throw boxFail(403, 'FORBIDDEN', 'This operation requires your own assigned Profile.');
  boxPermission(policy, capability, 'operate', profile);
  return {profile, policy, ...identity};
}

async function authorizeCustomer(customerId: string, capability: Capability, policy: BoxPolicy, session?: ClientSession) {
  const customer = id.safeParse(customerId).success
    ? await BoxCustomer.findById(customerId).session(session ?? null).lean()
    : await BoxCustomer.findOne({legacyId: customerId}).session(session ?? null).lean();
  if (!customer) throw boxFail(404, 'CUSTOMER_NOT_FOUND', 'Select an existing Customer.');
  const owner = await Profile.findOne({legacyId: customer.profileLegacyId}).session(session ?? null).lean();
  if (!owner) throw boxFail(409, 'CUSTOMER_OWNER_UNMAPPED', 'Customer owner Profile requires mapping.');
  boxPermission(policy, capability, 'operate', owner as LeanDoc);
  return {customer, owner};
}

async function operation<T>(identity: ReturnType<typeof actor>, key: string, kind: string, input: unknown,
  write: (session: ClientSession) => Promise<T>): Promise<{data: T; replay: boolean}> {
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify({kind, input})).digest('hex');
  const replay = async () => {
    const previous = await BoxOperation.findOne({operationId: key}).lean();
    if (!previous) return null;
    if (previous.kind !== kind || previous.fingerprint !== fingerprint || String(previous.actorId) !== String(toActorId(identity.user)) && String(previous.actorId) !== identity.userId)
      throw boxFail(409, 'IDEMPOTENCY_CONFLICT', 'Operation ID was already used for a different Box operation.');
    return {data: JSON.parse(previous.responseJson) as T, replay: true};
  };
  const prior = await replay();
  if (prior) return prior;
  const session = await mongoose.startSession();
  try {
    let result: T | undefined;
    let found = false;
    await session.withTransaction(async () => {
      const previous = await BoxOperation.findOne({operationId: key}).session(session).lean();
      if (previous) {
        if (previous.kind !== kind || previous.fingerprint !== fingerprint || String(previous.actorId) !== String(toActorId(identity.user)) && String(previous.actorId) !== identity.userId)
          throw boxFail(409, 'IDEMPOTENCY_CONFLICT', 'Operation ID was already used for a different Box operation.');
        result = JSON.parse(previous.responseJson) as T; found = true; return;
      }
      result = await write(session);
      await BoxOperation.create([{operationId: key, kind, fingerprint, responseJson: JSON.stringify(result),
        actorId: toActorId(identity.user), departmentId: new Types.ObjectId(identity.departmentId)}], {session});
    });
    if (result === undefined) throw Error('Box operation completed without a result');
    return {data: result, replay: found};
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {
      const existing = await replay();
      if (existing) return existing;
    }
    throw error;
  } finally {await session.endSession();}
}

// ----- Scoped inventory, Customers, Orders and exports -----
part05Routes.get('/boxes/units', authenticate, async (req, res) => {
  requireMigrated();
  const input = z.object({profileId: profileId.optional(), customerId: z.string().max(150).optional(),
    purpose: z.enum(['profileIssue', 'profileReturn', 'customerIssue', 'customerReturn']).optional(),
    query: z.string().max(120).optional(), type: z.string().max(100).optional(),
    status: z.string().max(40).optional(), condition: z.string().max(30).optional(), location: z.string().max(30).optional()}).parse(req.query);
  const policy = await policyFor(res.locals.user);
  const profile = input.profileId ? await boxProfile(input.profileId === 'me' ? String(res.locals.user.profileId) : input.profileId) : undefined;
  if (input.customerId && input.purpose !== 'customerReturn') throw boxFail(400, 'INVALID_FILTER', 'Customer unit selection is only available for Customer Return.');
  const customerLegacyId = input.customerId ? (await authorizeCustomer(input.customerId, 'inventory.boxes.customerReturn', policy)).customer.legacyId : undefined;
  res.json(await unitRows(policy, input.purpose ? `inventory.boxes.${input.purpose}` as Capability : 'inventory.boxes.inventory',
    {...input, customerId: customerLegacyId, profile}));
});

part05Routes.get('/boxes/profiles', authenticate, async (req, res) => {
  requireMigrated();
  const purpose = z.enum(['inventory', 'issued', 'history', 'customers', 'collectionTracking', 'collectedByOthers',
    'profileIssue', 'profileReturn', 'customerIssue', 'customerReturn', 'addCollection']).parse(req.query.purpose);
  const policy = await policyFor(res.locals.user);
  const capability = `inventory.boxes.${purpose}` as Capability;
  boxPermission(policy, capability, 'view');
  const profiles = await Profile.find({status: {$ne: 'Archive'}}).sort({name: 1}).lean();
  res.json(profiles.filter(profile => (!policy.restrictedProfileOnly || profile.legacyId === res.locals.user.profileId)
    && policy.can(capability, 'view', profileRecord(profile as LeanDoc)))
    .map(profile => ({id: String(profile._id), legacyId: profile.legacyId, name: profile.name, status: profile.status})));
});

part05Routes.get('/boxes/issued', authenticate, async (req, res) => {
  requireMigrated();
  const input = z.object({profileId: profileId.optional(), query: z.string().max(120).optional(), status: z.string().max(40).optional(),
    type: z.string().max(100).optional(), condition: z.string().max(30).optional()}).parse(req.query);
  const policy = await policyFor(res.locals.user);
  const profile = input.profileId ? await boxProfile(input.profileId === 'me' ? String(res.locals.user.profileId) : input.profileId) : undefined;
  const data = await unitRows(policy, 'inventory.boxes.issued', {...input, profile});
  res.json({...data, units: data.units.filter(unit => unit.location !== 'stock' && unit.location !== 'archived')});
});

part05Routes.get('/boxes/customers', authenticate, async (req, res) => {
  requireMigrated();
  const input = z.object({profileId: profileId.optional(), query: z.string().max(120).optional(), status: z.enum(['All', 'Active', 'Non-Active']).optional(),
    purpose: z.enum(['customerIssue', 'customerReturn', 'addCollection']).optional()}).parse(req.query);
  const policy = await policyFor(res.locals.user);
  const profile = input.profileId ? await boxProfile(input.profileId === 'me' ? String(res.locals.user.profileId) : input.profileId) : undefined;
  res.json(await customerRows(policy, {...input, profile, purpose: input.purpose ? `inventory.boxes.${input.purpose}` as Capability : undefined}));
});

part05Routes.get('/boxes/customers/:customerId/collections', authenticate, async (req, res) => {
  requireMigrated();
  const policy = await policyFor(res.locals.user);
  const customer = await BoxCustomer.findOne(id.safeParse(req.params.customerId).success ? {_id: req.params.customerId} : {legacyId: req.params.customerId}).lean();
  if (!customer) throw boxFail(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
  const owner = await boxProfile(customer.profileLegacyId ?? '');
  boxPermission(policy, 'inventory.boxes.collectionTracking', 'view', owner);
  res.json({customerId: customer.legacyId, ownerProfileLegacyId: owner.legacyId, rows: await collectionDetails(customer.legacyId)});
});

part05Routes.get('/boxes/orders', authenticate, async (_req, res) => {
  requireMigrated();
  const policy = await policyFor(res.locals.user);
  const [data, config] = await Promise.all([orderRows(policy), BoxInventoryConfig.findById('primary').lean()]);
  res.json({...data, vendors: config?.vendors ?? [], permissions: {manage: actor(res).admin && data.permissions.manage}});
});

const collectionFilters = z.object({profileId: profileId.optional(), from: isoDate.optional(), to: isoDate.optional(),
  query: z.string().max(120).optional()});
async function filteredCollections(res: Response, query: unknown, kind: 'tracking' | 'byOthers') {
  const input = collectionFilters.parse(query);
  if (input.from && input.to && input.from > input.to) throw boxFail(400, 'INVALID_RANGE', 'From date cannot be after To date.');
  const policy = await policyFor(res.locals.user);
  const profile = input.profileId ? await boxProfile(input.profileId === 'me' ? String(res.locals.user.profileId) : input.profileId) : undefined;
  return collectionRows(policy, kind, {...input, profile});
}
part05Routes.get('/boxes/collections/tracking', authenticate, async (req, res) => {
  requireMigrated(); res.json(await filteredCollections(res, req.query, 'tracking'));
});
part05Routes.get('/boxes/collections/by-others', authenticate, async (req, res) => {
  requireMigrated(); res.json(await filteredCollections(res, req.query, 'byOthers'));
});
part05Routes.get('/boxes/collections/export', authenticate, async (req, res) => {
  requireMigrated();
  const input = collectionFilters.extend({view: z.enum(['tracking', 'byOthers']), format: exportFormat}).parse(req.query);
  const policy = await policyFor(res.locals.user);
  const capability = input.view === 'tracking' ? 'inventory.boxes.collectionTracking' : 'inventory.boxes.collectedByOthers';
  const profile = input.profileId ? await boxProfile(input.profileId === 'me' ? String(res.locals.user.profileId) : input.profileId) : undefined;
  boxPermission(policy, `${capability}.${input.format}` as Capability, 'view', profile);
  const data = await filteredCollections(res, input, input.view);
  const headers = ['Date', 'Time', 'Customer Name', 'Mobile Number', 'Customer Owner', 'Collected By', 'Amount'];
  res.json({format: input.format, title: input.view === 'tracking' ? 'Collection Tracking' : 'Collected by Others',
    filename: input.view === 'tracking' ? 'collection-tracking' : 'collected-by-others', generatedAt: new Date().toISOString(), headers,
    rows: data.rows.map(row => [row.date, row.time, row.customerName, row.mobile, row.ownerProfileName, row.collectedByName, row.amountPaise / 100])});
});

part05Routes.get('/boxes/export', authenticate, async (req, res) => {
  requireMigrated();
  const input = z.object({view: z.enum(['inventory', 'issued', 'customers', 'orders']), format: exportFormat, profileId: profileId.optional(),
    customerId: z.string().max(150).optional(), from: isoDate.optional(), to: isoDate.optional(), orderTab: z.enum(['Status', 'History']).optional(),
    query: z.string().max(120).optional(), type: z.string().max(100).optional(), status: z.string().max(40).optional(),
    condition: z.string().max(30).optional(), location: z.string().max(30).optional()}).parse(req.query);
  const policy = await policyFor(res.locals.user);
  const capability = `inventory.boxes.${input.view}` as Capability;
  const profile = input.profileId ? await boxProfile(input.profileId === 'me' ? String(res.locals.user.profileId) : input.profileId) : undefined;
  boxPermission(policy, `${capability}.${input.format}` as Capability, 'view', profile);
  let headers: string[], rows: Array<Array<string | number>>;
  if (input.view === 'customers') {
    const data = await customerRows(policy, {profile, query: input.query, status: input.status});
    headers = ['Customer Name', 'Mobile Number', 'Owner Profile', 'Status', 'Box Count', 'Box Account', 'Full Address'];
    rows = data.customers.filter(c => !input.customerId || c.legacyId === input.customerId).map(c => [c.name, c.mobile, c.ownerProfileName, c.status, c.boxCount,
      c.boxAccount.map(b => b.serial || b.boxNo || `No Serial (${b.type})`).join(', '), c.address]);
  } else if (input.view === 'orders') {
    const data = await orderRows(policy);
    headers = ['Order Date', 'Vendor', 'Status', 'Receive Date', 'Box Type / Count / Serial', 'Total'];
    rows = data.orders.filter(o => (!input.orderTab || input.orderTab !== 'History' || o.receivedDate)
      && (!input.from || (input.orderTab === 'History' ? o.receivedDate || '' : o.date) >= input.from)
      && (!input.to || (input.orderTab === 'History' ? o.receivedDate || '' : o.date) <= input.to))
      .map(o => [o.date, o.vendor, o.status, o.receivedDate || '', o.items.map(item => `${item.type} ×${item.count} ${item.serialPrefix ? `${item.serialPrefix}${item.serialStart}–${item.serialPrefix}${item.serialEnd}` : 'No Serial'}`).join(' | '), o.totalPaise / 100]);
  } else {
    const data = await unitRows(policy, capability, {...input, profile});
    headers = ['Box Number', 'Serial', 'Type', 'Condition', 'Status', 'Holder', 'Customer', 'Issue Date', 'Lost Reason'];
    rows = data.units.filter(unit => input.view !== 'issued' || unit.location !== 'stock' && unit.location !== 'archived')
      .map(unit => [unit.boxNo, unit.serial || 'No Serial', unit.type, unit.condition, unit.status, unit.holder, unit.customerName, unit.issueDate, unit.lostReason]);
  }
  res.json({format: input.format, title: `Boxes — ${input.view}`, filename: `boxes-${input.view}`, generatedAt: new Date().toISOString(), headers, rows});
});

// ----- Customer creation and individual physical Box movements -----
const customerCreateSchema = z.object({operationId, profileId, name: z.string().trim().min(1).max(200), mobile: z.string().trim().min(1).max(30),
  address: z.string().trim().max(500).default(''), landmark: z.string().trim().max(200).default('')}).strict();
part05Routes.post('/boxes/customers', authenticate, async (req, res) => {
  requireMigrated();
  const input = customerCreateSchema.parse(req.body);
  const ctx = await context(res, input.profileId, 'inventory.boxes.customers');
  const key = `${input.name.toLocaleLowerCase()}|${input.mobile.replace(/\D/g, '')}`;
  const result = await operation(ctx, input.operationId, 'customerCreate', input, async session => {
    const prior = await BoxCustomer.findOne({$or: [{identityKey: key}, {mobile: input.mobile,
      name: {$regex: `^${input.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i'}}]}).session(session).lean();
    if (prior) throw boxFail(409, 'CUSTOMER_EXISTS', `Customer already exists as ${prior.legacyId}; select the existing Customer.`);
    const legacyId = `C_${crypto.randomUUID()}`;
    const [customer] = await BoxCustomer.create([{legacyId, profileLegacyId: ctx.profile.legacyId, profileId: ctx.profile._id,
      originalOwnerLegacyId: ctx.profile.legacyId, createdByProfileLegacyId: ctx.profile.legacyId, createdByUserId: toActorId(ctx.user),
      identityKey: key, name: input.name, mobile: input.mobile, address: input.address, landmark: input.landmark,
      date: todayIso(), stockStored: {}, rawJson: JSON.stringify({...input, id: legacyId, pid: ctx.profile.legacyId})}], {session});
    return {customerId: String(customer._id), legacyId, ownerProfileLegacyId: ctx.profile.legacyId};
  });
  res.status(result.replay ? 200 : 201).json(result.data);
});

const moveSchema = z.object({operationId, profileId, unitIds, customerId: z.string().min(1).max(150).optional(),
  date: isoDate.optional(), condition: condition.optional(), reason: z.string().trim().max(500).optional()}).strict();

async function handleMovement(req: Request, res: Response, mode: BoxMovement) {
  requireMigrated();
  const input = moveSchema.parse(req.body);
  if (new Set(input.unitIds).size !== input.unitIds.length) throw boxFail(400, 'DUPLICATE_BOX', 'Select each Box only once.');
  const capability = `inventory.boxes.${mode}` as Capability;
  const admin = mode === 'profileIssue' || mode === 'profileReturn';
  const ctx = await context(res, input.profileId, capability, admin);
  if ((mode === 'customerIssue' || mode === 'customerReturn') !== !!input.customerId)
    throw boxFail(400, 'CUSTOMER_REQUIRED', 'Select a Customer for a Customer Box operation.');
  if ((mode === 'profileReturn' || mode === 'customerReturn') !== !!input.condition)
    throw boxFail(400, 'BOX_CONDITION_REQUIRED', 'Select the Return condition only for a Return operation.');
  if (input.customerId) await authorizeCustomer(input.customerId, capability, ctx.policy);
  const date = input.date ?? todayIso();
  const result = await operation(ctx, input.operationId, mode, {...input, date}, async session => {
    const currentProfile = await Profile.findById(ctx.profile._id).session(session).lean();
    if (!currentProfile || ((mode === 'profileIssue' || mode === 'customerIssue') && currentProfile.status === 'Archive'))
      throw boxFail(409, 'PROFILE_INACTIVE', 'Box Issue requires an active Profile.');
    boxPermission(ctx.policy, capability, 'operate', currentProfile as LeanDoc);
    const chosenCustomer = input.customerId ? await authorizeCustomer(input.customerId, capability, ctx.policy, session) : null;
    const units = await BoxUnit.find({legacyId: {$in: input.unitIds}}).session(session).lean();
    if (units.length !== input.unitIds.length) throw boxFail(409, 'BOX_NOT_AVAILABLE', 'A selected Box was not found.');
    const unitMap = new Map(units.map(unit => [unit.legacyId, unit]));
    const unitChanges: Array<{before: BoxUnitState & {uid: string}; after: BoxUnitState & {uid: string}}> = [];
    for (const unitId of input.unitIds) {
      const unit = unitMap.get(unitId)!;
      const before: BoxUnitState & {uid: string} = {uid: unit.legacyId, legacyId: unit.legacyId, type: unit.type, serial: unit.serial ?? undefined,
        boxNo: unit.boxNo, condition: unit.condition as BoxCondition, location: unit.location as BoxUnitState['location'],
        profileLegacyId: unit.profileLegacyId, customerLegacyId: unit.customerLegacyId,
        lostDate: unit.lostDate, lostReturned: unit.lostReturned, lostReason: unit.lostReason, lostReturnDate: unit.lostReturnDate};
      const after = {...moveBoxUnit(before, mode, currentProfile!.legacyId!, date,
        chosenCustomer ? {legacyId: chosenCustomer.customer.legacyId, ownerProfileLegacyId: chosenCustomer.owner.legacyId!} : undefined,
        input.condition, input.reason), uid: unit.legacyId};
      const updated = await BoxUnit.updateOne({_id: unit._id, version: unit.version, location: unit.location,
        profileLegacyId: unit.profileLegacyId, customerLegacyId: unit.customerLegacyId}, {$set: {
          location: after.location, profileLegacyId: after.profileLegacyId, customerLegacyId: after.customerLegacyId,
          condition: after.condition, lostDate: after.lostDate || '', lostReturned: after.lostReturned ?? false,
          lostReason: after.lostReason || '', lostReturnDate: after.lostReturnDate || '',
        }, $inc: {version: 1}}, {session});
      if (updated.modifiedCount !== 1) throw boxFail(409, 'CONCURRENT_BOX_MOVE', 'Box custody changed during the operation; reload and try again.');
      unitChanges.push({before, after});
    }
    const action = mode === 'profileReturn' && input.condition === 'Lost' ? 'Lost Returned'
      : mode === 'customerReturn' && input.condition === 'Lost' ? 'Lost Return'
        : mode.endsWith('Return') ? 'Return' : 'Issue';
    const changes = [...unitChanges.reduce((byKey, change) => {
      const key = `${change.after.type}\u0000${change.after.condition}`;
      const entry = byKey.get(key) ?? {type: change.after.type, condition: change.after.condition, count: 0, from: {} as Record<string, number>};
      entry.count++; entry.from[change.before.condition] = (entry.from[change.before.condition] ?? 0) + 1;
      byKey.set(key, entry); return byKey;
    }, new Map<string, {type: string; condition: string; count: number; from: Record<string, number>}>()).values()];
    const legacyId = `BXM_${crypto.randomUUID()}`;
    const [move] = await BoxMove.create([{legacyId, operationId: input.operationId, profileLegacyId: currentProfile!.legacyId,
      profileId: currentProfile!._id, customerLegacyId: chosenCustomer?.customer.legacyId ?? null,
      customerOwnerLegacyId: chosenCustomer?.owner.legacyId ?? null, customerName: chosenCustomer?.customer.name ?? '',
      date, action, changes, hasUnitChanges: true, unitChanges, reason: input.reason || '', actorId: toActorId(ctx.user),
      departmentId: new Types.ObjectId(ctx.departmentId), occurredAt: new Date(), rawJson: JSON.stringify({unitChanges, date, action, reason: input.reason || ''})}], {session});
    return {moveId: String(move._id), legacyId, action, date, profile: profileSummary(currentProfile as LeanDoc),
      customerId: chosenCustomer?.customer.legacyId ?? null, units: unitChanges.map(change => ({id: change.after.uid, condition: change.after.condition,
        location: change.after.location, profileLegacyId: change.after.profileLegacyId, customerLegacyId: change.after.customerLegacyId}))};
  });
  res.status(result.replay ? 200 : 201).json(result.data);
}

part05Routes.post('/boxes/profile-issue', authenticate, async (req, res) => handleMovement(req, res, 'profileIssue'));
part05Routes.post('/boxes/profile-return', authenticate, async (req, res) => handleMovement(req, res, 'profileReturn'));
part05Routes.post('/boxes/customer-issue', authenticate, async (req, res) => handleMovement(req, res, 'customerIssue'));
part05Routes.post('/boxes/customer-return', authenticate, async (req, res) => handleMovement(req, res, 'customerReturn'));

const collectionSchema = z.object({operationId, profileId, customerId: z.string().min(1).max(150), amount: z.union([z.string(), z.number()])}).strict();
part05Routes.post('/boxes/collections', authenticate, async (req, res) => {
  requireMigrated();
  const input = collectionSchema.parse(req.body);
  const ctx = await context(res, input.profileId, 'inventory.boxes.addCollection');
  await authorizeCustomer(input.customerId, 'inventory.boxes.addCollection', ctx.policy);
  let amountPaise: number;
  try {amountPaise = parseRupeesToPaise(input.amount, 'Collection');}
  catch {throw boxFail(400, 'INVALID_AMOUNT', 'Enter an exact Collection amount with at most two decimal places.');}
  if (amountPaise <= 0) throw boxFail(400, 'INVALID_AMOUNT', 'Collection must be greater than zero.');
  const result = await operation(ctx, input.operationId, 'addCollection', {...input, amountPaise}, async session => {
    const {customer, owner} = await authorizeCustomer(input.customerId, 'inventory.boxes.addCollection', ctx.policy, session);
    const collecting = await Profile.findById(ctx.profile._id).session(session).lean();
    if (!collecting || collecting.status === 'Archive') throw boxFail(409, 'PROFILE_INACTIVE', 'Select an active collecting Profile.');
    const now = new Date(), date = todayIso();
    const legacyId = `BC_${crypto.randomUUID()}`;
    const [entry] = await BoxCollection.create([{legacyId, operationId: input.operationId, profileLegacyId: owner.legacyId,
      profileId: owner._id, sheetLegacyId: `BXS_${owner.legacyId}`, customerLegacyId: customer.legacyId, customerId: customer._id,
      date, amountStored: amountPaise / 100, amountPaise, collectedByLegacyId: collecting.legacyId, collectedByName: collecting.name,
      collectedByProfileId: collecting._id, actorId: toActorId(ctx.user), departmentId: new Types.ObjectId(ctx.departmentId),
      occurredAt: now, rawJson: JSON.stringify({id: legacyId, customerId: customer.legacyId, amount: amountPaise / 100,
        profileId: owner.legacyId, collectedByProfileId: collecting.legacyId, date, occurredAt: now.toISOString()})}], {session});
    return {id: String(entry._id), legacyId, customerId: customer.legacyId, ownerProfileLegacyId: owner.legacyId,
      collectedByProfileLegacyId: collecting.legacyId, amountPaise, date, occurredAt: now.toISOString()};
  });
  res.status(result.replay ? 200 : 201).json(result.data);
});

// ----- Purchase Order creation/editing and receiving into administrative stock -----
const orderItem = z.object({type: z.string().trim().min(1).max(100), count: z.number().int().min(1).max(50000),
  rate: z.union([z.string(), z.number()])}).strict();
const orderInput = z.object({operationId, date: isoDate, vendor: z.string().trim().min(1).max(150), items: z.array(orderItem).min(1).max(50),
  version: z.number().int().min(0).optional()}).strict();

function requireAdminOrders(res: Response, policy: BoxPolicy) {
  const identity = actor(res);
  if (!identity.admin) throw boxFail(403, 'ADMIN_REQUIRED', 'Only an Administrator can manage Box Orders.');
  boxPermission(policy, 'inventory.boxes.orders', 'operate');
  return identity;
}

async function orderItems(input: z.infer<typeof orderInput>, session: ClientSession, editing?: LeanDoc) {
  if (new Set(input.items.map(item => item.type.toLocaleLowerCase())).size !== input.items.length)
    throw boxFail(400, 'DUPLICATE_BOX_TYPE', 'Select each Box Type only once.');
  const [types, orders] = await Promise.all([BoxType.find({}).session(session).lean(), BoxOrder.find({}).session(session).lean()]);
  const byName = new Map(types.map(type => [type.name, type]));
  const updates = new Map<string, number>();
  const items = input.items.map(item => {
    const type = byName.get(item.type);
    if (!type) throw boxFail(400, 'BOX_TYPE_NOT_FOUND', `Create Box Type ${item.type} before ordering.`);
    let ratePaise: number;
    try {ratePaise = parseRupeesToPaise(item.rate, 'Box rate');}
    catch {throw boxFail(400, 'INVALID_AMOUNT', 'Use a valid Box rate with at most two decimal places.');}
    if (ratePaise < 0 || !Number.isSafeInteger(ratePaise * item.count)) throw boxFail(400, 'INVALID_AMOUNT', 'Box Order total exceeds the supported range.');
    const prefix = type.serialPrefix || '';
    if (!prefix) return {type: item.type, count: item.count, ratePaise, serialPrefix: '', serialStart: null, serialEnd: null, serialWidth: 1};
    const latest = Math.max(type.serialStart ?? 1, type.nextSerial ?? type.serialStart ?? 1,
      ...orders.flatMap(order => order.items.filter(row => row.serialPrefix === prefix && row.serialEnd != null).map(row => row.serialEnd! + 1)));
    const previous = editing?.items?.find((row: LeanDoc) => row.type === item.type && row.serialPrefix === prefix);
    const start = previous && Number.isSafeInteger(previous.serialStart) && Number.isSafeInteger(previous.serialEnd)
      && (item.count <= previous.serialEnd - previous.serialStart + 1 || previous.serialEnd + 1 === latest)
      ? previous.serialStart as number : latest;
    const end = start + item.count - 1;
    if (!Number.isSafeInteger(end) || end >= Number.MAX_SAFE_INTEGER) throw boxFail(400, 'INVALID_SERIAL_RANGE', 'Box serial range exceeds the supported range.');
    updates.set(type.name, Math.max(updates.get(type.name) ?? 0, latest, end + 1));
    return {type: item.type, count: item.count, ratePaise, serialPrefix: prefix, serialStart: start, serialEnd: end, serialWidth: type.serialWidth ?? 1};
  });
  for (const [name, nextSerial] of updates) await BoxType.updateOne({name}, {$max: {nextSerial}}, {session});
  return items;
}

part05Routes.post('/boxes/types', authenticate, adminOnly, async (req, res) => {
  requireMigrated();
  const input = z.object({operationId, name: z.string().trim().min(1).max(100), startingSerial: z.string().trim().max(30).optional()}).strict().parse(req.body);
  const policy = await policyFor(res.locals.user);
  const identity = requireAdminOrders(res, policy);
  const match = input.startingSerial ? /^([A-Za-z]+)(\d+)$/.exec(input.startingSerial) : null;
  if (input.startingSerial && (!match || !Number.isSafeInteger(Number(match[2])) || Number(match[2]) < 1))
    throw boxFail(400, 'INVALID_SERIAL', 'Starting serial must have letters and a positive number, e.g. L1.');
  const result = await operation(identity, input.operationId, 'boxTypeCreate', input, async session => {
    const exists = await BoxType.findOne({$or: [{name: {$regex: `^${input.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i'}},
      ...(match ? [{serialPrefix: match[1].toUpperCase()}] : [])]}).session(session).lean();
    if (exists) throw boxFail(409, 'BOX_TYPE_EXISTS', 'Box Type or serial prefix already exists.');
    const prefix = match?.[1].toUpperCase() || '';
    const start = match ? Number(match[2]) : null;
    const [type] = await BoxType.create([{name: input.name, serialPrefix: prefix, serialStart: start,
      serialWidth: match?.[2].length || 1, nextSerial: start, rawJson: JSON.stringify(input)}], {session});
    return {id: String(type._id), name: type.name, serialPrefix: prefix, nextSerial: start};
  });
  res.status(result.replay ? 200 : 201).json(result.data);
});

part05Routes.patch('/boxes/types/:name/serial', authenticate, adminOnly, async (req, res) => {
  requireMigrated();
  const name = z.string().min(1).max(100).parse(req.params.name);
  const input = z.object({operationId, startingSerial: z.string().trim().min(2).max(30)}).strict().parse(req.body);
  const identity = requireAdminOrders(res, await policyFor(res.locals.user));
  const match = /^([A-Za-z]+)(\d+)$/.exec(input.startingSerial);
  if (!match || !Number.isSafeInteger(Number(match[2])) || Number(match[2]) < 1)
    throw boxFail(400, 'INVALID_SERIAL', 'Starting serial must have letters and a positive number, e.g. L1.');
  const result = await operation(identity, input.operationId, 'boxTypeSerial', {name, ...input}, async session => {
    const type = await BoxType.findOne({name}).session(session).lean();
    if (!type) throw boxFail(404, 'BOX_TYPE_NOT_FOUND', 'Box Type not found.');
    if (type.serialPrefix) throw boxFail(409, 'SERIAL_ALREADY_CONFIGURED', 'Starting serial is already configured for this Box Type.');
    const prefix = match[1].toUpperCase();
    const duplicate = await BoxType.findOne({serialPrefix: prefix}).session(session).lean();
    if (duplicate) throw boxFail(409, 'SERIAL_PREFIX_IN_USE', 'This serial prefix belongs to another Box Type.');
    const start = Number(match[2]);
    const updated = await BoxType.updateOne({_id: type._id, serialPrefix: ''}, {$set: {serialPrefix: prefix,
      serialStart: start, serialWidth: match[2].length, nextSerial: start}}, {session});
    if (updated.modifiedCount !== 1) throw boxFail(409, 'CONCURRENT_UPDATE', 'Box Type serial configuration changed; reload.');
    return {name, serialPrefix: prefix, nextSerial: start};
  });
  res.status(result.replay ? 200 : 201).json(result.data);
});

async function saveOrder(req: Request, res: Response, edit: boolean) {
  requireMigrated();
  const input = orderInput.parse(req.body);
  const policy = await policyFor(res.locals.user);
  const identity = requireAdminOrders(res, policy);
  const orderId = edit ? id.parse(req.params.orderId) : null;
  const result = await operation(identity, input.operationId, edit ? 'boxOrderEdit' : 'boxOrderCreate', {orderId, ...input}, async session => {
    const old = orderId ? await BoxOrder.findById(orderId).session(session).lean() : null;
    if (edit && !old) throw boxFail(404, 'ORDER_NOT_FOUND', 'Box Order was not found.');
    if (old && old.receivedDate) throw boxFail(409, 'ORDER_ALREADY_RECEIVED', 'A received Box Order cannot be edited.');
    if (old?.cancelledAt) throw boxFail(409, 'ORDER_CANCELLED', 'A cancelled Box Order cannot be edited.');
    if (old && input.version !== old.version) throw boxFail(409, 'CONCURRENT_UPDATE', 'Box Order changed; reload before editing.');
    const items = await orderItems(input, session, old as LeanDoc | undefined);
    const now = new Date();
    if (!old) {
      const legacyId = `BPO_${crypto.randomUUID()}`;
      const [order] = await BoxOrder.create([{legacyId, date: input.date, vendor: input.vendor, items, originalOrderDate: input.date,
        editHistory: [], version: 0, rawJson: JSON.stringify({...input, id: legacyId})}], {session});
      await BoxInventoryConfig.updateOne({_id: 'primary'}, {$addToSet: {vendors: input.vendor}}, {upsert: true, session});
      return {id: String(order._id), legacyId, status: 'Pending', items, date: input.date, vendor: input.vendor, version: 0};
    }
    const prior = {date: old.date, vendor: old.vendor, items: old.items, editedAt: now.toISOString(), actorId: identity.userId};
    const update = await BoxOrder.updateOne({_id: old._id, version: old.version, receivedDate: null}, {$set: {
      date: input.date, vendor: input.vendor, items, rawJson: JSON.stringify({...input, id: old.legacyId})},
      $push: {editHistory: prior}, $inc: {version: 1}}, {session});
    if (update.modifiedCount !== 1) throw boxFail(409, 'CONCURRENT_UPDATE', 'Box Order changed during editing.');
    await BoxInventoryConfig.updateOne({_id: 'primary'}, {$addToSet: {vendors: input.vendor}}, {upsert: true, session});
    return {id: String(old._id), legacyId: old.legacyId, status: 'Pending', items, date: input.date, vendor: input.vendor, version: old.version + 1};
  });
  res.status(result.replay || edit ? 200 : 201).json(result.data);
}
part05Routes.post('/boxes/orders', authenticate, async (req, res) => saveOrder(req, res, false));
part05Routes.patch('/boxes/orders/:orderId', authenticate, async (req, res) => saveOrder(req, res, true));

part05Routes.delete('/boxes/orders/:orderId', authenticate, async (req, res) => {
  requireMigrated();
  const input = z.object({operationId, version: z.number().int().min(0)}).strict().parse(req.body);
  const orderId = id.parse(req.params.orderId);
  const identity = requireAdminOrders(res, await policyFor(res.locals.user));
  const result = await operation(identity, input.operationId, 'boxOrderCancel', {orderId, ...input}, async session => {
    const order = await BoxOrder.findById(orderId).session(session).lean();
    if (!order) throw boxFail(404, 'ORDER_NOT_FOUND', 'Box Order not found.');
    if (order.receivedDate || order.cancelledAt) throw boxFail(409, 'ORDER_CLOSED', 'Only a pending Box Order can be cancelled.');
    if (order.version !== input.version) throw boxFail(409, 'CONCURRENT_UPDATE', 'Box Order changed; reload before cancelling.');
    const now = new Date();
    const updated = await BoxOrder.updateOne({_id: order._id, version: order.version, receivedDate: null, cancelledAt: null},
      {$set: {cancelledAt: now, cancelledBy: toActorId(identity.user)},
        $push: {editHistory: {kind: 'Cancelled', date: order.date, vendor: order.vendor, items: order.items,
          editedAt: now.toISOString(), actorId: identity.userId}}, $inc: {version: 1}}, {session});
    if (updated.modifiedCount !== 1) throw boxFail(409, 'CONCURRENT_UPDATE', 'Box Order changed during cancellation.');
    return {orderId: String(order._id), status: 'Cancelled', cancelledAt: now.toISOString()};
  });
  res.status(result.replay ? 200 : 201).json(result.data);
});

part05Routes.post('/boxes/orders/:orderId/receive', authenticate, async (req, res) => {
  requireMigrated();
  const input = z.object({operationId, date: isoDate}).strict().parse(req.body);
  const orderId = id.parse(req.params.orderId);
  const identity = requireAdminOrders(res, await policyFor(res.locals.user));
  const result = await operation(identity, input.operationId, 'boxOrderReceive', {orderId, ...input}, async session => {
    const order = await BoxOrder.findById(orderId).session(session).lean();
    if (!order) throw boxFail(404, 'ORDER_NOT_FOUND', 'Box Order not found.');
    if (order.receivedDate || order.cancelledAt) throw boxFail(409, 'ORDER_CLOSED', 'Only a pending Box Order can be received.');
    const now = new Date();
    const updated = await BoxOrder.updateOne({_id: order._id, version: order.version, receivedDate: null},
      {$set: {receivedDate: input.date, receivedAt: now}, $inc: {version: 1}}, {session});
    if (updated.modifiedCount !== 1) throw boxFail(409, 'CONCURRENT_UPDATE', 'Box Order was received by another operation.');
    const units = order.items.flatMap(item => Array.from({length: item.count}, (_, index) => {
      const legacyId = `BXU_${crypto.randomUUID()}`;
      const serial = item.serialPrefix && item.serialStart != null ? `${item.serialPrefix}${String(item.serialStart + index).padStart(item.serialWidth || 1, '0')}` : '';
      return {legacyId, type: item.type, ...(serial ? {serial} : {}), serialWidth: item.serialWidth || 1, boxNo: '',
        condition: 'Fresh', location: 'stock', profileLegacyId: '', customerLegacyId: '', receivedDate: input.date,
        orderLegacyId: order.legacyId, legacySynthetic: false, version: 0, rawJson: JSON.stringify({uid: legacyId, type: item.type,
          serial, condition: 'Fresh', location: 'stock', receivedDate: input.date, orderId: order.legacyId})};
    }));
    if (units.length) await BoxUnit.insertMany(units, {session});
    for (const item of order.items) {
      const legacyId = `BXM_${crypto.randomUUID()}`;
      await BoxMove.create([{legacyId, date: input.date, action: 'Purchase', profileLegacyId: null,
        changes: [{type: item.type, condition: 'Fresh', count: item.count}], hasUnitChanges: false, unitChanges: [],
        actorId: toActorId(identity.user), departmentId: new Types.ObjectId(identity.departmentId), occurredAt: now,
        rawJson: JSON.stringify({action: 'Purchase', date: input.date, vendor: order.vendor, orderId: order.legacyId, item})}], {session});
    }
    return {orderId: String(order._id), legacyId: order.legacyId, receivedDate: input.date, receivedAt: now.toISOString(), unitsCreated: units.length};
  });
  res.status(result.replay ? 200 : 201).json(result.data);
});

// Explicitly reject edits to append-only Box movements and collections.
part05Routes.all(['/boxes/moves/:id', '/boxes/collections/:id'], authenticate, (req, res) => {
  if (['GET', 'HEAD'].includes(req.method)) {res.status(404).json({code: 'NOT_FOUND'}); return;}
  res.status(405).json({code: 'IMMUTABLE_BOX_HISTORY', message: 'Box movements and Collections are append-only.'});
});
