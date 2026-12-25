import crypto from 'node:crypto';
import {ObjectId, type WithId, type Document} from 'mongodb';
import {addDays, parseLegacyDate, slrScheduleTypes, validIsoDate, type SlrScheduleType} from '../domain/dates.js';
import {slrNext} from '../domain/slr.js';

export const STATE_KEY = 'CM_MEMORIAL_CENTRE_MADAVOOR_V165_PROFILE_PEOPLE_ONLY';

type JsonObject = Record<string, unknown>;
function object(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function minorUnits(value: unknown): number {
  if (value === '' || value == null) return 0;
  if (typeof value !== 'string' && typeof value !== 'number') throw Error('Amount is not a string or number');
  const text = String(value).trim();
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text)) throw Error('Amount is not an exact decimal with at most two places');
  const normalized = text.replace(/,/g, '');
  const negative = normalized.startsWith('-');
  const [whole, fraction = ''] = (negative ? normalized.slice(1) : normalized).split('.');
  const amount = BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2));
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('Amount exceeds exact integer range');
  return Number(negative ? -amount : amount);
}

export function parseLegacySnapshot(raw: unknown) {
  if (typeof raw !== 'string') throw Error('Legacy snapshot is missing its state string');
  let state: unknown;
  try {state = JSON.parse(raw);} catch {throw Error('Legacy snapshot is not valid JSON');}
  if (!object(state) || !Array.isArray(state.profiles) || !Array.isArray(state.people)) throw Error('Legacy snapshot has no profile/people arrays');
  const arrayCounts = Object.fromEntries(Object.entries(state).filter(([, value]) => Array.isArray(value)).map(([key, value]) => [key, (value as unknown[]).length]));
  return {state, raw, sha256: crypto.createHash('sha256').update(raw).digest('hex'), arrayCounts};
}

export function normalizeProfile(profile: unknown) {
  if (!object(profile)) throw Error('Invalid profile record');
  const id = profile.id == null ? '' : String(profile.id).trim();
  const name = typeof profile.name === 'string' ? profile.name.trim() : '';
  const mobile = typeof profile.mobile === 'string' ? profile.mobile.trim() : '';
  const status = profile.status ?? 'Active';
  if (!id || !name || !mobile) throw Error('Profile is missing a stable ID, name or mobile');
  if (!['Active', 'Closed', 'Archive'].includes(String(status))) throw Error('Profile status needs an approved mapping');
  const subData = object(profile.subData) ? profile.subData : {};
  const ledger = object(subData.partner_ledger) ? subData.partner_ledger : {};
  const entries = Array.isArray(ledger.entries) ? ledger.entries : [];
  const latest = entries.length ? entries.at(-1) : null;
  const advancePaise = minorUnits(object(latest) ? latest.advance : ledger.advance);
  if (advancePaise < 0) throw Error('Negative partner-ledger advance requires business review');
  const work = object(subData.work) ? subData.work : {};
  const rawDepartments = [work.department, profile.department]; // legacy profiles store Department under subData.work
  const rawDepartment = rawDepartments.find(value => typeof value === 'string');
  const legacyDepartmentLabel = typeof rawDepartment === 'string' ? rawDepartment : null;
  const rawPeriods = Array.isArray(profile.periods) ? profile.periods : [profile.period];
  const periods = [...new Set(rawPeriods.map(Number).filter(value => value === 1 || value === 2))].sort((a, b) => a - b);
  const salaryGroups = Array.isArray(profile.salaryGroups) ? profile.salaryGroups.map(String) : [];
  return {legacyId: id, name, mobile, status: String(status), advancePaise, version: 0, legacyDataJson: JSON.stringify(profile),
    legacyDepartmentLabel, periods, period: periods.length === 1 ? periods[0] : null, salaryGroups,
    legacyNextCalendar: profile.nextCalendar ?? null};
}

