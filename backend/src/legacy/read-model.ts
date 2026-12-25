import mongoose from 'mongoose';
import {normalizeProfiles, parseLegacySnapshot, STATE_KEY} from '../migration/transform.js';
import {isLegacyReadOnly} from '../auth.js';

type RecordValue = Record<string, unknown>;
const asRecord = (value: unknown): RecordValue => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {};
const text = (value: unknown) => value == null ? '' : String(value);

export const recordKinds = ['people', 'books', 'boxes', 'bills', 'archivedBills', 'payments', 'paymentsProfileSheet', 'bookIssues', 'pressOrders', 'handovers', 'officeStocks220'] as const;
export type RecordKind = typeof recordKinds[number];

const columns: Record<RecordKind, readonly string[]> = {
  people: ['id', 'name', 'mobile', 'date'],
  books: ['id', 'bookNo', 'type', 'status', 'issuedToName', 'issueDate'],
  boxes: ['id', 'boxNo', 'type', 'status'],
  bills: ['id', 'billNo', 'date', 'billType', 'profileName', 'totalAmount'],
  archivedBills: ['id', 'billNo', 'date', 'profileName', 'archiveDate', 'archiveNote'],
  payments: ['id', 'date', 'name', 'category', 'direction', 'description', 'cashAmount', 'voucherAmount', 'amount'],
  paymentsProfileSheet: ['id', 'date', 'profileId', 'name', 'advance', 'balance', 'note'],
  bookIssues: ['id', 'date', 'profileId', 'name'],
  pressOrders: ['id', 'orderDate', 'received', 'mode', 'pressName', 'bookType', 'bookSerial', 'totalAmount'],
  handovers: ['date', 'by', 'to', 'cash', 'voucher', 'bank', 'balanceCash', 'balanceVoucher'],
  officeStocks220: ['id', 'title', 'qty', 'kind'],
};

export function readRecords(state: RecordValue, kind: RecordKind, query = '') {
  const value = state[kind];
  if (!Array.isArray(value)) throw Error(`Legacy state has no ${kind} records`);
  const needle = query.trim().toLocaleLowerCase();
  return value.map((item, ordinal) => {
    const raw = asRecord(item);
    const row = Object.fromEntries(columns[kind].map(key => [key, text(raw[key])])) as Record<string, string>;
    row.id ||= `${kind}-${ordinal}`;
    if (kind === 'bookIssues') row.booksCount = String(Array.isArray(raw.books) ? raw.books.length : 0);
    return row;
  }).filter(row => !needle || Object.values(row).some(value => value.toLocaleLowerCase().includes(needle))).slice(0, 500);
}

export function legacySummary(state: RecordValue) {
  const counts = Object.fromEntries(recordKinds.map(kind => [kind, Array.isArray(state[kind]) ? (state[kind] as unknown[]).length : 0]));
  return {profiles: normalizeProfiles(state).length, ...counts};
}

export function searchLegacy(state: RecordValue, kind: 'locations' | 'book' | 'leaf', query: string) {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  if (kind === 'locations') {
    const profiles = Array.isArray(state.profiles) ? state.profiles : [];
    return profiles.flatMap(value => {
      const profile = asRecord(value);
      const sub = asRecord(profile.subData);
      const personal = asRecord(sub.personal);
      const work = asRecord(sub.work);
      const places = [personal.place, personal.district, work.workArea, work.workDistrict].map(text).filter(Boolean);
      return places.some(place => place.toLocaleLowerCase().includes(needle)) ? [{name: text(profile.name), mobile: text(profile.mobile), place: places.join(', ')}] : [];
    }).slice(0, 100);
  }
  const books = [...(Array.isArray(state.books) ? state.books : []), ...(Array.isArray(state.boxes) ? state.boxes : [])];
  return books.flatMap(value => {
    const item = asRecord(value);
    const number = text(item.bookNo ?? item.boxNo);
    const ranges = Array.isArray(item.leafRanges) ? item.leafRanges : [];
    const found = kind === 'book' ? number.toLocaleLowerCase().includes(needle) : ranges.some(value => {
      const range = asRecord(value);
      const start = Number(range.start), end = Number(range.end), searched = Number(query);
      return Number.isSafeInteger(start) && Number.isSafeInteger(end) && Number.isSafeInteger(searched) && searched >= start && searched <= end;
    });
    return found ? [{number, type: text(item.type), status: text(item.status)}] : [];
  }).slice(0, 100);
}

export async function currentLegacyState(): Promise<RecordValue> {
  const db = mongoose.connection.db;
  if (!db) throw Error('Database unavailable');
  const raw = isLegacyReadOnly()
    ? (await db.collection('cm_v252_vanilla_snapshots').findOne({}, {sort: {version: -1, updatedAt: -1}}))?.values?.[STATE_KEY]
    : (await db.collection<{_id: string; raw: string}>('legacy_state_snapshots').findOne({_id: 'current'}))?.raw;
  return parseLegacySnapshot(raw).state;
}
