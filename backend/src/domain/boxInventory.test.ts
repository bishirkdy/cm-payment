import {describe, expect, it} from 'vitest';
import {boxStatus, matchesBoxSearch, moveBoxUnit, pendingLost, stockSummary, type BoxUnitState} from './boxInventory.js';
import {buildUnitBoxHistoryRows, type BoxMoveInput} from './boxes.js';

const stock: BoxUnitState = {legacyId: 'U-1', type: 'LARGE', serial: 'L001', condition: 'Fresh', location: 'stock',
  profileLegacyId: '', customerLegacyId: ''};
const customer = {legacyId: 'C-1', ownerProfileLegacyId: 'OWNER'};

describe('Part 05 physical Box custody', () => {
  it('moves stock through Profile, cross-Profile Customer, receiver and reissue without changing Customer owner', () => {
    const issued = moveBoxUnit(stock, 'profileIssue', 'ISSUER', '2026-03-01');
    expect(boxStatus(issued)).toBe('Profile Issued');
    expect(() => moveBoxUnit(stock, 'customerIssue', 'ISSUER', '2026-03-02', customer)).toThrow();
    const customerHeld = moveBoxUnit(issued, 'customerIssue', 'ISSUER', '2026-03-02', customer);
    expect(customerHeld).toMatchObject({location: 'customer', profileLegacyId: 'OWNER', customerLegacyId: 'C-1'});
    expect(() => moveBoxUnit(customerHeld, 'customerIssue', 'ISSUER', '2026-03-03', customer)).toThrow();
    expect(() => moveBoxUnit(customerHeld, 'customerReturn', 'RECEIVER', '2026-03-04', {legacyId: 'C-2', ownerProfileLegacyId: 'OWNER'}, 'Used')).toThrow();
    const returned = moveBoxUnit(customerHeld, 'customerReturn', 'RECEIVER', '2026-03-04', customer, 'Used');
    expect(returned).toMatchObject({location: 'profile', profileLegacyId: 'RECEIVER', condition: 'Used', customerLegacyId: ''});
    const reissued = moveBoxUnit(returned, 'customerIssue', 'RECEIVER', '2026-03-05', customer);
    expect(reissued).toMatchObject({location: 'customer', profileLegacyId: 'OWNER', customerLegacyId: 'C-1'});
    expect(() => moveBoxUnit(returned, 'profileReturn', 'ISSUER', '2026-03-05', undefined, 'Fresh')).toThrow();
    const backToStock = moveBoxUnit(returned, 'profileReturn', 'RECEIVER', '2026-03-05', undefined, 'Damaged');
    expect(backToStock).toMatchObject({location: 'stock', profileLegacyId: '', condition: 'Damaged'});
  });

  it('retains pending and closed Lost Returns with mandatory administrative reason', () => {
    const issued = moveBoxUnit(moveBoxUnit(stock, 'profileIssue', 'OWNER', '2026-03-01'), 'customerIssue', 'OWNER', '2026-03-02', customer);
    const pending = moveBoxUnit(issued, 'customerReturn', 'RECEIVER', '2026-03-03', customer, 'Lost');
    expect(pendingLost(pending)).toBe(true);
    expect(boxStatus(pending)).toBe('Lost');
    expect(() => moveBoxUnit(pending, 'profileReturn', 'RECEIVER', '2026-03-04', undefined, 'Fresh')).toThrow();
    expect(() => moveBoxUnit(pending, 'profileReturn', 'RECEIVER', '2026-03-04', undefined, 'Lost')).toThrow();
    const closed = moveBoxUnit(pending, 'profileReturn', 'RECEIVER', '2026-03-04', undefined, 'Lost', 'Reported lost');
    expect(closed).toMatchObject({location: 'lost', lostReturned: true, lostReason: 'Reported lost', lostDate: '2026-03-03', lostReturnDate: '2026-03-04'});
    expect(pendingLost(closed)).toBe(false);
    expect(() => moveBoxUnit(closed, 'profileReturn', 'RECEIVER', '2026-03-05', undefined, 'Lost', 'Again')).toThrow();
  });

  it('filters serial ranges and derives stock from current units', () => {
    const units = [stock, {...stock, legacyId: 'U-2', serial: 'L002'}, {...stock, legacyId: 'U-3', serial: 'L010', condition: 'Used' as const}];
    expect(units.filter(unit => matchesBoxSearch(unit, 'L001 L002')).map(unit => unit.legacyId)).toEqual(['U-1', 'U-2']);
    expect(stockSummary(units)).toEqual({LARGE: {Fresh: 2, Used: 1, Damaged: 0}});
  });

  it('replays serialized history with the actual receiving Profile balance', () => {
    const first = moveBoxUnit(stock, 'profileIssue', 'A', '2026-03-01');
    const held = moveBoxUnit(first, 'customerIssue', 'A', '2026-03-02', customer);
    const returned = moveBoxUnit(held, 'customerReturn', 'B', '2026-03-03', customer, 'Used');
    const change = (before: BoxUnitState, after: BoxUnitState) => ({before: {...before, uid: before.legacyId, pid: before.profileLegacyId, cid: before.customerLegacyId},
      after: {...after, uid: after.legacyId, pid: after.profileLegacyId, cid: after.customerLegacyId}});
    const moves: BoxMoveInput[] = [
      {legacyId: 'M1', profileLegacyId: 'A', date: '2026-03-01', action: 'Issue', unitChanges: [change(stock, first)], hasUnitChanges: true},
      {legacyId: 'M2', profileLegacyId: 'A', date: '2026-03-02', action: 'Issue', customerLegacyId: 'C-1', unitChanges: [change(first, held)], hasUnitChanges: true},
      {legacyId: 'M3', profileLegacyId: 'B', date: '2026-03-03', action: 'Return', customerLegacyId: 'C-1', unitChanges: [change(held, returned)], hasUnitChanges: true},
    ];
    const units = [{...returned, uid: 'U-1', pid: 'B', cid: ''}];
    expect(buildUnitBoxHistoryRows('A', moves, units).map(row => row.balanceCount)).toEqual([0, 1]);
    expect(buildUnitBoxHistoryRows('B', moves, units)[0]).toMatchObject({customerReturned: expect.any(String), balanceCount: 1});
  });
});
