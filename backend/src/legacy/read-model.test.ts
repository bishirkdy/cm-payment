import {describe, expect, it} from 'vitest';
import {legacySummary, readRecords, searchLegacy} from './read-model.js';

const state = {
  profiles: [{id: 'P-1', name: 'Sample', mobile: '123', status: 'Active', subData: {personal: {place: 'Madavoor'}, partner_ledger: {advance: '2.50', entries: []}}}],
  people: [{id: 'A', name: 'Person', mobile: '555', date: '01/01/2026'}],
  books: [{id: 'B', bookNo: '100', type: 'MB', status: 'Issued', leafRanges: [{start: 1, end: 10}], privateExtra: 'not exported'}],
  boxes: [], bills: [{id: 'X', billNo: '9', totalAmount: 41.75}], archivedBills: [],
  payments: [{id: 'PAY', date: '01/01/2026', name: 'Sample', amount: 25, direction: 'receive'}],
  paymentsProfileSheet: [], bookIssues: [], pressOrders: [], handovers: [], officeStocks220: [],
};

describe('read-only legacy projections', () => {
  it('uses source counts and stored amounts without calculating a new total', () => {
    expect(legacySummary(state)).toMatchObject({profiles: 1, people: 1, books: 1, bills: 1, payments: 1});
    expect(readRecords(state, 'bills')[0].totalAmount).toBe('41.75');
    expect(readRecords(state, 'books')[0]).not.toHaveProperty('privateExtra');
  });
  it('filters by allowed source fields and searches existing book/leaf/location records', () => {
    expect(readRecords(state, 'people', 'person')).toHaveLength(1);
    expect(readRecords(state, 'books', 'missing')).toHaveLength(0);
    expect(searchLegacy(state, 'book', '100')).toHaveLength(1);
    expect(searchLegacy(state, 'leaf', '9')).toHaveLength(1);
    expect(searchLegacy(state, 'leaf', '11')).toHaveLength(0);
    expect(searchLegacy(state, 'locations', 'madavoor')).toHaveLength(1);
  });
});
