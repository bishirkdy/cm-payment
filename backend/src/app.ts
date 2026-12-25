import express, {type ErrorRequestHandler} from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import {rateLimit} from 'express-rate-limit';
import mongoose from 'mongoose';
import {z, ZodError} from 'zod';
import {readConfig} from './config.js';
import {Session, User, Profile, Payment, CashPosition, PartnerLedgerEntry, Department} from './models.js';
import {authenticate, checkLegacyUsernamePassword, checkPassword, cookieName, createLegacySession, isLegacyDb, isLegacyReadOnly, newToken, revokeLegacySession, sessionAge, tokenHash, actorId } from './auth.js';
import {paymentAmounts, receiveSchema, validLegacyDate} from './domain/receive-payment.js';
import {MoneyError} from './domain/money.js';
import {normalizeProfiles, parseLegacySnapshot, STATE_KEY} from './migration/transform.js';
import {currentLegacyState, legacySummary, readRecords, recordKinds, searchLegacy} from './legacy/read-model.js';
import {permissionRoutes} from './permissions/routes.js';
import {part02Routes} from './part02/routes.js';
import {part03Routes} from './part03/routes.js';
import {part04Routes} from './part04/routes.js';
import {part05Routes} from './part05/routes.js';
import {part06Routes} from './part06/routes.js';
import {part07Routes} from './part07/routes.js';
import {part09Routes} from './part09/routes.js';
import {FinanceError} from './domain/finance.js';
import {BookIssueError} from './domain/bookIssues.js';
import {policyFor} from './permissions/service.js';
import {paymentRulesImplemented} from './permissions/business-rules.js';

const app = express();
app.disable('x-powered-by');
app.use(helmet());
app.use(express.json({limit: '1mb'}));
app.use(cookieParser());
const config = () => readConfig();
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && origin !== config().WEB_ORIGIN) { res.status(403).json({code: 'ORIGIN_DENIED'}); return; }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && origin !== config().WEB_ORIGIN) {
    res.status(403).json({code: 'ORIGIN_REQUIRED'}); return;
  }
  next();
});
app.use(cors({origin: (_origin, callback) => callback(null, config().WEB_ORIGIN), credentials: true}));
app.get('/health', (_req, res) => res.json({status: 'ok'}));
app.get('/ready', (_req, res) => res.status(mongoose.connection.readyState === 1 ? 200 : 503).json({database: mongoose.connection.readyState === 1 ? 'ready' : 'unavailable'}));
// Reads and ephemeral authentication are allowed on the original database.
// Every persistent API write stays locked until the verified migration.
app.use('/api/v1', (req, res, next) => {
  if (isLegacyReadOnly() && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !['/auth/login', '/auth/logout'].includes(req.path)) {
    res.status(409).json({code: 'LEGACY_READ_ONLY', message: 'The original database is read-only. Complete the verified migration before saving changes.'});
    return;
  }
  next();
});

const loginLimiter = rateLimit({windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: 'draft-8', legacyHeaders: false});
app.post('/api/v1/auth/login', loginLimiter, async (req, res) => {
  const {username, password} = z.object({username: z.string().min(1).max(100), password: z.string().min(1).max(1000)}).parse(req.body);
  const legacyUser = isLegacyDb() && !username.includes('@') ? await checkLegacyUsernamePassword(username, password) : null;
  const standardUser = legacyUser ? null : await checkPassword(username, password);
  const user = legacyUser ?? standardUser;
  if (!user) { res.status(401).json({code: 'INVALID_CREDENTIALS'}); return; }
  if (standardUser && !isLegacyReadOnly() && String(standardUser.role).toLowerCase() !== 'admin') {
    const ids = (standardUser.departmentIds ?? []).map(String);
    const available = await Department.find({_id: {$in: ids}}, {_id: 1}).lean();
    const activeDepartmentId = available.length === 1 ? available[0]._id : null;
    await User.updateOne({_id: standardUser._id}, {$set: {activeDepartmentId}});
    standardUser.activeDepartmentId = activeDepartmentId;
  }
  const token = newToken();
  if (isLegacyDb()) createLegacySession(token, String(user._id), legacyUser ? 'username' : 'email');
  else await Session.create({tokenHash: tokenHash(token), userId: user._id, expiresAt: new Date(Date.now() + sessionAge)});
  res.cookie(cookieName, token, {httpOnly: true, secure: config().NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: sessionAge});
  res.json({id: String(user._id), username: 'email' in user ? user.email ?? user.username : user.username, role: String(user.role).toLowerCase(), mode: isLegacyReadOnly() ? 'legacy-readonly' : 'standard',
    profileId: 'profileId' in user && user.profileId ? String(user.profileId) : null,
    departmentIds: 'departmentIds' in user && Array.isArray(user.departmentIds) ? user.departmentIds.map(String) : [],
    activeDepartmentId: 'activeDepartmentId' in user && user.activeDepartmentId ? String(user.activeDepartmentId) : null});
});
app.post('/api/v1/auth/logout', authenticate, async (req, res) => {
  if (isLegacyDb()) revokeLegacySession(req.cookies[cookieName]);
  else await Session.deleteOne({tokenHash: tokenHash(req.cookies[cookieName])});
  res.clearCookie(cookieName, {httpOnly: true, secure: config().NODE_ENV === 'production', sameSite: 'strict', path: '/'});
  res.status(204).end();
});
app.get('/api/v1/auth/me', authenticate, (_req, res) => res.json({id: String(res.locals.user._id ?? res.locals.user.id ?? ''), username: res.locals.user.email ?? res.locals.user.username, role: String(res.locals.user.role).toLowerCase(), mode: isLegacyReadOnly() ? 'legacy-readonly' : 'standard',
  profileId: res.locals.user.profileId ? String(res.locals.user.profileId) : null,
  departmentIds: res.locals.user.departmentIds?.map(String) ?? [], activeDepartmentId: res.locals.user.activeDepartmentId ? String(res.locals.user.activeDepartmentId) : null}));

