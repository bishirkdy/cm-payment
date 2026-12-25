import crypto from 'node:crypto';
import {ObjectId} from 'mongodb';
import {minorUnits, type NormalizedProfileRef} from './transform.js';
import {parseLegacyDate} from '../domain/dates.js';

type Row = Record<string, unknown>;
const obj = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const array = (value: unknown): Row[] => Array.isArray(value) ? value.map(obj) : [];
const text = (value: unknown) => String(value ?? '').trim();
const idOf = (value: unknown, prefix: string, index: number) => text(obj(value).id) || `${prefix}_${index + 1}`;
const identity = (name: string, mobile: string) => `${name.toLocaleLowerCase('en-IN').replace(/\s+/g, ' ')}|${mobile.replace(/\D/g, '') || mobile.toLowerCase()}`;

/** Preserve raw archives for every record; halt writable migration on ambiguous receipt attribution. */
export function normalizePart07State(state: Row, profiles: NormalizedProfileRef[], digitalBooks: Row[]) {
  const data = obj(state.digitalReceipts);
  const byProfile = new Map(profiles.map(profile => [profile.legacyId, profile]));
  const byBook = new Map(digitalBooks.map(book => [String(book.legacyId), book]));
  const byBookNumber = new Map(digitalBooks.map(book => [`${book.profileLegacyId}|${book.bookNo}`, book]));
  const unresolved: Array<{kind: string; ordinal: number; reason: string}> = [];
  const purposeByLegacy = new Map<string, Row>();
  const purposeNames = new Set<string>();
  const purposes: Row[] = [];
  for (const [index, source] of array(data.purposes).entries()) {
    const legacyId = idOf(source, 'DPURPOSE', index), name = text(source.name), ownerProfileLegacyId = text(source.ownerId) || null;
    const key = `${ownerProfileLegacyId ?? ''}|${name.toLowerCase()}`;
    if (!name || purposeByLegacy.has(legacyId) || purposeNames.has(key)) {unresolved.push({kind: 'purpose', ordinal: index, reason: 'Missing or duplicate Purpose identity/name'}); continue;}
    const purpose = {_id: new ObjectId(), legacyId, name, normalizedName: name.toLowerCase().replace(/\s+/g, ' '),
      ownerProfileLegacyId, active: source.active !== false, rawJson: JSON.stringify(source)};
    purposes.push(purpose); purposeByLegacy.set(legacyId, purpose); purposeNames.add(key);
  }
  const customerByKey = new Map<string, Row>();
  const customers: Row[] = [];
  const receipts: Row[] = [];
  const usedByBook = new Map<string, Set<number>>();
  const receiptIds = new Set<string>();
  for (const [index, source] of array(data.receipts).entries()) {
    const legacyId = idOf(source, 'DREC', index), pid = text(source.pid ?? source.profileId),
      book = byBook.get(text(source.bookId)) ?? byBookNumber.get(`${pid}|${text(source.book)}`),
      profile = byProfile.get(pid), leaf = Number(source.leaf), date = parseLegacyDate(source.date),
      name = text(source.name), mobile = text(source.mobile);
    if (!profile || !book || !Number.isSafeInteger(leaf) || leaf < Number(book.firstLeaf) || leaf > Number(book.lastLeaf)
      || !date || !name || !mobile || receiptIds.has(legacyId)) {
      unresolved.push({kind: 'receipt', ordinal: index, reason: 'Missing or conflicting Profile, Book, leaf, date or Customer identity'}); continue;
    }
    const used = usedByBook.get(String(book.legacyId)) ?? new Set<number>();
    if (used.has(leaf)) {unresolved.push({kind: 'receipt', ordinal: index, reason: 'Duplicate receipt leaf in the same Digital Book'}); continue;}
    const key = identity(name, mobile);
    let cashPaise: number, bankPaise: number;
    try {cashPaise = minorUnits(source.cash); bankPaise = minorUnits(source.bank);} catch {
      unresolved.push({kind: 'receipt', ordinal: index, reason: 'Amount is not an exact decimal'}); continue;
    }
    if (cashPaise < 0 || bankPaise < 0 || cashPaise + bankPaise <= 0) {
      unresolved.push({kind: 'receipt', ordinal: index, reason: 'Receipt has an invalid amount'}); continue;
    }
    let snapshots: Array<{purposeId: unknown; legacyId: unknown; name: string; amountPaise: number} | null>;
    try {
      snapshots = array(source.purposes).map(item => {
        const purpose = purposeByLegacy.get(text(item.id));
        if (!purpose) return null;
        return {purposeId: purpose._id, legacyId: purpose.legacyId, name: text(item.name) || String(purpose.name), amountPaise: minorUnits(item.amount)};
      });
    } catch {unresolved.push({kind: 'receipt', ordinal: index, reason: 'Purpose amount is invalid'}); continue;}
    if (snapshots.some(item => !item)) {
      unresolved.push({kind: 'receipt', ordinal: index, reason: 'Receipt Purpose has no mapped configuration'}); continue;
    }
    used.add(leaf); usedByBook.set(String(book.legacyId), used); receiptIds.add(legacyId);
    let customer = customerByKey.get(key);
    if (!customer) {
      customer = {_id: new ObjectId(), legacyId: `DCUST_${customers.length + 1}`, identityKey: key, name, mobile,
        place: text(source.place), ownerProfileLegacyId: pid, ownerProfileId: profile._id,
        rawJson: JSON.stringify({name, mobile, place: source.place ?? '', ownerProfileLegacyId: pid})};
      customers.push(customer); customerByKey.set(key, customer);
    }
    receipts.push({_id: new ObjectId(), legacyId, operationId: text(source.requestId) || `LEGACY_${legacyId}`,
      fingerprint: crypto.createHash('sha256').update(JSON.stringify(source)).digest('hex'),
      bookId: book._id, bookLegacyId: book.legacyId, bookNo: book.bookNo, bookType: book.type, leaf,
      receiptNumber: `${book.bookNo}/${leaf}`, customerId: customer._id, customerLegacyId: customer.legacyId,
      customerName: name, customerMobile: mobile, customerPlace: text(source.place), ownerProfileLegacyId: customer.ownerProfileLegacyId,
      profileId: profile._id, profileLegacyId: pid, actorId: null, departmentId: null, date,
      occurredAt: source.at && !Number.isNaN(Date.parse(String(source.at))) ? new Date(String(source.at)) : new Date(`${date}T00:00:00.000Z`),
      cashPaise, bankPaise, totalPaise: cashPaise + bankPaise, purposes: snapshots,
      description: text(source.description), receiverName: text(source.receiver), rawJson: JSON.stringify(source)});
  }
  for (const book of digitalBooks) book.usedLeaves = usedByBook.get(String(book.legacyId))?.size ?? 0;
  const movements = array(data.moves).map((source, index) => {
    const bookIds = (Array.isArray(source.ids) ? source.ids : []).map(value => byBook.get(String(value))?._id).filter(Boolean);
    const profileLegacyId = text(source.pid), profile = byProfile.get(profileLegacyId);
    if (!profile || !bookIds.length || bookIds.length !== (Array.isArray(source.ids) ? source.ids.length : 0)) {
      unresolved.push({kind: 'movement', ordinal: index, reason: 'Digital Book movement has an unmapped Profile or Book'}); return null;
    }
    const date = parseLegacyDate(source.date);
    if (!date) {unresolved.push({kind: 'movement', ordinal: index, reason: 'Digital Book movement date is invalid'}); return null;}
    return {operationId: text(source.id) || `LEGACY_MOVE_${index}`, kind: source.kind === 'Return' ? 'Return' : 'Issue', bookIds,
      profileId: profile._id, profileLegacyId, departmentId: null, actorId: null, date,
      fingerprint: crypto.createHash('sha256').update(JSON.stringify(source)).digest('hex'),
      beforeJson: '[]', afterJson: '[]', rawJson: JSON.stringify(source)};
  }).filter((row): row is NonNullable<typeof row> => row !== null);
  const handovers = array(data.handover).map((source, index) => {
    const pid = text(source.pid), profile = byProfile.get(pid), date = parseLegacyDate(source.date);
    if (!profile || !date) {unresolved.push({kind: 'handover', ordinal: index, reason: 'Handover Profile or date is unmapped'}); return null;}
    try {
      return {legacyId: idOf(source, 'DHAND', index), profileLegacyId: pid, profileId: profile._id, date,
        cashPaise: minorUnits(source.cash), bankPaise: minorUnits(source.bank), status: text(source.status) || 'Completed',
        cashierName: text(source.cashier), occurredAt: source.at && !Number.isNaN(Date.parse(String(source.at))) ? new Date(String(source.at)) : null,
        rawJson: JSON.stringify(source)};
    } catch {unresolved.push({kind: 'handover', ordinal: index, reason: 'Handover amount is invalid'}); return null;}
  }).filter((row): row is NonNullable<typeof row> => row !== null);
  return {digitalCustomers: customers, digitalPurposes: purposes, digitalReceipts: receipts,
    digitalBookMovements: movements, digitalHandovers: handovers, unresolved};
}

export const PART07_COLLECTIONS = {digitalCustomers: 'digitalcustomers', digitalPurposes: 'digitalpurposes',
  digitalReceipts: 'digitalreceipts', digitalBookMovements: 'digitalbookmovements', digitalHandovers: 'digitalhandovers'} as const;