export function normalizeUsers(docs: WithId<Document>[]) {
  const emails = new Set<string>();
  return docs.map(user => {
    if (!(user._id instanceof ObjectId) || typeof user.email !== 'string' || typeof user.passwordHash !== 'string') throw Error('User is missing an ObjectId, email or password hash');
    const email = user.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || emails.has(email)) throw Error('Invalid or duplicate user email');
    if (!/^\$2[aby]\$\d\d\$/.test(user.passwordHash)) throw Error('Unsupported user password hash: password reset required');
    const role = String(user.role ?? '').toLowerCase();
    if (role !== 'admin' && role !== 'staff') throw Error('Unknown user role requires an approved mapping');
    emails.add(email);
    return {_id: user._id, legacyId: String(user._id), email, passwordHash: user.passwordHash, role, active: user.active === true,
      departmentIds: [], activeDepartmentId: null, permissionsVersion: 0,
      createdAt: user.createdAt instanceof Date ? user.createdAt : new Date(), updatedAt: user.updatedAt instanceof Date ? user.updatedAt : new Date()};
  });
}

export function normalizeProfiles(state: JsonObject) {
  const seen = new Set<string>();
  return (state.profiles as unknown[]).map(value => {
    const profile = normalizeProfile(value);
    if (seen.has(profile.legacyId)) throw Error('Duplicate legacy profile ID');
    seen.add(profile.legacyId);
    return {_id: new ObjectId(), ...profile};
  });
}

export interface NormalizedProfileRef {_id: ObjectId; legacyId: string; periods?: number[]; period?: number | null}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function asObject(value: unknown): JsonObject {
  return object(value) ? value : {};
}
function text(value: unknown): string {
  return value == null ? '' : String(value);
}
function optionalText(value: unknown): string | null {
  return value == null || value === '' ? null : String(value);
}
function legacyMoneyPaise(value: unknown, label: string): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw Error(`${label} has an invalid legacy amount`);
    const cents = value * 100;
    if (Math.abs(cents - Math.round(cents)) > 0.00001) throw Error(`${label} has more than two decimals`);
    return Math.round(cents);
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const normalized = value.replace(/,/g, '').trim();
    const number = Number(normalized);
    if (!Number.isFinite(number)) throw Error(`${label} has an invalid legacy amount`);
    const cents = number * 100;
    if (Math.abs(cents - Math.round(cents)) > 0.00001) throw Error(`${label} has more than two decimals`);
    return Math.round(cents);
  }
  throw Error(`${label} is missing a legacy amount`);
}
function optionalMoneyPaise(value: unknown, label: string, fallback = 0): number {
  return value == null || value === '' ? fallback : legacyMoneyPaise(value, label);
}
function periodsFrom(value: JsonObject): number[] {
  const rawPeriods = Array.isArray(value.periods) ? value.periods : [value.period];
  return [...new Set(rawPeriods.map(Number).filter(period => period === 1 || period === 2))].sort((a, b) => a - b);
}
function profileMapOf(profiles: NormalizedProfileRef[]): Map<string, NormalizedProfileRef> {
  return new Map(profiles.map(profile => [profile.legacyId, profile]));
}
function requireMapProfile(map: Map<string, NormalizedProfileRef>, legacyProfileId: string, label: string): NormalizedProfileRef {
  const profile = map.get(legacyProfileId);
  if (!profile) throw Error(`${label} references unknown profile ${legacyProfileId}`);
  return profile;
}
function resolvedGroup(value: unknown): string | null {
  return value == null || value === '' ? null : String(value);
}
function resolvedPeriod(value: unknown): number | null {
  const number = Number(value);
  return number === 1 || number === 2 ? number : null;
}

