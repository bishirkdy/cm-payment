import {describe, expect, it} from 'vitest';
import {normalizePart05State} from './part05.js';

describe('Part 05 migration', () => {
  it('normalizes unit identity, serial configuration, orders, Lost metadata and vendors', () => {
    const result = normalizePart05State({boxManagement: {serialFreshStartVersion: 1, unitVersion: 1, types: ['LARGE'],
      boxSerialTypes: [{type: 'LARGE', prefix: 'L', start: 1, width: 3, next: 3}], vendors: ['Vendor'],
      orders: [{id: 'PO-1', date: '2026-01-01', vendor: 'Vendor', items: [{type: 'LARGE', count: 2, rate: 12.5, serialPrefix: 'L', serialStart: 1, serialEnd: 2, serialWidth: 3}], receivedDate: '2026-01-02'}],
      units: [{uid: 'U-1', type: 'LARGE', serial: 'L001', condition: 'Fresh', location: 'customer', pid: 'P-1', cid: 'C-1'},
        {uid: 'U-2', type: 'LARGE', serial: 'L002', condition: 'Used', location: 'lost', pid: 'P-1', cid: 'C-1', lostReturned: true, lostReason: 'Lost in transit'}]}});
    expect(result.boxUnits).toHaveLength(2);
    expect(result.boxUnits[1]).toMatchObject({lostReason: 'Lost in transit', lostReturned: true});
    expect(result.boxTypes).toMatchObject([{name: 'LARGE', serialPrefix: 'L', serialStart: 1, serialWidth: 3, nextSerial: 3}]);
    expect(result.boxOrders[0]).toMatchObject({legacyId: 'PO-1', items: [{ratePaise: 1250}]});
    expect(result.boxInventoryConfigs[0].vendors).toEqual(['Vendor']);
  });

  it('keeps customer and sheet data in Part 02 while respecting the legacy serial fresh start', () => {
    const result = normalizePart05State({boxManagement: {types: ['OLD'], stock: {OLD: {Fresh: 4}}, hold: {P: {OLD: {Fresh: 3}}},
      orders: [{id: 'PO-OLD', vendor: 'V', items: [{type: 'OLD', count: 4, rate: 1}]}], customers: [{id: 'C-OLD'}]}});
    expect(result.boxUnits).toEqual([]);
    expect(result.boxOrders).toEqual([]);
    expect(result.boxTypes).toEqual([]);
  });

  it('creates unverified No Serial units from legacy aggregates instead of inventing range assignments', () => {
    const result = normalizePart05State({boxManagement: {serialFreshStartVersion: 1, types: ['LARGE'],
      stock: {LARGE: {Fresh: 1, Used: 0, Damaged: 0}}, hold: {P: {LARGE: {Fresh: 1}}},
      customers: [{id: 'C', pid: 'P', stock: {LARGE: {Fresh: 1}}}],
      orders: [{id: 'PO', date: '2026-01-01', vendor: 'V', items: [{type: 'LARGE', count: 3, rate: 5, serialPrefix: 'L', serialStart: 1, serialEnd: 3}], receivedDate: '2026-01-02'}]}});
    expect(result.boxUnits).toHaveLength(3);
    expect(result.boxUnits.map(unit => unit.location)).toEqual(['stock', 'profile', 'customer']);
    expect(result.boxUnits.every(unit => unit.legacySynthetic === true && !unit.serial)).toBe(true);
    expect(result.boxInventoryConfigs[0].unverifiedSerialRanges).toHaveLength(1);
  });

  it('reconstructs serials only when received Order count exactly matches untouched administrative stock', () => {
    const state = {boxManagement: {serialFreshStartVersion: 1, types: ['LARGE'], stock: {LARGE: {Fresh: 2}}, hold: {}, customers: [], moves: [],
      orders: [{id: 'PO', date: '2026-01-01', vendor: 'V', receivedDate: '2026-01-02',
        items: [{type: 'LARGE', count: 2, rate: 1, serialPrefix: 'L', serialStart: 1, serialEnd: 2}]}]}};
    const result = normalizePart05State(state);
    expect(result.boxUnits.map(unit => unit.serial)).toEqual(['L1', 'L2']);
    expect(result.boxInventoryConfigs[0].unverifiedSerialRanges).toEqual([]);
  });

  it('fails duplicate serials rather than silently merging physical Boxes', () => {
    expect(() => normalizePart05State({boxManagement: {serialFreshStartVersion: 1, unitVersion: 1,
      units: [{uid: 'U1', type: 'T', serial: 'T1', condition: 'Fresh', location: 'stock'},
        {uid: 'U2', type: 'T', serial: 'T1', condition: 'Fresh', location: 'stock'}]}})).toThrow('Duplicate Box serial');
  });
});