async function legacyProfiles() {
  const snapshot = await mongoose.connection.db!.collection('cm_v252_vanilla_snapshots').findOne({}, {sort: {version: -1, updatedAt: -1}});
  const raw = snapshot?.values?.[STATE_KEY];
  return normalizeProfiles(parseLegacySnapshot(raw).state);
}

app.get('/api/v1/profiles', authenticate, async (req, res) => {
  const search = z.string().max(100).default('').parse(req.query.search).trim();
  if (isLegacyReadOnly()) {
    const needle = search.toLocaleLowerCase();
    const profiles = (await legacyProfiles()).filter(p => p.name.toLocaleLowerCase().includes(needle)).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 100);
    res.json(profiles.map(p => ({id: p.legacyId, name: p.name, mobile: p.mobile, status: p.status, advancePaise: p.advancePaise, version: p.version})));
    return;
  }
  const policy = await policyFor(res.locals.user);
  if (!policy.can('contacts.profile', 'view')) {res.status(403).json({code: 'FORBIDDEN'}); return;}
  if (policy.restrictedProfileOnly) {
    if (!res.locals.user.profileId) {res.json([]); return;}
    const own = await Profile.findOne({legacyId: res.locals.user.profileId}).lean();
    if (!own) {res.json([]); return;}
    const record = {profileId: own.legacyId ?? String(own._id), departmentId: own.departmentId ? String(own.departmentId) : undefined};
    res.json(policy.can('contacts.profile', 'view', record) ? [{id: String(own._id), name: own.name, mobile: own.mobile, status: own.status, advancePaise: own.advancePaise, version: own.version}] : []);
    return;
  }
  const profiles = await Profile.find(search ? {name: {$regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i'}} : {}).sort({name: 1, _id: 1}).lean();
  res.json(profiles.filter(p => policy.can('contacts.profile', 'view', {profileId: p.legacyId ?? String(p._id), departmentId: p.departmentId ? String(p.departmentId) : undefined}))
    .slice(0, 100).map(p => ({id: String(p._id), name: p.name, mobile: p.mobile, status: p.status, advancePaise: p.advancePaise, version: p.version})));
});
app.get('/api/v1/profiles/count', authenticate, async (_req, res) => {
  if (isLegacyReadOnly()) {res.json({count: (await legacyProfiles()).length}); return;}
  const policy = await policyFor(res.locals.user);
  if (!policy.can('contacts.profile', 'view')) {res.status(403).json({code: 'FORBIDDEN'}); return;}
  const profiles = await Profile.find({}, {_id: 1, legacyId: 1, departmentId: 1}).lean();
  res.json({count: profiles.filter(p => policy.can('contacts.profile', 'view', {profileId: p.legacyId ?? String(p._id), departmentId: p.departmentId ? String(p.departmentId) : undefined})).length});
});
app.post('/api/v1/profiles', authenticate, async (req, res) => {
  const input = z.object({name: z.string().trim().min(1).max(200), mobile: z.string().trim().min(1).max(30), departmentId: z.string().regex(/^[a-f\d]{24}$/i)}).strict().parse(req.body);
  if (!await Department.exists({_id: input.departmentId})) {res.status(400).json({code: 'UNKNOWN_DEPARTMENT'}); return;}
  const policy = await policyFor(res.locals.user);
  if (!policy.can('contacts.profile.create', 'operate', {departmentId: input.departmentId})) {res.status(403).json({code: 'FORBIDDEN'}); return;}
  const id = new mongoose.Types.ObjectId();
  const profile = await Profile.create({...input, _id: id, legacyId: String(id)});
  res.status(201).json({id: String(profile._id), name: profile.name, mobile: profile.mobile, status: profile.status, advancePaise: profile.advancePaise, version: profile.version});
});

app.get('/api/v1/payments', authenticate, async (req, res) => {
  if (isLegacyReadOnly()) {res.status(409).json({code: 'LEGACY_READ_ONLY', message: 'Payment history is available after verified migration.'}); return;}
  const profileId = z.string().regex(/^[a-f\d]{24}$/i).parse(req.query.profileId);
  const profile = await Profile.findById(profileId);
  if (!profile) {res.status(404).json({code: 'NOT_FOUND'}); return;}
  const policy = await policyFor(res.locals.user);
  if (!policy.can('transactions.payments', 'view', {profileId: profile.legacyId ?? String(profile._id), departmentId: profile.departmentId ? String(profile.departmentId) : undefined})) {res.status(403).json({code: 'FORBIDDEN'}); return;}
  const payments = await Payment.find({profileId}).sort({createdAt: -1, _id: -1}).limit(100).lean();
  res.json(payments.map(p => ({id: String(p._id), date: p.date, name: p.name, amountPaise: p.amountPaise, totalAdvancePaise: p.totalAdvancePaise, note: p.note})));
});
app.get('/api/v1/legacy/summary', authenticate, async (_req, res) => {
  if (!isLegacyReadOnly()) {res.status(403).json({code: 'MIGRATION_PENDING'}); return;}
  res.json(legacySummary(await currentLegacyState()));
});
app.get('/api/v1/legacy/records/:kind', authenticate, async (req, res) => {
  if (!isLegacyReadOnly()) {res.status(403).json({code: 'MIGRATION_PENDING'}); return;}
  const kind = z.enum(recordKinds).parse(req.params.kind);
  const query = z.string().max(100).default('').parse(req.query.q);
  res.json(readRecords(await currentLegacyState(), kind, query));
});
app.get('/api/v1/legacy/search', authenticate, async (req, res) => {
  if (!isLegacyReadOnly()) {res.status(403).json({code: 'MIGRATION_PENDING'}); return;}
  const kind = z.enum(['locations', 'book', 'leaf']).parse(req.query.kind);
  const query = z.string().max(100).parse(req.query.q);
  res.json(searchLegacy(await currentLegacyState(), kind, query));
});
app.post('/api/v1/payments/receive', authenticate, async (req, res) => {
  const input = receiveSchema.strict().parse(req.body);
  const profile = await Profile.findById(input.profileId);
  if (!profile) {res.status(404).json({code: 'NOT_FOUND'}); return;}
  const policy = await policyFor(res.locals.user);
  if (!policy.can('transactions.payments.receive', 'operate', {profileId: profile.legacyId ?? String(profile._id), departmentId: profile.departmentId ? String(profile.departmentId) : undefined})) {res.status(403).json({code: 'FORBIDDEN'}); return;}
  // Financial write rules in Parts 02–15 have not been supplied. A stored
  // configuration alone cannot authorize unimplemented financial rules.
  if (!paymentRulesImplemented()) {res.status(409).json({code: 'BUSINESS_RULE_UNCONFIGURED', message: 'Payment business rules require the remaining master-plan parts.'}); return;}
  if (!validLegacyDate(input.date)) { res.status(400).json({code: 'INVALID_DATE', message: 'Enter a valid date (DD/MM/YYYY).'}); return; }
  let amounts;
  try { amounts = paymentAmounts(input.cashAmount, input.voucherAmount); }
  catch (error) { res.status(400).json({code: 'INVALID_AMOUNT', message: (error as Error).message}); return; }
  const session = await mongoose.startSession();
  try {
    let result: {id: string; totalAdvancePaise: number} | undefined;
    await session.withTransaction(async () => {
      const existing = await Payment.findOne({operationId: input.operationId}).session(session);
      if (existing) {
        if (String(existing.profileId) !== input.profileId || existing.date !== input.date || existing.cashPaise !== amounts.cashPaise || existing.voucherPaise !== amounts.voucherPaise || existing.note !== input.note || existing.description !== input.description)
          throw Object.assign(Error('Operation ID already used for another payment'), {status: 409, code: 'IDEMPOTENCY_CONFLICT'});
        result = {id: String(existing._id), totalAdvancePaise: existing.totalAdvancePaise}; return;
      }
      const profile = await Profile.findById(input.profileId).session(session);
      if (!profile || profile.status === 'Archive') throw Object.assign(Error('Select an active Profile from the name list.'), {status: 400, code: 'PROFILE_INACTIVE'});
      const previousAdvancePaise = profile.advancePaise;
      const totalAdvancePaise = Math.max(0, previousAdvancePaise) + amounts.amountPaise;
      if (!Number.isSafeInteger(totalAdvancePaise)) throw Object.assign(Error('Amount exceeds supported range'), {status: 400, code: 'AMOUNT_RANGE'});
      const update = await Profile.updateOne({_id: profile._id, version: profile.version}, {$set: {advancePaise: totalAdvancePaise}, $inc: {version: 1}}, {session});
      if (!update.modifiedCount) throw Object.assign(Error('Profile changed during payment'), {status: 409, code: 'CONCURRENT_UPDATE'});
      await CashPosition.updateOne({_id: 'primary'}, {$inc: {cashPaise: amounts.cashPaise, voucherPaise: amounts.voucherPaise}}, {upsert: true, session});
      const [payment] = await Payment.create([{...amounts, operationId: input.operationId, profileId: input.profileId, date: input.date, note: input.note, description: input.description, name: profile.name, mobile: profile.mobile, previousAdvancePaise, totalAdvancePaise, receiptSnapshot: {date: input.date, name: profile.name, receivedPaise: amounts.amountPaise, previousAdvancePaise, totalAdvancePaise}, actorId: actorId(res.locals.user)}], {session});
      await PartnerLedgerEntry.create([{paymentId: payment._id, profileId: profile._id, date: input.date, advancePaise: totalAdvancePaise, balancePaise: 0, note: input.note}], {session});
      result = {id: String(payment._id), totalAdvancePaise};
    });
    res.status(201).json(result);
  } catch (error) {
    if (error instanceof Error && ('code' in error && error.code === 11000)) {
      const existing = await Payment.findOne({operationId: input.operationId});
      if (existing) {
        if (String(existing.profileId) !== input.profileId || existing.date !== input.date || existing.cashPaise !== amounts.cashPaise || existing.voucherPaise !== amounts.voucherPaise || existing.note !== input.note || existing.description !== input.description) { res.status(409).json({code: 'IDEMPOTENCY_CONFLICT'}); return; }
        res.json({id: String(existing._id), totalAdvancePaise: existing.totalAdvancePaise}); return;
      }
    }
    throw error;
  } finally { await session.endSession(); }
});
app.use('/api/v1', part02Routes);
app.use('/api/v1', part03Routes);
app.use('/api/v1', part04Routes);
app.use('/api/v1', part05Routes);
app.use('/api/v1', part06Routes);
app.use('/api/v1', part07Routes);
app.use('/api/v1', part09Routes);
app.use('/api/v1', permissionRoutes);

const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  if (error instanceof ZodError) { res.status(400).json({code: 'INVALID_INPUT', issues: error.issues.map(i => ({path: i.path.join('.'), message: i.message}))}); return; }
  if (error instanceof BookIssueError) {
    const conflict = ['DUPLICATE_BOOK', 'DUPLICATE_LEAVES', 'ALREADY_RETURNED', 'WRONG_ISSUE', 'GROUP_NOT_APPLICABLE'].includes(error.code);
    res.status(conflict ? 409 : 400).json({code: error.code, message: error.message, ...(error.details ? {details: error.details} : {})}); return;
  }
  if (error instanceof FinanceError) {
    res.status(error.status).json({code: error.code, message: error.message, ...(error.details ? {details: error.details} : {})}); return;
  }
  if (error instanceof MoneyError) {res.status(400).json({code: 'INVALID_AMOUNT', message: error.message}); return;}
  if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {res.status(409).json({code: 'DUPLICATE_RECORD'}); return;}
  const err = error as {status?: number; code?: string; message?: string};
  if (typeof err.status === 'number' && err.status >= 400 && err.status < 500) { res.status(err.status).json({code: err.code ?? 'INVALID_REQUEST', message: err.message}); return; }
  console.error('Request failed', {name: (error as Error)?.name});
  res.status(500).json({code: 'INTERNAL_ERROR'});
};
app.use(errorHandler);
export {app};