export function normalizeBookIssues(state: JsonObject, profiles: NormalizedProfileRef[]) {
  const map = profileMapOf(profiles);
  const seen = new Set<string>();
  return asArray(state.bookIssues).map((rawIssue, issueIndex) => {
    const issue = asObject(rawIssue);
    const legacyId = text(issue.id);
    if (!legacyId) throw Error(`Book Issue at index ${issueIndex} has no stable ID`);
    if (seen.has(legacyId)) throw Error(`Duplicate Book Issue ID ${legacyId}`);
    seen.add(legacyId);
    const profileLegacyId = text(issue.profileId);
    const profile = map.get(profileLegacyId);
    const issueDate = parseLegacyDate(issue.date ?? issue.issueDate) ?? text(issue.date ?? issue.issueDate);
    const books = asArray(issue.books).map((rawBook, bookIndex) => {
      const book = asObject(rawBook);
      const snapshot = asObject(book.issueSnapshot);
      const group = resolvedGroup(snapshot.group ?? book.group ?? issue.group);
      let period = resolvedPeriod(snapshot.period ?? book.period ?? issue.period);
      let periodSource: 'saved' | 'profile' | 'unresolved' = period ? 'saved' : 'unresolved';
      if (!period && group === 'G1') {period = 1; periodSource = 'saved';}
      if (!period && group === 'G2') {period = 2; periodSource = 'saved';}
      if (!period && profile && profile.periods?.length === 1) {period = profile.periods[0]; periodSource = 'profile';}
      const bookLegacyId = optionalText(book.id);
      const savedPeriod = periodSource === 'saved' && period ? period : null;
      const deadlineDate = savedPeriod && validIsoDate(issueDate) ? addDays(issueDate, savedPeriod === 1 ? 40 : 70) : null;
      return {
        itemKey: bookLegacyId ?? `${legacyId}:${bookIndex}`,
        bookLegacyId: bookLegacyId ?? undefined,
        number: text(book.number), type: text(book.type), status: text(book.status), serial: text(book.serial), code: text(book.code),
        group, period: period ?? null, periodSource, deadlineDate,
      };
    });
    return {_id: new ObjectId(), legacyId, profileLegacyId, profileId: profile?._id, issueDate, books, rawJson: JSON.stringify(issue)};
  });
}

export function normalizeBills(state: JsonObject, profiles: NormalizedProfileRef[]) {
  const map = profileMapOf(profiles);
  const archivedIds = new Set(asArray(state.archivedBills).map(value => typeof value === 'object' && value ? text(asObject(value).id) : text(value)));
  const seen = new Set<string>();
  return asArray(state.bills).map((rawBill, billIndex) => {
    const bill = asObject(rawBill);
    const legacyId = text(bill.id);
    if (!legacyId) throw Error(`Bill at index ${billIndex} has no stable ID`);
    if (seen.has(legacyId)) throw Error(`Duplicate Bill ID ${legacyId}`);
    seen.add(legacyId);
    const profileLegacyId = text(bill.profileId);
    const profile = map.get(profileLegacyId);
    const periods = periodsFrom(bill);
    const lines = asArray(bill.lines).map(rawLine => {
      const line = asObject(rawLine);
      const before = asObject(line.before);
      const beforeSnapshot = asObject(before.issueSnapshot);
      return {
        bookLegacyId: text(line.bookId), number: text(line.number), type: text(line.type),
        group: resolvedGroup(beforeSnapshot.group ?? line.group),
        issueDate: parseLegacyDate(beforeSnapshot.issueDate ?? before.issueDate ?? line.issueDate),
        amountStored: Number.isFinite(Number(line.amount ?? 0)) ? Number(line.amount ?? 0) : 0,
      };
    });
    return {
      _id: new ObjectId(), legacyId, profileLegacyId, profileId: profile?._id, billNo: text(bill.billNo), date: text(bill.date), dateIso: parseLegacyDate(bill.date),
      billType: String(bill.billType || 'Field'), status: text(bill.status), archived: archivedIds.has(legacyId) || bill.archived === true,
      periods, period: periods.length === 1 ? periods[0] : null, lines, summaryStored: bill.summary ?? null, rawJson: JSON.stringify(bill),
    };
  });
}

