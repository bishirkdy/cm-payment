import {describe, expect, it} from 'vitest';
import {ObjectId} from 'mongodb';
import {normalizePart07State} from './part07.js';

const profile = {_id: new ObjectId(), legacyId: 'OFFICE-1'};
const book = {_id: new ObjectId(), legacyId: 'DB-1', profileLegacyId: 'OFFICE-1', bookNo: '10', type: 'MB', firstLeaf: 101, lastLeaf: 110};

describe('Part 07 snapshot normalization', () => {
  it('retains Customer ownership, Purpose amounts, Book leaf custody and Handover history', () => {
    const books = [{...book}];
    const result = normalizePart07State({digitalReceipts: {
      purposes: [{id: 'P-1', name: 'Building'}],
      receipts: [{id: 'R-1', pid: 'OFFICE-1', bookId: 'DB-1', book: '10', leaf: 101,
        name: 'Donor', mobile: '98765', date: '2026-01-01', cash: '12.50', bank: '2',
        purposes: [{id: 'P-1', amount: '14.50'}]}],
      moves: [{id: 'MOVE-1', kind: 'Issue', pid: 'OFFICE-1', date: '2026-01-01', ids: ['DB-1']}],
      handover: [{id: 'H-1', pid: 'OFFICE-1', date: '2026-01-02', cash: '10', bank: '2'}],
    }}, [profile], books);
    expect(result.unresolved).toEqual([]);
    expect(result.digitalReceipts[0]).toMatchObject({cashPaise: 1250, bankPaise: 200, totalPaise: 1450,
      ownerProfileLegacyId: 'OFFICE-1', leaf: 101});
    expect(result.digitalCustomers[0]).toMatchObject({name: 'Donor', ownerProfileLegacyId: 'OFFICE-1'});
    expect(result.digitalHandovers[0]).toMatchObject({cashPaise: 1000, bankPaise: 200});
    expect((books[0] as typeof book & {usedLeaves?: number}).usedLeaves).toBe(1);
  });
  it('does not invent a second receipt when a legacy leaf is duplicated', () => {
    const books = [{...book}];
    const receipt = {id: 'R-1', pid: 'OFFICE-1', bookId: 'DB-1', leaf: 101, name: 'Donor', mobile: '98765', date: '2026-01-01', cash: '1'};
    const result = normalizePart07State({digitalReceipts: {receipts: [receipt, {...receipt, id: 'R-2'}]}}, [profile], books);
    expect(result.digitalReceipts).toHaveLength(1);
    expect(result.unresolved).toMatchObject([{kind: 'receipt', ordinal: 1}]);
    expect((books[0] as typeof book & {usedLeaves?: number}).usedLeaves).toBe(1);
  });
});
