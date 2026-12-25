import {Types, type ClientSession} from 'mongoose';
import {Bill, BillDraft, Book, BookIssue, BookReturn, Profile, Sequence} from '../models.js';
import {BookIssueError} from './bookIssues.js';
import {validIsoDate} from './dates.js';
import {departmentForProfile, type LeanDoc} from '../part02/views.js';
import {applyOtherReturn} from './bookTypeIssueBalance.js';

export type NonFieldLineStatus = 'Collected' | 'Partial' | 'Lost' | 'Non Collected';

function lower(value: unknown): string { return String(value ?? '').trim().toLowerCase(); }
function fail(status: number, code: string, message: string, details?: unknown) { return Object.assign(Error(message), {status, code, details}); }
function rawObject(rawJson: unknown): Record<string, unknown> {
  if (typeof rawJson !== 'string' || !rawJson) return {};
  try { const value: unknown = JSON.parse(rawJson); return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; } catch { return {}; }
}
function rangesFromBook(raw: Record<string, unknown>, line: Record<string, unknown>): Array<{start:number; end:number}> {
  const all: Array<{start:number; end:number}> = [];
  for (const source of [line.ranges, raw.ranges, raw.leafRanges, raw.partialLeafRanges]) {
    if (!Array.isArray(source)) continue;
    for (const item of source) {
      if (!item || typeof item !== 'object') continue; const o = item as Record<string, unknown>;
      const start = Number(o.start ?? o.from ?? o.leafStart); const end = Number(o.end ?? o.to ?? o.leafEnd);
      if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && start > 0 && end >= start) all.push({start, end});
    }
  }
  if (!all.length) {
    const range = String(line.leafRange ?? raw.leafRange ?? '').match(/(\d+)\s*[-–]\s*(\d+)/);
    if (range) all.push({start: +range[1], end: +range[2]});
  }
  return all;
}
function leafNumbers(ranges: Array<{start:number; end:number}>): number[] {
  const out: number[] = []; const seen = new Set<number>();
  for (const r of ranges) for (let n = r.start; n <= r.end; n++) if (!seen.has(n)) { seen.add(n); out.push(n); }
  return out.sort((a,b)=>a-b);
}
function bookLeafNumbers(book: LeanDoc): number[] {
  const raw = rawObject(book.rawJson);
  const ranges = rangesFromBook(raw, {});
  return leafNumbers(ranges);
}

export async function assertNonFieldProfile(profile: LeanDoc) {
  if (!profile.legacyId) throw new BookIssueError('PROFILE_UNMAPPED', 'The selected Profile has no stable legacy identity.');
  const department = await departmentForProfile(profile);
  if (!department || !['office','other'].includes(department.category)) throw fail(409, 'NON_FIELD_NOT_ELIGIBLE', 'Non-Field Bills are available only for eligible Office/Other Department Profiles.');
  const hasIssued = await Book.exists({issuedToLegacyId: profile.legacyId, status: {$regex: /^(issued|partial)$/i}});
  if (profile.status === 'Archive' && !hasIssued) throw fail(409, 'PROFILE_ARCHIVED', 'Archived Office Profile has no issued physical books to settle.');
  return department;
}