export function normalizeBooks(state: JsonObject) {
  const seen = new Set<string>();
  return asArray(state.books).map((rawBook, bookIndex) => {
    const book = asObject(rawBook);
    const legacyId = text(book.id);
    if (!legacyId) throw Error(`Book at index ${bookIndex} has no stable ID`);
    if (seen.has(legacyId)) throw Error(`Duplicate Book ID ${legacyId}`);
    seen.add(legacyId);
    const snapshot = asObject(book.issueSnapshot);
    const issuedToLegacyId = optionalText(book.issuedTo ?? book.issuedToId);
    return {legacyId, profileLegacyId: issuedToLegacyId, bookNo: text(book.bookNo ?? book.number), type: text(book.type), status: text(book.status),
      issuedToLegacyId, issueDate: parseLegacyDate(snapshot.issueDate ?? book.issueDate), group: resolvedGroup(snapshot.group ?? book.group), rawJson: JSON.stringify(book)};
  });
}


function stringId(value: unknown, index: number, prefix: string): string {
  const o = asObject(value);
  return text(o.id ?? o.legacyId ?? `${prefix}_${index + 1}`) || `${prefix}_${index + 1}`;
}

export function normalizeDigitalBooks(state: JsonObject, profiles: NormalizedProfileRef[]) {
  const map = profileMapOf(profiles);
  const digital = asObject(state.digitalReceipts);
  return asArray(digital.books).map((value, index) => {
    const book = asObject(value);
    const profileLegacyId = book.pid === undefined || book.pid === null || book.pid === '' ? null : String(book.pid);
    const profile = profileLegacyId ? map.get(profileLegacyId) : null;
    const firstLeaf = typeof book.first === 'number' && Number.isFinite(book.first) ? book.first : (Number.isFinite(Number(book.first)) ? Number(book.first) : null);
    const lastLeaf = typeof book.last === 'number' && Number.isFinite(book.last) ? book.last : (Number.isFinite(Number(book.last)) ? Number(book.last) : null);
    const type = text(book.type);
    const bookNo = text(book.no ?? book.number ?? book.bookNo ?? book.id);
    return {legacyId: stringId(value, index, 'DBOOK'), profileLegacyId, profileId: profile?._id ?? null, departmentId: null,
      type, bookAccount: text(book.bookAccount ?? book.account), bookNo, firstLeaf, lastLeaf, status: text(book.status), normalizedType: type.toLowerCase().replace(/\s+/g, ' ').trim(), normalizedBookNo: bookNo.toLowerCase().replace(/^0+(?=\d)/, '').trim(), rawJson: JSON.stringify(book)};
  });
}

export function normalizeBillDrafts(state: JsonObject, profiles: NormalizedProfileRef[]) {
  const map = profileMapOf(profiles);
  return asArray(state.v149Pending).map((value, index) => {
    const draft = asObject(value);
    const profileLegacyId = String(draft.profileId ?? '').trim();
    const profile = profileLegacyId ? map.get(profileLegacyId) : null;
    const lines = Array.isArray(draft.rows) ? draft.rows.map((row) => {
      const r = asObject(row);
      return {itemKey: text(r.id), bookLegacyId: text(r.id), number: text(r.number ?? r.bookNo), type: text(r.type), serial: text(r.serial), status: text(r.status), amountStored: minorUnits(r.amount), leaves: Array.isArray(r.picked) ? r.picked.map(Number).filter((n)=>Number.isFinite(n)) : [], leafRanges: [], lostReason: text(r.lostReason), lostDocument: r.lostDocument ?? null, issueDate: parseLegacyDate(r.issueDate)};
    }) : [];
    return {legacyId: stringId(value, index, 'DRAFT'), billType: text(draft.kind || 'Field'), profileLegacyId, profileId: profile?._id ?? null, departmentId: null,
      billNo: '', date: text(draft.date), dateIso: parseLegacyDate(draft.date), lines,
      excludedBookIds: Array.isArray(draft.excludedIds) ? draft.excludedIds.map(String) : [], note: text(draft.note), summaryStored: {legacy: true, kind: text(draft.kind || 'Field')},
      rawJson: JSON.stringify(draft), version: 0};
  });
}
export function normalizeBoxes(state: JsonObject) {
  const seen = new Set<string>();
  return asArray(state.boxes).map((rawBox, boxIndex) => {
    const box = asObject(rawBox);
    const legacyId = text(box.id);
    if (!legacyId) throw Error(`Box at index ${boxIndex} has no stable ID`);
    if (seen.has(legacyId)) throw Error(`Duplicate Box ID ${legacyId}`);
    seen.add(legacyId);
    const snapshot = asObject(box.issueSnapshot);
    const issuedToLegacyId = optionalText(box.issuedTo ?? box.issuedToId);
    return {legacyId, profileLegacyId: issuedToLegacyId, boxNo: text(box.boxNo ?? box.number), type: text(box.type), status: text(box.status),
      issuedToLegacyId, issueDate: parseLegacyDate(snapshot.issueDate ?? box.issueDate), group: resolvedGroup(snapshot.group ?? box.group), rawJson: JSON.stringify(box)};
  });
}

