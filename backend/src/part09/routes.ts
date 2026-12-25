import crypto from 'node:crypto';
import {Router, type Response} from 'express';
import mongoose, {Types} from 'mongoose';
import {z} from 'zod';
import {authenticate, isLegacyReadOnly, actorId as toActorId} from '../auth.js';
import {AdminHandover, DigitalHandover, DigitalReceipt, Profile} from '../models.js';
import {todayIso, validIsoDate} from '../domain/dates.js';
import type {Capability} from '../permissions/policy.js';
import {policyFor, type UserIdentity} from '../permissions/service.js';
import {profileRecord, type LeanDoc} from '../part02/views.js';

export const part09Routes = Router();
const opId = z.string().min(8).max(120);
const iso = z.string().refine(validIsoDate, 'Use YYYY-MM-DD.');
const fail = (status: number, code: string, message: string) => Object.assign(Error(message), {status, code});
const migrated = () => { if (isLegacyReadOnly()) throw fail(409, 'LEGACY_READ_ONLY', 'Handover operations are available after verified migration.'); };
const actor = (res: Response) => {
  const user = res.locals.user as UserIdentity & {_id: unknown; profileId?: string | null; email?: string; username?: string};
  const dept = user.activeDepartmentId ? String(user.activeDepartmentId) : '';
  if (!dept || !user.departmentIds?.some(v => String(v) === dept)) throw fail(403, 'DEPARTMENT_REQUIRED', 'Select an assigned active Department.');
  return {user, deptId: dept, userId: String(user._id), profileId: user.profileId ? String(user.profileId) : '', name: String(user.email ?? user.username ?? '')};
};
const profileBy = async (value: string) => {
  const p = await Profile.findOne(/^[a-f\d]{24}$/i.test(value) ? {_id: value} : {legacyId: value}).lean() as LeanDoc | null;
  if (!p) throw fail(404, 'NOT_FOUND', 'Profile was not found.');
  return p;
};
const can = async (res: Response, cap: Capability, op: 'view'|'operate', profile: LeanDoc) => {
  const policy = await policyFor(actor(res).user);
  if (!policy.can(cap, op, profileRecord(profile))) throw fail(403, 'FORBIDDEN', 'This Handover action is not permitted.');
  return policy;
};
const summary = (p: LeanDoc) => ({id: String(p._id), legacyId: p.legacyId, name: p.name, mobile: p.mobile});

async function digitalPending(profileLegacyId: string) {
  const [receipts, history] = await Promise.all([
    DigitalReceipt.find({profileLegacyId}, {cashPaise: 1, bankPaise: 1}).lean(),
    DigitalHandover.find({profileLegacyId, status: {$in: ['Completed', 'Done']}}, {cashPaise: 1, bankPaise: 1}).lean(),
  ]);
  const cashPaise = receipts.reduce((s, r) => s + Number(r.cashPaise ?? 0), 0) - history.reduce((s, r) => s + Number(r.cashPaise ?? 0), 0);
  const bankPaise = receipts.reduce((s, r) => s + Number(r.bankPaise ?? 0), 0) - history.reduce((s, r) => s + Number(r.bankPaise ?? 0), 0);
  return {cashPaise, bankPaise, totalPaise: cashPaise + bankPaise};
}

part09Routes.get('/handovers/profiles', authenticate, async (req, res) => {
  migrated();
  const identity = actor(res); const policy = await policyFor(identity.user);
  const kind = z.enum(['digital', 'admin']).parse(req.query.kind);
  const cap = kind === 'digital' ? 'accounts.handovers.digital' : 'accounts.handovers.admin';
  if (!policy.can(cap as Capability, 'view')) throw fail(403, 'FORBIDDEN', 'Handover access is not permitted.');
  const search = String(req.query.search ?? '').trim().toLowerCase();
  const rows = await Profile.find({}, {legacyId: 1, name: 1, mobile: 1, departmentId: 1, status: 1}).limit(500).lean() as LeanDoc[];
  res.json({profiles: rows.filter(p => policy.can(cap as Capability, 'view', profileRecord(p)))
    .filter(p => !search || [p.name, p.mobile, p.legacyId].some(v => String(v ?? '').toLowerCase().includes(search)))
    .slice(0, 100).map(summary)});
});

