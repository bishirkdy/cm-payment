import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import {promisify} from 'node:util';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import mongoose from 'mongoose';
import type {Request, Response} from 'express';

const mocks = vi.hoisted(() => ({findOne: vi.fn(), findById: vi.fn()}));
vi.mock('./models.js', () => ({User: {findOne: mocks.findOne, findById: mocks.findById}, Session: {}}));
import {authenticate, checkPassword, createLegacySession, revokeLegacySession, verifyLegacyScrypt} from './auth.js';

beforeEach(() => {mocks.findOne.mockReset(); mocks.findById.mockReset();});

describe('email account login', () => {
  it('accepts an active migrated email with its unchanged legacy bcrypt $2a$ hash', async () => {
    const hash = (await bcrypt.hash('correct-password', 4)).replace(/^\$2b\$/, '$2a$');
    const user = {email: 'admin@example.org', role: 'admin', active: true, passwordHash: hash};
    mocks.findOne.mockReturnValue({select: async () => user});
    expect(await checkPassword(' ADMIN@EXAMPLE.ORG ', 'correct-password')).toBe(user);
    expect(mocks.findOne).toHaveBeenCalledWith({email: 'admin@example.org', active: true});
    expect(await checkPassword('admin@example.org', 'wrong-password')).toBeNull();
  });
  it('keeps disabled users out of the login query', async () => {
    mocks.findOne.mockReturnValue({select: async () => null});
    expect(await checkPassword('admin@example.org', 'correct-password')).toBeNull();
    expect(mocks.findOne).toHaveBeenCalledWith({email: 'admin@example.org', active: true});
  });
  it('authenticates a legacy email without writing any session to MongoDB', async () => {
    const before = mongoose.connection.name;
    mongoose.connection.name = 'test';
    const token = 'a'.repeat(64);
    try {
      const hash = (await bcrypt.hash('correct-password', 4)).replace(/^\$2b\$/, '$2a$');
      const user = {_id: 'legacy-user-id', email: 'admin@example.org', role: 'Admin', active: true, passwordHash: hash};
      mocks.findOne.mockReturnValue({select: async () => user});
      mocks.findById.mockResolvedValue(user);
      expect(await checkPassword('ADMIN@EXAMPLE.ORG', 'correct-password')).toBe(user);
      expect(mocks.findOne).toHaveBeenCalledWith({email: {$regex: '^admin@example\\.org$', $options: 'i'}, active: true});
      createLegacySession(token, user._id);
      const response = {locals: {}, status: vi.fn().mockReturnThis(), json: vi.fn()} as unknown as Response;
      const next = vi.fn();
      await authenticate({cookies: {cm_session: token}} as Request, response, next);
      expect(next).toHaveBeenCalledOnce();
      expect(response.locals.user).toBe(user);
      revokeLegacySession(token);
      await authenticate({cookies: {cm_session: token}} as Request, response, next);
      expect(response.status).toHaveBeenCalledWith(401);
    } finally {revokeLegacySession(token); mongoose.connection.name = before;}
  });
  it('verifies legacy scrypt username hashes with either historical salt representation', async () => {
    const salt = crypto.randomBytes(16).toString('base64url');
    for (const value of [salt, Buffer.from(salt, 'base64url')]) {
      const digest = await promisify(crypto.scrypt)('fixture-password', value, 64) as Buffer;
      const encoded = `scrypt$${salt}$${digest.toString('base64url')}`;
      expect(await verifyLegacyScrypt('fixture-password', encoded)).toBe(true);
      expect(await verifyLegacyScrypt('wrong-password', encoded)).toBe(false);
    }
  });
});