export function normalizeBoxManagement(state: JsonObject, profiles: NormalizedProfileRef[]) {
  const map = profileMapOf(profiles);
  const source = asObject(state.boxManagement);
  // The original application's serial fresh start explicitly discards old
  // physical balances, but retains customer identities and collection sheets.
  const management = source.serialFreshStartVersion === 1 ? source : {...source, hold: {}, moves: [],
    customers: asArray(source.customers).map(value => ({...asObject(value), stock: {}}))};
  const customerIds = new Set<string>();
  const customers = asArray(management.customers).map((rawCustomer, index) => {
    const customer = asObject(rawCustomer);
    const legacyId = text(customer.id);
    if (!legacyId) throw Error(`Box customer at index ${index} has no stable ID`);
    if (customerIds.has(legacyId)) throw Error(`Duplicate Box customer ID ${legacyId}`);
    customerIds.add(legacyId);
    const profileLegacyId = optionalText(customer.pid);
    const profile = profileLegacyId ? map.get(profileLegacyId) : undefined;
    const creator = optionalText(customer.originalCreatedBy) ?? profileLegacyId;
    const transfers = asArray(customer.transferHistory);
    const firstTransfer = asObject(transfers[0]);
    return {legacyId, profileLegacyId, profileId: profile?._id, originalOwnerLegacyId: optionalText(firstTransfer.from) ?? creator,
      createdByProfileLegacyId: creator, name: text(customer.name), mobile: text(customer.mobile),
      address: text(customer.address), landmark: text(customer.landmark), date: text(customer.date), stockStored: customer.stock ?? null, rawJson: JSON.stringify(customer)};
  });
  const customerById = new Map(customers.map(customer => [customer.legacyId, customer]));
  const collectionIds = new Set<string>();
  const collections: Array<Record<string, unknown>> = [];
  asArray(management.sheets).forEach((rawSheet, sheetIndex) => {
    const sheet = asObject(rawSheet);
    const profileLegacyId = optionalText(sheet.profileId);
    const profile = profileLegacyId ? map.get(profileLegacyId) : undefined;
    asArray(sheet.rows).forEach((rawRow, rowIndex) => {
      const row = asObject(rawRow);
      const baseId = text(row.id) || `BC_${sheetIndex}_${rowIndex}`;
      const legacyId = collectionIds.has(baseId) ? `${baseId}_${sheetIndex}_${rowIndex}` : baseId;
      collectionIds.add(legacyId);
      const amount = row.amount;
      const hasAmount = amount !== null && amount !== undefined && amount !== '';
      const amountPaise = hasAmount ? legacyMoneyPaise(amount, `Box collection ${legacyId} amount`) : null;
      if (amountPaise != null && amountPaise < 0) throw Error(`Box collection ${legacyId} has a negative amount`);
      collections.push({legacyId, profileLegacyId, profileId: profile?._id, sheetLegacyId: optionalText(sheet.id),
        customerLegacyId: optionalText(row.customerId), date: parseLegacyDate(row.date) ?? text(row.date),
        amountStored: hasAmount && Number.isFinite(Number(String(amount).replace(/,/g, ''))) ? Number(String(amount).replace(/,/g, '')) : 0,
        amountPaise, collectedByLegacyId: optionalText(row.collectedByProfileId), collectedByName: text(row.collectedByName), rawJson: JSON.stringify(row)});
    });
  });
  const moveIds = new Set<string>();
  const moves = asArray(management.moves).map((rawMove, index) => {
    const move = asObject(rawMove);
    const candidate = optionalText(move.id) ?? `BXM_${index + 1}`;
    const legacyId = moveIds.has(candidate) ? `${candidate}_${index + 1}` : candidate;
    moveIds.add(legacyId);
    const profileLegacyId = optionalText(move.profileId);
    const profile = profileLegacyId ? map.get(profileLegacyId) : undefined;
    const customerLegacyId = optionalText(move.customerId);
    const customer = customerLegacyId ? customerById.get(customerLegacyId) : undefined;
    const changes = asArray(move.changes).map(rawChange => {
      const change = asObject(rawChange);
      const count = Number(change.n ?? 0);
      if (!Number.isFinite(count) || count < 0) throw Error(`Box move ${legacyId} has an invalid count`);
      return {type: text(change.t), condition: text(change.k), count, from: object(change.from) ? change.from : null};
    });
    const unitChanges = asArray(move.unitChanges);
    return {legacyId, profileLegacyId, profileId: profile?._id, customerLegacyId, customerOwnerLegacyId: optionalText(move.customerOwnerId) ?? customer?.profileLegacyId ?? null,
      customerName: customer ? customer.name : text(move.customerName), reason: text(move.reason), unitChanges,
      date: parseLegacyDate(move.date) ?? text(move.date), action: text(move.action), changes, hasUnitChanges: unitChanges.length > 0, rawJson: JSON.stringify(move)};
  });
  const hold = asObject(management.hold);
  const holdings: Array<Record<string, unknown>> = [];
  for (const [profileLegacyId, rawTypes] of Object.entries(hold)) {
    if (!object(rawTypes)) continue;
    const profile = map.get(profileLegacyId);
    for (const [type, rawConditions] of Object.entries(rawTypes)) {
      if (!object(rawConditions)) continue;
      for (const [condition, rawCount] of Object.entries(rawConditions)) {
        const count = Number(rawCount ?? 0);
        if (!Number.isFinite(count) || count < 0) throw Error(`Box holding ${profileLegacyId} ${type} ${condition} has an invalid count`);
        holdings.push({legacyId: `${profileLegacyId}|${type}|${condition}`, profileLegacyId, profileId: profile?._id, type, condition, count});
      }
    }
  }
  return {customers, collections, moves, holdings};
}