part09Routes.get('/handovers/digital', authenticate, async (req, res) => {
  migrated();
  const profile = await profileBy(z.string().min(1).parse(req.query.profileId));
  await can(res, 'accounts.handovers.digital', 'view', profile);
  const pending = await digitalPending(String(profile.legacyId));
  const history = await DigitalHandover.find({profileLegacyId: profile.legacyId}).sort({occurredAt: -1, _id: -1}).limit(200).lean();
  res.json({profile: summary(profile), pending: {...pending, status: pending.totalPaise === 0 ? 'Balanced' : 'Pending'}, history: history.map(row => ({
    id: String(row._id), operationId: row.operationId ?? null, date: row.date, status: row.status ?? 'Completed', cashPaise: row.cashPaise, bankPaise: row.bankPaise,
    totalPaise: row.totalPaise ?? (Number(row.cashPaise) + Number(row.bankPaise)), cashierName: row.cashierName ?? '', cashierProfileLegacyId: row.cashierProfileLegacyId ?? '',
    departmentId: row.departmentId ? String(row.departmentId) : null, reference: row.reference ?? '', occurredAt: row.occurredAt ?? null,
  }))});
});

part09Routes.post('/handovers/digital/done', authenticate, async (req, res) => {
  migrated();
  const input = z.object({operationId: opId, profileId: z.string().min(1), date: iso.default(todayIso())}).strict().parse(req.body);
  const identity = actor(res);
  const profile = await profileBy(input.profileId);
  const policy = await policyFor(identity.user);
  const record = profileRecord(profile);
  if (!policy.can('transactions.digitalPayment.handover', 'handover.done' as any, record) && !policy.can('accounts.handovers.digital.done', 'handover.done' as any, record))
    throw fail(403, 'FORBIDDEN', 'Only an authorized active Cashier can complete Handover.');
  const session = await mongoose.startSession();
  try {
    let result: any;
    await session.withTransaction(async () => {
      const existing = await DigitalHandover.findOne({operationId: input.operationId}).session(session).lean();
      if (existing) {
        if (String(existing.profileLegacyId) !== String(profile.legacyId)) throw fail(409, 'IDEMPOTENCY_CONFLICT', 'Operation ID was already used for a different Handover.');
        result = {created: false, handover: existing}; return;
      }
      const pending = await digitalPending(String(profile.legacyId));
      if (pending.cashPaise < 0 || pending.bankPaise < 0) throw fail(409, 'INVALID_HANDOVER_STATE', 'Handover balances are invalid.');
      if (pending.totalPaise === 0) throw fail(409, 'ALREADY_COMPLETED', 'No pending Digital Payment Handover balance remains for this Profile.');
      const [row] = await DigitalHandover.create([{
        legacyId: `DH-${crypto.randomUUID()}`, operationId: input.operationId, profileLegacyId: profile.legacyId, profileId: profile._id,
        date: input.date, cashPaise: pending.cashPaise, bankPaise: pending.bankPaise, totalPaise: pending.totalPaise,
        status: 'Completed', cashierName: identity.name, cashierUserId: toActorId(identity.user),
        cashierProfileLegacyId: identity.profileId || '', departmentId: new Types.ObjectId(identity.deptId),
        reference: `DIGITAL:${profile.legacyId}:${input.date}`, occurredAt: new Date(),
        rawJson: JSON.stringify({source: 'part09.digital.done', operationId: input.operationId, profileLegacyId: profile.legacyId, cashPaise: pending.cashPaise, bankPaise: pending.bankPaise, totalPaise: pending.totalPaise, cashierUserId: identity.userId, cashierProfileLegacyId: identity.profileId, departmentId: identity.deptId, date: input.date}),
      }], {session});
      result = {created: true, handover: row.toObject()};
    });
    const h = result.handover;
    res.status(result.created ? 201 : 200).json({created: result.created, handover: {id: String(h._id), operationId: h.operationId ?? input.operationId, date: h.date, status: h.status ?? 'Completed', cashPaise: h.cashPaise, bankPaise: h.bankPaise, totalPaise: h.totalPaise ?? (Number(h.cashPaise)+Number(h.bankPaise)), cashierName: h.cashierName ?? '', reference: h.reference ?? ''}});
  } finally { await session.endSession(); }
});

