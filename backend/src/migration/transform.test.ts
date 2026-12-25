import {describe, expect, it} from 'vitest';
import {ObjectId} from 'mongodb';
import {minorUnits, normalizeProfile, normalizeUsers, parseLegacySnapshot} from './transform.js';

describe('lossless migration preparation', () => {
  it('retains original state and nested profile data while converting an exact amount', () => {
    const state = {profiles: [{id: 'P-1', name: 'Test', mobile: '123', status: 'Active', subData: {partner_ledger: {advance: '1,234.50', entries: []}, referral: {code: 'X'}}}], people: []};
    const parsed = parseLegacySnapshot(JSON.stringify(state));
    const profile = normalizeProfile(state.profiles[0]);
    expect(parsed.arrayCounts).toEqual({profiles: 1, people: 0});
    expect(JSON.parse(profile.legacyDataJson)).toEqual(state.profiles[0]);
    expect(profile.advancePaise).toBe(123450);
    expect(() => minorUnits('1.999')).toThrow();
  });
  it('preserves a supported bcrypt hash and normalizes an active email account', () => {
    const id = new ObjectId();
    const result = normalizeUsers([{_id: id, email: ' ADMIN@EXAMPLE.ORG ', role: 'Admin', active: true, passwordHash: '$2a$12$Q/yM7LYHJh.vcBqIoRRK1OFY0anNBWe0OMysPj/mmy9pcLOyPaHGe'}]);
    expect(result[0]).toMatchObject({_id: id, email: 'admin@example.org', role: 'admin', active: true});
    expect(result[0].passwordHash).toMatch(/^\$2a\$/);
  });
  it('rejects unknown amounts, invalid hashes and duplicate account identities', () => {
    expect(() => minorUnits('1.234')).toThrow();
    expect(() => normalizeUsers([{_id: new ObjectId(), email: 'x@example.org', role: 'Admin', passwordHash: 'scrypt$...'}])).toThrow();
    const u = {_id: new ObjectId(), email: 'x@example.org', role: 'Admin', passwordHash: '$2a$12$Q/yM7LYHJh.vcBqIoRRK1OFY0anNBWe0OMysPj/mmy9pcLOyPaHGe'};
    expect(() => normalizeUsers([u, {...u, _id: new ObjectId(), email: 'X@example.org'}])).toThrow();
  });
});