export function normalizeOldBalance(state: JsonObject, profiles: NormalizedProfileRef[]) {
  const map = profileMapOf(profiles);
  const seen = new Set<string>();
  return asArray(state.oldBalanceHistory).map((rawEntry, index) => {
    const entry = asObject(rawEntry);
    const legacyId = text(entry.id) || `OB_${index}_${text(entry.profileId)}`;
    if (seen.has(legacyId)) throw Error(`Duplicate Old Balance ID ${legacyId}`);
    seen.add(legacyId);
    const profileLegacyId = text(entry.profileId);
    const profile = map.get(profileLegacyId);
    const amountPaise = legacyMoneyPaise(entry.amount, `Old Balance ${legacyId} amount`);
    if (amountPaise < 0) throw Error(`Old Balance ${legacyId} has a negative amount`);
    const balancePaise = optionalMoneyPaise(entry.balance, `Old Balance ${legacyId} balance`, 0);
    return {legacyId, profileLegacyId, profileId: profile?._id, date: parseLegacyDate(entry.date) ?? text(entry.date),
      kind: text(entry.kind) || 'Old Balance', amountPaise, balancePaise, note: text(entry.note), rawJson: JSON.stringify(entry)};
  });
}

export function normalizeSlrAgreements(state: JsonObject, profiles: NormalizedProfileRef[]) {
  const map = profileMapOf(profiles);
  const serials = new Set<number>();
  const agreementLegacyIds = new Set<string>();
  const agreements: Array<Record<string, unknown>> = [];
  const payments: Array<Record<string, unknown>> = [];
  asArray(state.slrAgreements).forEach((rawAgreement, index) => {
    const raw = asObject(rawAgreement);
    const legacyId = text(raw.id) || `SLR_${index}`;
    if (agreementLegacyIds.has(legacyId)) throw Error(`Duplicate SLR agreement ID ${legacyId}`);
    agreementLegacyIds.add(legacyId);
    const profileLegacyId = text(raw.pid);
    const profile = requireMapProfile(map, profileLegacyId, `SLR agreement ${legacyId}`);
    const serial = Number(raw.serial);
    if (!Number.isInteger(serial) || serial < 1) throw Error(`SLR agreement ${legacyId} has invalid serial`);
    if (serials.has(serial)) throw Error(`Duplicate SLR agreement serial ${serial}`);
    serials.add(serial);
    const principalPaise = legacyMoneyPaise(raw.principal, `SLR ${legacyId} principal`);
    const remainingPaise = legacyMoneyPaise(raw.remaining, `SLR ${legacyId} remaining`);
    const installmentPaise = legacyMoneyPaise(raw.installment, `SLR ${legacyId} installment`);
    const partialPaise = legacyMoneyPaise(raw.partial ?? 0, `SLR ${legacyId} partial`);
    const n = Number(raw.n);
    const t = text(raw.t) as SlrScheduleType;
    const start = parseLegacyDate(raw.start);
    const date = parseLegacyDate(raw.date);
    if (principalPaise < 1 || remainingPaise < 0 || remainingPaise > principalPaise || installmentPaise < 1 || partialPaise < 0) throw Error(`SLR agreement ${legacyId} has invalid amounts`);
    if (!Number.isInteger(n) || n < 1 || !slrScheduleTypes.includes(t)) throw Error(`SLR agreement ${legacyId} has an invalid schedule`);
    if (!start || !date) throw Error(`SLR agreement ${legacyId} has invalid dates`);
    let cycle = Number(raw.cycle);
    if (!Number.isInteger(cycle) || cycle < 1) {
      const rawNextDate = parseLegacyDate(raw.next);
      cycle = 1;
      if (rawNextDate) {
        for (let candidate = 1; candidate < 100000; candidate++) {
          if (slrNext(start, n * candidate, t) >= rawNextDate) {cycle = candidate; break;}
        }
      }
    }
    const next = parseLegacyDate(raw.next) ?? slrNext(start, n * cycle, t);
    const history = asArray(raw.history).map((rawReceipt, receiptIndex) => {
      const receipt = asObject(rawReceipt);
      const receiptId = text(receipt.id) || `${legacyId}_H${receiptIndex + 1}`;
      const receiptDate = parseLegacyDate(receipt.iso) ?? parseLegacyDate(receipt.date) ?? date;
      const cashPaise = optionalMoneyPaise(receipt.cash, `SLR receipt ${receiptId} cash`);
      const voucherPaise = optionalMoneyPaise(receipt.voucher, `SLR receipt ${receiptId} voucher`);
      const transferPaise = optionalMoneyPaise(receipt.transfer, `SLR receipt ${receiptId} transfer`);
      const sumPaise = cashPaise + voucherPaise + transferPaise;
      const totalPaise = receipt.received != null ? legacyMoneyPaise(receipt.received, `SLR receipt ${receiptId} received`) : sumPaise;
      const appliedPaise = receipt.total != null ? legacyMoneyPaise(receipt.total, `SLR receipt ${receiptId} applied`) : totalPaise;
      if (totalPaise < 1 || appliedPaise < 0 || totalPaise < appliedPaise) throw Error(`SLR receipt ${receiptId} has invalid amounts`);
      const excessPaise = receipt.excess != null ? optionalMoneyPaise(receipt.excess, `SLR receipt ${receiptId} excess`) : totalPaise - appliedPaise;
      const principalPaiseHistory = optionalMoneyPaise(receipt.principal, `SLR receipt ${receiptId} principal`, principalPaise);
      const outstandingPaise = receipt.outstanding != null ? optionalMoneyPaise(receipt.outstanding, `SLR receipt ${receiptId} outstanding`) : remainingPaise;
      const duePaiseBefore = optionalMoneyPaise(receipt.due, `SLR receipt ${receiptId} due`, 0);
      return {
        receiptId, date: text(receipt.date), capturedAt: receiptDate, cashPaise, voucherPaise, transferPaise, totalPaise, appliedPaise,
        excessPaise, principalPaise: principalPaiseHistory, outstandingPaise, duePaiseBefore, installmentPaise,
        scheduleLabel: text(receipt.next), nextPayment: text(receipt.nextPayment ?? receipt.next), note: text(receipt.note), rawJson: JSON.stringify(receipt),
      };
    });
    for (const [historyIndex, entry] of history.entries()) {
      payments.push({legacyId: `SLRPAY_${legacyId}_${historyIndex + 1}`, agreementId: new ObjectId(), profileId: profile._id,
        agreementLegacyIdPlaceholder: legacyId, receiptId: entry.receiptId, date: entry.date, capturedAt: entry.capturedAt,
        cashPaise: entry.cashPaise, voucherPaise: entry.voucherPaise, transferPaise: entry.transferPaise, totalPaise: entry.totalPaise,
        appliedPaise: entry.appliedPaise, excessPaise: entry.excessPaise, duePaiseBefore: entry.duePaiseBefore,
        outstandingAfterPaise: entry.outstandingPaise, rawJson: entry.rawJson});
    }
    agreements.push({
      _id: new ObjectId(), legacyId, profileLegacyId, profileId: profile._id, serial, date, principalPaise, remainingPaise, installmentPaise,
      n, t, start, next, partialPaise, cycle, history,
      creationReceiptId: text(asObject(raw.creationReceipt).id) || `SLR_CREATE_${legacyId}`, rawJson: JSON.stringify(raw), version: 0,
    });
  });
  const agreementIdByLegacy = new Map(agreements.map(agreement => [String(agreement.legacyId), agreement._id]));
  for (const payment of payments) {
    const legacyKey = String(payment.agreementLegacyIdPlaceholder);
    payment.agreementId = agreementIdByLegacy.get(legacyKey);
    delete payment.agreementLegacyIdPlaceholder;
  }
  return {agreements, payments};
}