part09Routes.get('/handovers/admin', authenticate, async (req, res) => {
  migrated();
  const profile = await profileBy(z.string().min(1).parse(req.query.profileId));
  await can(res, 'accounts.handovers.admin', 'view', profile);
  const history = await AdminHandover.find({profileLegacyId: profile.legacyId}).sort({occurredAt: -1, _id: -1}).limit(200).lean();
  res.json({profile: summary(profile), pending: {cashPaise: 0, bankPaise: 0, totalPaise: 0, status: 'Balanced'}, history: history.map(row => ({
    id: String(row._id), operationId: row.operationId ?? null, date: row.date, status: row.status ?? 'Completed', cashPaise: row.cashPaise, bankPaise: row.bankPaise,
    totalPaise: row.totalPaise ?? (Number(row.cashPaise) + Number(row.bankPaise)), cashierName: row.cashierName ?? '', cashierProfileLegacyId: row.cashierProfileLegacyId ?? '',
    departmentId: row.departmentId ? String(row.departmentId) : null, reference: row.reference ?? '', occurredAt: row.occurredAt ?? null,
  }))});
});

part09Routes.post('/handovers/admin/done', authenticate, async (req, res) => {
  migrated();
  const input = z.object({operationId: opId, profileId: z.string().min(1), date: iso.default(todayIso()), cashPaise: z.number().int().nonnegative().default(0), bankPaise: z.number().int().nonnegative().default(0), reference: z.string().max(200).default('')}).strict().parse(req.body);
  const identity = actor(res);
  const profile = await profileBy(input.profileId);
  const policy = await policyFor(identity.user);
  const record = profileRecord(profile);
  if (!policy.can('accounts.handovers.admin.done', 'handover.done' as any, record)) throw fail(403, 'FORBIDDEN', 'Only an authorized active Cashier can complete Handover.');
  const totalPaise = input.cashPaise + input.bankPaise;
  if (totalPaise <= 0) throw fail(409, 'ALREADY_COMPLETED', 'No pending Admin Handover balance remains for this Profile.');
  const session = await mongoose.startSession();
  try {
    let result: any;
    await session.withTransaction(async () => {
      const existing = await AdminHandover.findOne({operationId: input.operationId}).session(session).lean();
      if (existing) {
        if (String(existing.profileLegacyId) !== String(profile.legacyId) || Number(existing.cashPaise) !== input.cashPaise || Number(existing.bankPaise) !== input.bankPaise)
          throw fail(409, 'IDEMPOTENCY_CONFLICT', 'Operation ID was already used for a different Handover.');
        result = {created: false, handover: existing}; return;
      }
      const [row] = await AdminHandover.create([{
        legacyId: `AH-${crypto.randomUUID()}`, operationId: input.operationId, profileLegacyId: profile.legacyId, profileId: profile._id,
        date: input.date, cashPaise: input.cashPaise, bankPaise: input.bankPaise, totalPaise,
        status: 'Completed', cashierName: identity.name, cashierUserId: toActorId(identity.user),
        cashierProfileLegacyId: identity.profileId || '', departmentId: new Types.ObjectId(identity.deptId),
        reference: input.reference || `ADMIN:${profile.legacyId}:${input.date}`, occurredAt: new Date(),
        rawJson: JSON.stringify({source: 'part09.admin.done', operationId: input.operationId, profileLegacyId: profile.legacyId, cashPaise: input.cashPaise, bankPaise: input.bankPaise, totalPaise, cashierUserId: identity.userId, cashierProfileLegacyId: identity.profileId, departmentId: identity.deptId, date: input.date}),
      }], {session});
      result = {created: true, handover: row.toObject()};
    });
    const h = result.handover;
    res.status(result.created ? 201 : 200).json({created: result.created, handover: {id: String(h._id), operationId: h.operationId ?? input.operationId, date: h.date, status: h.status ?? 'Completed', cashPaise: h.cashPaise, bankPaise: h.bankPaise, totalPaise: h.totalPaise ?? totalPaise, cashierName: h.cashierName ?? '', reference: h.reference ?? ''}});
  } finally { await session.endSession(); }
});