export async function eligibleOfficeProfiles(search: string, policy?: {can: (nodeId: 'transactions.bills', operation: 'view' | 'operate', record?: {profileId?: string; departmentId?: string}) => boolean}) {
  const needle = search.trim();
  const filter = needle ? {name: {$regex: needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i'}} : {};
  const rows = [];
  let skip = 0;
  while (rows.length < 100) {
    const profiles = await Profile.find(filter).sort({name: 1, _id: 1}).skip(skip).limit(100).lean() as LeanDoc[];
    if (!profiles.length) break;
    skip += profiles.length;
    for (const profile of profiles) {
      const department = await departmentForProfile(profile);
      if (department?.category !== 'office') continue;
      const record = {profileId: String(profile.legacyId ?? profile._id), departmentId: department.id};
      if (policy && !policy.can('transactions.bills', 'view', record)) continue;
      const issuedBooks = await Book.countDocuments({issuedToLegacyId: profile.legacyId, status: {$regex: /^(issued|partial)$/i}});
      if (profile.status === 'Archive' && !issuedBooks) continue;
      rows.push({id: String(profile._id), legacyId: profile.legacyId ?? null, name: profile.name, mobile: profile.mobile, status: profile.status,
        department, issuedBooks});
      if (rows.length >= 100) break;
    }
  }
  return rows;
}

export async function nonFieldWorkbench(profile: LeanDoc) {
  const department = await assertNonFieldProfile(profile);
  const [books, issues, bills, drafts] = await Promise.all([
    Book.find({issuedToLegacyId: profile.legacyId, status: {$regex: /^(issued|partial)$/i}}).lean() as Promise<LeanDoc[]>,
    BookIssue.find({profileLegacyId: profile.legacyId}).sort({issueDate: -1, _id: -1}).lean() as Promise<LeanDoc[]>,
    Bill.find({profileLegacyId: profile.legacyId, billType: {$regex: /^non\s*field$/i}}).sort({dateIso: -1, _id: -1}).limit(100).lean() as Promise<LeanDoc[]>,
    BillDraft.find({profileLegacyId: profile.legacyId, billType: 'Non Field'}).sort({updatedAt: -1, _id: -1}).limit(50).lean() as Promise<LeanDoc[]>,
  ]);
  const issueByBook = new Map<string, LeanDoc>();
  for (const issue of issues) for (const item of (issue.books ?? []) as LeanDoc[]) if (item.bookLegacyId) issueByBook.set(String(item.bookLegacyId), issue);
  return {
    profile: {id: String(profile._id), legacyId: profile.legacyId ?? null, name: profile.name, mobile: profile.mobile, status: profile.status},
    department,
    issuedBooks: books.map(book => {
      const raw = rawObject(book.rawJson);
      const issue = book.legacyId ? issueByBook.get(String(book.legacyId)) : undefined;
      const leafs = bookLeafNumbers(book);
      return {legacyId: book.legacyId, bookNo: book.bookNo ?? '', type: book.type ?? '', status: book.status ?? '', issueDate: book.issueDate ?? issue?.issueDate ?? null,
        serial: String(raw.serial ?? ''), code: String(raw.code ?? ''), leafRange: leafs.length ? `${leafs[0]}-${leafs[leafs.length-1]}` : '', leafCount: leafs.length};
    }).sort((a,b)=>`${a.type} ${a.bookNo}`.localeCompare(`${b.type} ${b.bookNo}`)),
    bills: bills.map(serializeBill),
    drafts: drafts.map(serializeDraft),
  };
}

function serializeBill(bill: LeanDoc) {
  const raw = rawObject(bill.rawJson);
  return {id: String(bill._id), legacyId: bill.legacyId ?? null, billNo: bill.billNo ?? '', date: bill.date ?? '', dateIso: bill.dateIso ?? null,
    billType: bill.billType ?? 'Non Field', status: bill.status ?? '', completionDate: bill.completionDate ?? null,
    note: String(raw.note ?? bill.summaryStored?.note ?? ''), summary: bill.summaryStored ?? raw.summary ?? {},
    lines: (bill.lines ?? []).map((line: LeanDoc) => ({bookLegacyId: line.bookLegacyId ?? '', number: line.number ?? '', type: line.type ?? '', serial: line.serial ?? '',
      status: line.status ?? '', amountStored: Number(line.amountStored ?? 0), leaves: Array.isArray(line.leaves) ? line.leaves : [],
      leafRanges: Array.isArray(line.leafRanges) ? line.leafRanges : [], stockStatus: line.stockStatus ?? '', lostReason: line.lostReason ?? '', lostDocument: line.lostDocument ?? null, issueDate: line.issueDate ?? null})),
  };
}
function serializeDraft(draft: LeanDoc) {
  return {id: String(draft._id), legacyId: draft.legacyId, billType: draft.billType, billNo: draft.billNo ?? '', date: draft.date ?? '', dateIso: draft.dateIso ?? null,
    note: draft.note ?? '', summary: draft.summaryStored ?? {}, version: draft.version ?? 0,
    lines: (draft.lines ?? []).map((line: LeanDoc) => ({itemKey: line.itemKey ?? line.bookLegacyId ?? '', bookLegacyId: line.bookLegacyId ?? '', number: line.number ?? '', type: line.type ?? '', serial: line.serial ?? '', status: line.status ?? '', amountStored: Number(line.amountStored ?? 0), leaves: Array.isArray(line.leaves) ? line.leaves : [], leafRanges: Array.isArray(line.leafRanges) ? line.leafRanges : [], lostReason: line.lostReason ?? '', lostDocument: line.lostDocument ?? null, issueDate: line.issueDate ?? null}))};
}

async function nextBillNo(session: ClientSession): Promise<string> {
  const seq = await Sequence.findOneAndUpdate({key: 'billNo'}, {$inc: {value: 1}}, {upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, session});
  let value = Number(seq?.value ?? 1);
  if (value <= 1) {
    const bills = await Bill.find({}, {billNo: 1}, {session}).lean() as Array<{billNo?: string}>;
    const max = bills.reduce((m, bill) => { const n = Number(String(bill.billNo ?? '').replace(/\D/g, '')); return Number.isFinite(n) ? Math.max(m, n) : m; }, 0);
    value = Math.max(value, max + 1);
    await Sequence.updateOne({key: 'billNo'}, {$max: {value}}, {session});
  }
  return String(value).padStart(4, '0');
}

type InputLine = {bookLegacyId: string; status: NonFieldLineStatus; amountPaise: number; leaves?: number[]; lostReason?: string; lostDocument?: unknown};

function normalizeInputLines(lines: InputLine[]) {
  if (!lines.length) throw new BookIssueError('NO_BOOKS', 'Select at least one issued book.');
  const seen = new Set<string>();
  return lines.map(line => {
    const bookLegacyId = String(line.bookLegacyId ?? '').trim();
    if (!bookLegacyId) throw new BookIssueError('INVALID_BOOK', 'Book selection is incomplete.');
    if (seen.has(bookLegacyId)) throw new BookIssueError('DUPLICATE_BOOK', 'A selected book appears more than once.');
    seen.add(bookLegacyId);
    const status = String(line.status ?? '').trim() as NonFieldLineStatus;
    if (!['Collected', 'Partial', 'Lost', 'Non Collected'].includes(status)) throw new BookIssueError('INVALID_STATUS', 'Select a valid collection status for each book.');
    const amountPaise = Math.round(Number(line.amountPaise ?? 0));
    if (!Number.isFinite(amountPaise) || amountPaise < 0) throw new BookIssueError('INVALID_AMOUNT', 'Enter a valid amount.');
    if (status === 'Non Collected' && amountPaise !== 0) throw new BookIssueError('INVALID_AMOUNT', 'Non Collected books must have zero amount.');
    if (status !== 'Non Collected' && amountPaise <= 0) throw new BookIssueError('INVALID_AMOUNT', 'Collected, Partial, and Lost books require a positive amount.');
    const leaves = Array.isArray(line.leaves) ? [...new Set(line.leaves.map(Number).filter(n => Number.isSafeInteger(n) && n > 0))].sort((a,b)=>a-b) : [];
    if (status === 'Partial' && !leaves.length) throw new BookIssueError('PARTIAL_LEAVES_REQUIRED', 'Select collected leaf numbers for a Partial book.');
    if (status !== 'Partial' && leaves.length) throw new BookIssueError('INVALID_LEAVES', 'Leaf numbers apply only to Partial books.');
    const lostReason = String(line.lostReason ?? '').trim().slice(0, 1000);
    if (status === 'Lost' && !lostReason) throw new BookIssueError('LOST_REASON_REQUIRED', 'Lost reason is required for a Lost book.');
    return {bookLegacyId, status, amountPaise, leaves, lostReason, lostDocument: status === 'Lost' ? (line.lostDocument ?? null) : null};
  });
}

export function normalizeNonFieldLines(lines: InputLine[]) { return normalizeInputLines(lines); }
export function summarizeNonFieldLines(lines: ReturnType<typeof normalizeInputLines>) { return summaryFor(lines); }

function summaryFor(lines: ReturnType<typeof normalizeInputLines>) {
  const totalPaise = lines.reduce((sum, line) => sum + line.amountPaise, 0);
  return {totalPaise, netPaise: totalPaise, commissionPaise: 0, allowancePaise: 0, previousAdvancePaise: 0, balancePaise: 0, cashReceiptPaise: 0, bankPaise: 0, newDebtPaise: 0, notes: 'Non-Field Bill: no Field commission, allowance, advance, or debt calculation applied.'};
}

function sameDraftRequest(draft: LeanDoc, input: {date: string; billNo?: string; note?: string}, lines: ReturnType<typeof normalizeInputLines>): boolean {
  return draft.date === input.date && String(draft.note ?? '') === String(input.note ?? '').trim()
    && String(draft.billNo ?? '') === String(input.billNo ?? '')
    && JSON.stringify(rawObject(draft.rawJson).lines) === JSON.stringify(lines);
}

export async function saveNonFieldDraft(profile: LeanDoc, input: {operationId?: string; date: string; billNo?: string; note?: string; lines: InputLine[]; draftId?: string; expectedVersion?: number}, actorId: unknown) {
  const department = await assertNonFieldProfile(profile);
  if (!validIsoDate(input.date)) throw fail(400, 'INVALID_DATE', 'Enter a valid Bill date (YYYY-MM-DD).');
  const lines = normalizeInputLines(input.lines);
  const sum = summaryFor(lines);
  if (input.draftId && input.expectedVersion === undefined) throw fail(400, 'VERSION_REQUIRED', 'The draft version is required when editing a pending Bill.');
  const existing = input.draftId ? await BillDraft.findById(input.draftId).lean() as LeanDoc | null
    : (input.operationId ? await BillDraft.findOne({$or: [{operationId: input.operationId}, {operationIds: input.operationId}]}).lean() as LeanDoc | null : null);
  if (input.draftId && !existing) throw fail(404, 'NOT_FOUND', 'Pending draft was not found.');
  if (existing && (String(existing.profileId) !== String(profile._id) || existing.billType !== 'Non Field')) throw fail(409, 'DRAFT_CONFLICT', 'Pending draft does not belong to this Office Profile.');
  if (existing && input.operationId && (input.operationId === existing.operationId || (existing.operationIds ?? []).includes(input.operationId))) {
    if (!sameDraftRequest(existing, input, lines)) throw fail(409, 'IDEMPOTENCY_CONFLICT', 'Operation ID was already used for a different pending Bill.');
    return {created: false, draft: serializeDraft(existing), department};
  }
  if (input.draftId && input.expectedVersion !== existing?.version) throw fail(409, 'VERSION_CONFLICT', 'The pending Bill was changed by another request. Reload it before editing.');
  const legacyId = String(existing?.legacyId ?? `DRFT_${new Types.ObjectId().toHexString()}`);
  const actor = actorId && Types.ObjectId.isValid(String(actorId)) ? new Types.ObjectId(String(actorId)) : null;
  const doc = {
    legacyId, billType: 'Non Field', profileLegacyId: profile.legacyId, profileId: profile._id, departmentId: profile.departmentId ?? null,
    billNo: input.billNo ?? '', date: input.date, dateIso: input.date, note: String(input.note ?? '').trim().slice(0, 2000),
    lines: lines.map(line => ({itemKey: line.bookLegacyId, bookLegacyId: line.bookLegacyId, status: line.status,
      amountStored: line.amountPaise / 100, leaves: line.leaves, lostReason: line.lostReason, lostDocument: line.lostDocument})),
    summaryStored: sum, actorId: actor, operationId: existing?.operationId ?? input.operationId ?? undefined,
    rawJson: JSON.stringify({legacyId, billType: 'Non Field', date: input.date, lines, summary: sum, note: String(input.note ?? '').trim()}),
  };
  if (existing) {
    if (!input.draftId) {
      if (!sameDraftRequest(existing, input, lines))
        throw fail(409, 'IDEMPOTENCY_CONFLICT', 'Operation ID was already used for a different pending Bill.');
      return {created: false, draft: serializeDraft(existing), department};
    }
    const updated = await BillDraft.updateOne({_id: existing._id, profileId: profile._id, billType: 'Non Field', version: input.expectedVersion},
      {$set: doc as any, $inc: {version: 1}, ...(input.operationId ? {$addToSet: {operationIds: input.operationId}} : {})});
    if (!updated.matchedCount) throw fail(409, 'VERSION_CONFLICT', 'The pending Bill was changed by another request. Reload it before editing.');
    const after = await BillDraft.findById(existing._id).lean() as LeanDoc;
    return {created: false, draft: serializeDraft(after), department};
  }
  const createdDoc = await BillDraft.create({...doc, operationIds: input.operationId ? [input.operationId] : []} as any);
  const created = (createdDoc as any).toObject() as LeanDoc;
  return {created: true, draft: serializeDraft(created), department};
}

export async function deleteDraft(profile: LeanDoc, draftId: string) {
  await assertNonFieldProfile(profile);
  const deleted = await BillDraft.deleteOne({_id: draftId, profileId: profile._id, billType: 'Non Field'});
  if (!deleted.deletedCount) throw fail(404, 'NOT_FOUND', 'Pending draft was not found.');
  return {deleted: true};
}

function snapshotLine(book: LeanDoc, issue: LeanDoc | undefined, input: ReturnType<typeof normalizeInputLines>[number], item: LeanDoc | undefined) {
  const raw = rawObject(book.rawJson);
  const leaves = bookLeafNumbers(book);
  const previouslyCollected = new Set(Array.isArray(raw.collectedLeaves) ? raw.collectedLeaves.map(Number).filter(n => Number.isSafeInteger(n) && n > 0) : []);
  const picked = input.status === 'Collected' ? leaves.filter(n => !previouslyCollected.has(n)) : input.status === 'Partial' ? input.leaves : [];
  if (input.status === 'Partial') {
    const allowed = new Set(leaves);
    if (!leaves.length || input.leaves.some(n => !allowed.has(n))) throw new BookIssueError('INVALID_LEAVES', `Selected leaf numbers do not belong to Book ${book.bookNo || book.legacyId}.`);
  }
  if (picked.some(n => previouslyCollected.has(n))) throw new BookIssueError('DUPLICATE_LEAVES', `Book ${book.bookNo || book.legacyId} already contains collected leaf numbers.`);
  const collectedLeaves = [...new Set(picked)].sort((a,b)=>a-b);
  const allCollectedLeaves = [...new Set([...previouslyCollected, ...collectedLeaves])].sort((a,b)=>a-b);
  const remainingLeaves = leaves.filter(n => !allCollectedLeaves.includes(n));
  const stockStatus = input.status === 'Lost' ? 'Lost' : input.status === 'Non Collected' ? String(book.status ?? 'Issued') : (leaves.length && remainingLeaves.length === 0 ? 'Collected' : (remainingLeaves.length > 0 && (collectedLeaves.length || lower(book.status) === 'partial' || lower(book.status) === 'partially collected') ? 'Partial' : 'Collected'));
  return {
    itemKey: String(item?.itemKey || book.legacyId), bookLegacyId: String(book.legacyId), number: String(book.bookNo ?? raw.number ?? ''),
    type: String(book.type ?? raw.type ?? ''), serial: String(raw.serial ?? ''), status: input.status, amountPaise: input.amountPaise,
    leaves: collectedLeaves, allCollectedLeaves, leafRanges: rangesFromBook(raw, {}), stockStatus,
    lostReason: input.lostReason || '', lostDocument: input.lostDocument ?? null,
    issueDate: book.issueDate ?? issue?.issueDate ?? item?.issueDate ?? null,
    issueId: issue?._id ? String(issue._id) : null, issueLegacyId: issue?.legacyId ?? null,
    deadlineDate: item?.deadlineDate ?? null, group: item?.group ?? null, period: item?.period ?? null,
  };
}

function sameBillRequest(bill: LeanDoc, profile: LeanDoc, input: {date: string; billNo?: string; note?: string}, lines: ReturnType<typeof normalizeInputLines>): boolean {
  const raw = rawObject(bill.rawJson);
  if (bill.billType !== 'Non Field' || bill.profileLegacyId !== profile.legacyId || bill.date !== input.date
    || (input.billNo && String(bill.billNo) !== input.billNo.trim()) || String(raw.note ?? '') !== String(input.note ?? '').trim()) return false;
  const saved = Array.isArray(raw.lines) ? raw.lines as Array<Record<string, unknown>> : [];
  const keys = (items: Array<{bookLegacyId: string; status: string; amountPaise: number; leaves: number[]; lostReason: string}>) =>
    items.map(item => JSON.stringify([item.bookLegacyId, item.status, item.amountPaise, item.status === 'Partial' ? item.leaves : [], item.lostReason])).sort();
  return JSON.stringify(keys(saved as Array<{bookLegacyId: string; status: string; amountPaise: number; leaves: number[]; lostReason: string}>)) === JSON.stringify(keys(lines));
}

export async function createNonFieldBill(profile: LeanDoc, input: {operationId: string; date: string; billNo?: string; note?: string; lines: InputLine[]; draftId?: string}, actorId: unknown) {
  const department = await assertNonFieldProfile(profile);
  if (!validIsoDate(input.date)) throw fail(400, 'INVALID_DATE', 'Enter a valid Bill date (YYYY-MM-DD).');
  const normalized = normalizeInputLines(input.lines);
  const mongoose = (await import('mongoose')).default;
  const session = await mongoose.startSession();
  let result: {created: boolean; bill: ReturnType<typeof serializeBill>} | undefined;
  try {
    await session.withTransaction(async () => {
      const existing = await Bill.findOne({operationId: input.operationId}).session(session).lean() as LeanDoc | null;
      if (existing) {
        if (!sameBillRequest(existing, profile, input, normalized)) throw fail(409, 'IDEMPOTENCY_CONFLICT', 'Operation ID was already used for a different Bill.');
        result = {created: false, bill: serializeBill(existing)}; return;
      }
      const current = await Profile.findById(profile._id).session(session).lean() as LeanDoc | null;
      if (!current) throw fail(404, 'NOT_FOUND', 'Profile not found.');
      const department = await assertNonFieldProfile(current);
      if (input.draftId && !await BillDraft.exists({_id: input.draftId, profileId: current._id, billType: 'Non Field'}).session(session))
        throw fail(409, 'DRAFT_NOT_FOUND', 'Pending Bill was not found for this Office Profile.');
      const ids = normalized.map(line => line.bookLegacyId);
      const books = await Book.find({legacyId: {$in: ids}}).session(session);
      if (books.length !== ids.length) throw fail(409, 'BOOK_NOT_FOUND', 'One or more selected physical books were not found.');
      const byId = new Map(books.map(book => [book.legacyId, book]));
      const issues = await BookIssue.find({profileLegacyId: current.legacyId}).session(session).lean() as LeanDoc[];
      const issueByBook = new Map<string, {issue: LeanDoc; item: LeanDoc}>();
      for (const issue of issues) for (const item of (issue.books ?? []) as LeanDoc[]) if (item.bookLegacyId) issueByBook.set(String(item.bookLegacyId), {issue, item});
      const snapshots = normalized.map(line => {
        const book = byId.get(line.bookLegacyId)!;
        if (String(book.issuedToLegacyId ?? '') !== String(current.legacyId)) throw fail(409, 'BOOK_NOT_ISSUED', `Book ${book.bookNo || book.legacyId} is not currently issued to this Profile.`);
        if (!['issued', 'partial'].includes(lower(book.status))) throw fail(409, 'BOOK_NOT_AVAILABLE', `Book ${book.bookNo || book.legacyId} is not available for Non-Field Bill.`);
        const ref = issueByBook.get(line.bookLegacyId);
        return snapshotLine(book as unknown as LeanDoc, ref?.issue, line, ref?.item);
      });
      const allNonCollected = snapshots.every(line => line.status === 'Non Collected');
      if (allNonCollected) throw fail(409, 'USE_RETURN_ONLY', 'All books are Non Collected. Use Return Non Collected Books instead of creating a Non-Field Bill.');
      if (snapshots.some(line => line.status !== 'Non Collected' && !line.issueId))
        throw fail(409, 'BOOK_ISSUE_NOT_FOUND', 'An issued Book has no matching Issue history. Reconcile its issue before creating a Bill.');
      const billNo = (input.billNo || '').trim() || await nextBillNo(session);
      const sum = { ...summaryFor(normalized), note: String(input.note ?? '').trim() };
      const billLegacyId = `BILL_${new Types.ObjectId().toHexString()}`;
      const bill = (await Bill.create([{legacyId: billLegacyId, profileLegacyId: current.legacyId, profileId: current._id,
        billNo, date: input.date, dateIso: input.date, billType: 'Non Field', status: 'Completed', operationId: input.operationId,
        completionDate: input.date, archived: false, periods: [], period: null,
        lines: snapshots.map(line => ({bookLegacyId: line.bookLegacyId, number: line.number, type: line.type, serial: line.serial, status: line.status, amountStored: line.amountPaise / 100, leaves: line.leaves, leafRanges: line.leafRanges, stockStatus: line.stockStatus, lostReason: line.lostReason, lostDocument: line.lostDocument, issueDate: line.issueDate})),
        summaryStored: sum, rawJson: JSON.stringify({legacyId: billLegacyId, billType: 'Non Field', billNo, date: input.date, lines: snapshots, summary: sum, note: sum.note})}], {session}))[0];
      for (const line of snapshots) {
        if (line.status === 'Non Collected') continue;
        const book = byId.get(line.bookLegacyId)!;
        const raw = rawObject(book.rawJson);
        const update = line.stockStatus === 'Lost'
          ? {$set: {status: 'Lost', issuedToLegacyId: current.legacyId, profileLegacyId: current.legacyId, rawJson: JSON.stringify({...raw, collectedLeaves: line.allCollectedLeaves, lostReason: line.lostReason ?? '', lastNonFieldBillId: String(billLegacyId)})}}
          : line.stockStatus === 'Partial'
            ? {$set: {status: 'Partial', rawJson: JSON.stringify({...raw, collectedLeaves: line.allCollectedLeaves, lastNonFieldBillId: String(billLegacyId)})}}
            : {$set: {status: line.stockStatus, issuedToLegacyId: null, profileLegacyId: null, issueDate: null, group: null, rawJson: JSON.stringify({...raw, collectedLeaves: []})}};
        const updated = await Book.updateOne({legacyId: line.bookLegacyId, issuedToLegacyId: current.legacyId}, update, {session});
        if (!updated.matchedCount) throw fail(409, 'BOOK_CHANGED', `Book ${line.number || line.bookLegacyId} changed during bill save.`);
        if (department.category === 'other' && line.stockStatus !== 'Partial') {
          await applyOtherReturn(String(current.legacyId), [{type: line.type, bookLegacyId: line.bookLegacyId, itemKey: line.itemKey}], session);
        }
      }
      // Create BookReturn records grouped by issue for selected non-noncollected books so return history exists.
      const byIssue = new Map<string, typeof snapshots>();
      for (const line of snapshots) { if (line.status === 'Non Collected') continue; const key = line.issueId || 'no-issue'; byIssue.set(key, [...(byIssue.get(key) ?? []), line]); }
      for (const [key, group] of byIssue.entries()) {
        const sample = group[0];
        if (!sample.issueId || !Types.ObjectId.isValid(sample.issueId)) throw fail(409, 'BOOK_ISSUE_NOT_FOUND', 'A selected Book has no matching Issue history.');
        const returnLegacyId = `BR_${new Types.ObjectId().toHexString()}`;
        await BookReturn.create([{legacyId: returnLegacyId, operationId: `${input.operationId}:${key}`, profileLegacyId: current.legacyId, profileId: current._id,
          issueId: new Types.ObjectId(sample.issueId),
          issueLegacyId: sample.issueLegacyId || key, billId: bill._id, billLegacyId, status: 'Completed', date: input.date, completionDate: input.date,
          operatorId: actorId && Types.ObjectId.isValid(String(actorId)) ? new Types.ObjectId(String(actorId)) : null, items: group.map(line => ({itemKey: line.itemKey, bookLegacyId: line.bookLegacyId, number: line.number, type: line.type, serial: line.serial, group: line.group ?? null, period: line.period ?? null, issueDate: line.issueDate ?? '', deadlineDate: line.deadlineDate ?? null})),
          rawJson: JSON.stringify({legacyId: returnLegacyId, billType: 'Non Field', billLegacyId, items: group})} as any], {session});
      }
      if (input.draftId) await BillDraft.deleteOne({_id: input.draftId, profileId: current._id}, {session});
      result = {created: true, bill: serializeBill(bill.toObject() as LeanDoc)};
    });
    return result!;
  } finally { await session.endSession(); }
}

function escapeRegex(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

export async function returnNonCollected(profile: LeanDoc, input: {operationId: string; date: string; bookLegacyIds: string[]}, actorId: unknown) {
  await assertNonFieldProfile(profile);
  if (!validIsoDate(input.date)) throw fail(400, 'INVALID_DATE', 'Enter a valid return date (YYYY-MM-DD).');
  if (!input.bookLegacyIds.length) throw fail(400, 'NO_BOOKS', 'Select Non Collected books to return.');
  const mongoose = (await import('mongoose')).default;
  const session = await mongoose.startSession();
  let result: {created: boolean; count: number} | undefined;
  try {
    await session.withTransaction(async () => {
      const op = String(input.operationId);
      const ids = [...new Set(input.bookLegacyIds.map(String))];
      const existing = await BookReturn.find({$or: [{operationId: op}, {operationId: {$regex: `^${escapeRegex(op)}:`}}]}).session(session).lean() as LeanDoc[];
      if (existing.length) {
        const returnedIds = existing.flatMap(row => (row.items ?? []).map((item: LeanDoc) => String(item.bookLegacyId)));
        if (existing.some(row => row.status !== 'Completed' || row.profileLegacyId !== profile.legacyId || row.date !== input.date
          || rawObject(row.rawJson).kind !== 'NonFieldNoCollectionReturn')
          || JSON.stringify(returnedIds.sort()) !== JSON.stringify([...ids].sort()))
          throw fail(409, 'IDEMPOTENCY_CONFLICT', 'Operation ID was already used for a different Book Return.');
        result = {created: false, count: returnedIds.length};
        return;
      }
      const books = await Book.find({legacyId: {$in: ids}}).session(session);
      if (books.length !== ids.length) throw fail(409, 'BOOK_NOT_FOUND', 'One or more selected books were not found.');
      const issues = await BookIssue.find({profileLegacyId: profile.legacyId}).session(session).lean() as LeanDoc[];
      const issueByBook = new Map<string, {issue: LeanDoc; item: LeanDoc}>();
      for (const issue of issues) for (const item of (issue.books ?? []) as LeanDoc[]) if (item.bookLegacyId) issueByBook.set(String(item.bookLegacyId), {issue, item});
      const byIssue = new Map<string, any[]>();
      for (const book of books) {
        if (String(book.issuedToLegacyId ?? '') !== String(profile.legacyId)) throw fail(409, 'BOOK_NOT_ISSUED', `Book ${book.bookNo || book.legacyId} is not currently issued to this Profile.`);
        if (!['issued', 'partial'].includes(lower(book.status))) throw fail(409, 'BOOK_NOT_AVAILABLE', `Book ${book.bookNo || book.legacyId} is not currently issued.`);
        const ref = issueByBook.get(String(book.legacyId));
        const item = {itemKey: String(ref?.item?.itemKey || book.legacyId), bookLegacyId: String(book.legacyId), number: String(book.bookNo ?? ''), type: String(book.type ?? ''), serial: String(rawObject(book.rawJson).serial ?? ''), group: ref?.item?.group ?? null, period: ref?.item?.period ?? null, issueDate: book.issueDate ?? ref?.issue?.issueDate ?? '', deadlineDate: ref?.item?.deadlineDate ?? null};
        if (!ref?.issue?._id || !Types.ObjectId.isValid(String(ref.issue._id)))
          throw fail(409, 'BOOK_ISSUE_NOT_FOUND', `Book ${book.bookNo || book.legacyId} has no matching Issue history.`);
        const key = String(ref.issue._id);
        byIssue.set(key, [...(byIssue.get(key) ?? []), {item, book, issue: ref?.issue}]);
      }
      for (const [key, group] of byIssue.entries()) {
        const issueId = new Types.ObjectId(key);
        const issueLegacyId = group[0].issue?.legacyId ?? key;
        const legacyId = `BR_${new Types.ObjectId().toHexString()}`;
        await BookReturn.create([{legacyId, operationId: `${op}:${key}`, profileLegacyId: profile.legacyId, profileId: profile._id,
          issueId, issueLegacyId, status: 'Completed', date: input.date, completionDate: input.date, operatorId: actorId && Types.ObjectId.isValid(String(actorId)) ? new Types.ObjectId(String(actorId)) : null,
          items: group.map((g:any) => g.item), rawJson: JSON.stringify({legacyId, kind: 'NonFieldNoCollectionReturn', date: input.date, items: group.map((g:any)=>g.item)})} as any], {session});
        for (const g of group) {
          const nextStatus = ['partial', 'partially collected'].includes(String(g.book.status ?? '').toLowerCase()) ? 'Partial' : 'Available';
        const updated = await Book.updateOne({legacyId: g.book.legacyId, issuedToLegacyId: profile.legacyId}, {$set: {status: nextStatus, issuedToLegacyId: null, profileLegacyId: null, issueDate: null, group: null}}, {session});
        if (!updated.matchedCount) throw fail(409, 'BOOK_CHANGED', `Book ${g.book.bookNo || g.book.legacyId} changed during return.`);
        }
      }
      result = {created: true, count: ids.length};
    });
    return result!;
  } finally { await session.endSession(); }
}