export function normalizeCashPositions(state: JsonObject) {
  const cashPaise = optionalMoneyPaise(state.inHandCash, 'in-hand cash', 0);
  const voucherPaise = optionalMoneyPaise(state.inHandVoucher, 'in-hand voucher', 0);
  if (cashPaise < 0 || voucherPaise < 0) throw Error('In-hand funds cannot be negative');
  return [{_id: 'primary', cashPaise, voucherPaise}];
}

export const PART02_COLLECTIONS = {
  bookIssues: 'bookissues',
  bills: 'bills',
  books: 'books',
  boxes: 'boxes',
  boxCustomers: 'boxcustomers',
  boxCollections: 'boxcollections',
  boxMoves: 'boxmoves',
  boxHoldings: 'boxholdings',
  oldBalanceEntries: 'oldbalanceentries',
  slrAgreements: 'slragreements',
  slrPayments: 'slrpayments',
  cashPositions: 'cashpositions',
  digitalBooks: 'digitalbooks',
  billDrafts: 'billdrafts',
} as const;

export function normalizePart02State(state: JsonObject, profiles: NormalizedProfileRef[]) {
  const box = normalizeBoxManagement(state, profiles);
  const slr = normalizeSlrAgreements(state, profiles);
  return {
    bookIssues: normalizeBookIssues(state, profiles),
    bills: normalizeBills(state, profiles),
    books: normalizeBooks(state),
    boxes: normalizeBoxes(state),
    boxCustomers: box.customers,
    boxCollections: box.collections,
    boxMoves: box.moves,
    boxHoldings: box.holdings,
    oldBalanceEntries: normalizeOldBalance(state, profiles),
    slrAgreements: slr.agreements,
    slrPayments: slr.payments,
    cashPositions: normalizeCashPositions(state),
    digitalBooks: normalizeDigitalBooks(state, profiles),
    billDrafts: normalizeBillDrafts(state, profiles),
  };
}
