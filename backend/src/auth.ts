import crypto from 'node:crypto';
import {promisify} from 'node:util';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import type { Request, Response, NextFunction } from 'express';
import { Session, User } from './models.js';

export const cookieName = 'cm_session';
export const sessionAge = 8 * 60 * 60 * 1000;
export const isLegacyDb = () => mongoose.connection.name === 'test';
export const isLegacyReadOnly = () => {
  const forced = process.env.LEGACY_READ_ONLY;
  if (forced === 'true') return true;
  if (forced === 'false') return false;
  return isLegacyDb();
};
const legacySessions = new Map<string, {userId: string; expiresAt: number; kind: 'email' | 'username'}>();
type LegacyAccount = {_id: string; username: string; role: string; active: boolean};
const scrypt = promisify(crypto.scrypt);
export function tokenHash(token: string) { return crypto.createHash('sha256').update(token).digest('hex'); }
export function newToken() { return crypto.randomBytes(32).toString('hex'); }

export function actorObjectId(user: any) {
  const raw = user?._id ?? user?.id;
  const str = String(raw ?? '');
  if (/^[a-f0-9]{24}$/i.test(str)) return new mongoose.Types.ObjectId(str);
  return new mongoose.Types.ObjectId(crypto.createHash('sha1').update('actor:' + str).digest('hex').slice(0, 24));
}
export const actorId = actorObjectId;
export function createLegacySession(token: string, userId: string, kind: 'email' | 'username' = 'email') {
  for (const [key, session] of legacySessions) if (session.expiresAt <= Date.now()) legacySessions.delete(key);
  const key = tokenHash(token);
  legacySessions.set(key, {userId, expiresAt: Date.now() + sessionAge, kind});
}
export function revokeLegacySession(token: string) { legacySessions.delete(tokenHash(token)); }
export async function authenticate(req: Request, res: Response, next: NextFunction) {
  try {
    const token = req.cookies?.[cookieName];
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) { res.status(401).json({code: 'UNAUTHORIZED'}); return; }
    const legacyDb = isLegacyDb();
    const session = legacyDb
      ? legacySessions.get(tokenHash(token))
      : await Session.findOne({tokenHash: tokenHash(token), expiresAt: {$gt: new Date()}});
    if (!session || (legacyDb && (session.expiresAt instanceof Date ? session.expiresAt.getTime() : session.expiresAt) <= Date.now())) { res.status(401).json({code: 'UNAUTHORIZED'}); return; }
    const user = legacyDb && legacySessions.get(tokenHash(token))?.kind === 'username'
      ? await mongoose.connection.db!.collection<LegacyAccount>('cm_v252_users').findOne({_id: String(session.userId), active: true}, {projection: {username: 1, role: 1, active: 1}})
      : await User.findById(session.userId);
    if (!user || user.active !== true) { res.status(401).json({code: 'UNAUTHORIZED'}); return; }
    res.locals.user = user;
    next();
  } catch (error) { next(error); }
}
export function adminOnly(_req: Request, res: Response, next: NextFunction) {
  if (String(res.locals.user?.role).toLowerCase() !== 'admin') { res.status(403).json({code: 'FORBIDDEN'}); return; }
  next();
}
export async function checkPassword(username: string, password: string) {
  const login = username.trim();
  const email = login.toLowerCase();
  const emailFilter = isLegacyDb()
    ? {email: {$regex: `^${email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i'}, active: true}
    : {email, active: true};
  const user = await User.findOne(login.includes('@') ? emailFilter : {username: login, active: true}).select('+passwordHash');
  // Constant work even when user does not exist; no account enumeration.
  const hash = user?.passwordHash ?? '$2b$12$Q/yM7LYHJh.vcBqIoRRK1OFY0anNBWe0OMysPj/mmy9pcLOyPaHGe';
  return (await bcrypt.compare(password, hash)) ? user : null;
}

export async function verifyLegacyScrypt(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  const valid = parts.length === 3 && parts[0] === 'scrypt' && /^[A-Za-z0-9_-]{22}$/.test(parts[1]) && /^[A-Za-z0-9_-]{86}$/.test(parts[2]);
  const salt = valid ? parts[1] : 'AAAAAAAAAAAAAAAAAAAAAA';
  const expected = valid ? Buffer.from(parts[2], 'base64url') : Buffer.alloc(64);
  if (expected.length !== 64) return false;
  // Legacy servers have used either the encoded salt text or its decoded
  // bytes. Both are real scrypt checks; neither grants access without the
  // correct password. Always calculate both variants before comparing.
  const encodedSaltResult = await scrypt(password, salt, expected.length) as Buffer;
  const decodedSaltResult = await scrypt(password, Buffer.from(salt, 'base64url'), expected.length) as Buffer;
  const encodedMatches = crypto.timingSafeEqual(encodedSaltResult, expected);
  const decodedMatches = crypto.timingSafeEqual(decodedSaltResult, expected);
  return valid && (encodedMatches || decodedMatches);
}

export async function checkLegacyUsernamePassword(username: string, password: string): Promise<LegacyAccount | null> {
  if (!isLegacyDb() || username.includes('@')) return null;
  const user = await mongoose.connection.db!.collection<LegacyAccount & {passwordHash: string}>('cm_v252_users')
    .findOne({username: username.trim(), active: true});
  if (!await verifyLegacyScrypt(password, user?.passwordHash ?? '') || !user || !['admin', 'staff'].includes(String(user.role).toLowerCase())) return null;
  return {_id: String(user._id), username: user.username, role: user.role, active: user.active};
}
