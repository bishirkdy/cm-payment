import {Types} from 'mongoose';
import {Bill, Book, BookIssue, BookReturn, PermissionLetter, Profile, UrgentIssueAuthorization} from '../models.js';
import {addDays, todayIso, validIsoDate} from '../domain/dates.js';
import {
  BookIssueError, deriveIssueStatus, isOutstandingBookStatus, isReturnedBookStatus, normalIssueBlock, overdueBookInfo,
  overdueState, type IssueKind, type OutstandingBook, type OverdueState,
} from '../domain/bookIssues.js';
import {departmentForProfile, profileSummary, type LeanDoc} from '../part02/views.js';

const APPLICABLE_CATEGORIES = new Set(['field-executive', 'pro', 'office', 'other']);
const RETURNED_STOCK_STATUSES = new Set(['returned', 'collected', 'available']);

function lower(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

function itemKeyFor(issue: LeanDoc, item: LeanDoc, index: number): string {
  return String(item.itemKey || item.bookLegacyId || `${issue.legacyId ?? String(issue._id)}:${index}`);
}

function parseRaw(value: unknown): Record<string, unknown> {
  if (typeof value !== 'string' || !value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch { return {}; }
}

function isReturnedForEligibility(book: LeanDoc | undefined, item: LeanDoc, completedReturn: {returnDate: string} | undefined): boolean {
  if (completedReturn) return true;
  if (isReturnedBookStatus(item.status)) return true;
  if (!book) return false;
  const status = lower(book.status);
  if (RETURNED_STOCK_STATUSES.has(status) || status === 'pending receive') return true;
  if (isOutstandingBookStatus(book.status)) return false;
  return isReturnedBookStatus(book.status);
}

function deadlineFromSaved(issueDate: unknown, period: unknown, periodSource: unknown, storedDeadline: unknown): string | null {
  if (typeof storedDeadline === 'string' && validIsoDate(storedDeadline)) return storedDeadline;
  if (periodSource !== 'saved') return null;
  if ((period !== 1 && period !== 2) || typeof issueDate !== 'string' || !validIsoDate(issueDate)) return null;
  return addDays(issueDate, period === 1 ? 40 : 70);
}

function overdueFields(deadlineDate: string | null, returned: boolean, returnDate: string | null, asOf: string) {
  const state: OverdueState = overdueState(deadlineDate, returned ? returnDate : asOf);
  const info = overdueBookInfo({deadlineDate, returned, returnDate, asOf});
  return {deadlineDate, returned, returnDate, overdueState: state, daysOverdue: info.daysOverdue,
    overdue: state === 'overdue', timelyReturned: returned && state === 'timely', overdueReturned: returned && state === 'overdue'};
}

async function readProfileBookData(profile: LeanDoc) {
  const [issues, books, returns, bills, auths] = await Promise.all([
    BookIssue.find({profileLegacyId: profile.legacyId}).sort({issueDate: 1, _id: 1}).lean(),
    Book.find({}).lean(),
    BookReturn.find({profileLegacyId: profile.legacyId}).sort({date: 1, _id: 1}).lean(),
    Bill.find({profileLegacyId: profile.legacyId}).sort({dateIso: -1, _id: -1}).lean(),
    UrgentIssueAuthorization.find({profileLegacyId: profile.legacyId}).sort({date: -1, _id: -1}).lean(),
  ]);
  return {issues, books, returns, bills, auths};
}

function completedReturnsByItem(returns: LeanDoc[], booksById: Map<string, LeanDoc>): Map<string, {returnDate: string; returnLegacyId?: string}> {
  const map = new Map<string, {returnDate: string; returnLegacyId?: string}>();
  for (const entry of returns) {
    if (entry.status !== 'Completed') continue;
    const date = entry.completionDate ?? entry.date;
    const raw = parseRaw(entry.rawJson);
    const partialIds = raw.billType === 'Non Field' && Array.isArray(raw.items)
      ? new Set((raw.items as LeanDoc[]).filter(item => item.status === 'Partial').map(item => String(item.bookLegacyId))) : new Set<string>();
    for (const item of entry.items ?? []) {
      const book = item.bookLegacyId ? booksById.get(item.bookLegacyId) : undefined;
      if (partialIds.has(String(item.bookLegacyId)) && lower(book?.status) === 'partial' && book?.issuedToLegacyId === entry.profileLegacyId) continue;
      if (item.itemKey) map.set(item.itemKey, {returnDate: date, returnLegacyId: entry.legacyId});
    }
  }
  return map;
}

function pendingReturnKeys(returns: LeanDoc[]): Set<string> {
  const keys = new Set<string>();
  for (const entry of returns) {
    if (entry.status !== 'Pending') continue;
    for (const item of entry.items ?? []) if (item.itemKey) keys.add(item.itemKey);
  }
  return keys;
}

function issueRows(profile: LeanDoc, data: Awaited<ReturnType<typeof readProfileBookData>>, asOf: string) {
  const booksById = new Map(data.books.map(book => [book.legacyId, book]));
  const completedByKey = completedReturnsByItem(data.returns, booksById);
  const pendingByKey = pendingReturnKeys(data.returns);
  const allReturnedBookIds = new Set<string>();
  const rows = data.issues.map(issue => {
    const items = (issue.books ?? []).map((item, index) => {
      const itemKey = itemKeyFor(issue, item, index);
      const completed = completedByKey.get(itemKey);
      const book = item.bookLegacyId ? booksById.get(item.bookLegacyId) : undefined;
      const returned = isReturnedForEligibility(book, item, completed);
      if (returned && item.bookLegacyId) allReturnedBookIds.add(item.bookLegacyId);
      const returnDate = completed?.returnDate ?? null;
      const deadlineDate = deadlineFromSaved(issue.issueDate, item.period, item.periodSource, item.deadlineDate);
      return {
        itemKey, bookLegacyId: item.bookLegacyId ?? null, number: item.number ?? '', type: item.type ?? '',
        serial: item.serial ?? '', code: item.code ?? '', group: item.group ?? null, period: item.period ?? null,
        periodSource: item.periodSource ?? 'unresolved', deadlinePreserved: item.periodSource === 'saved' && !!deadlineDate,
        pendingReturn: !returned && pendingByKey.has(itemKey), ...overdueFields(deadlineDate, returned, returnDate, asOf),
      };
    });
    const returnedCount = items.filter(item => item.returned).length;
    return {
      id: String(issue._id), legacyId: issue.legacyId ?? null, operationId: issue.operationId ?? null,
      issueDate: issue.issueDate, issueKind: (issue.issueKind ?? 'Normal') as IssueKind, urgentReason: issue.urgentReason ?? null,
      operatorId: issue.operatorId ? String(issue.operatorId) : null, ruleVersion: issue.ruleVersion ?? null,
      departmentId: issue.departmentId ? String(issue.departmentId) : null,
      totalBooks: items.length, returnedBooks: returnedCount, outstandingBooks: items.length - returnedCount,
      status: deriveIssueStatus(items.length, returnedCount), items,
      overdueCount: items.filter(item => item.overdue).length,
    };
  });
  const seenOutstanding = new Set<string>();
  const seenReturned = new Set<string>();
  for (const row of rows) for (const item of row.items) {
    if (item.bookLegacyId) {
      if (item.returned) seenReturned.add(item.bookLegacyId);
      else seenOutstanding.add(item.bookLegacyId);
    }
  }
  const orphanBooks: OutstandingBook[] = [];
  for (const book of data.books) {
    if (book.issuedToLegacyId !== profile.legacyId) continue;
    if (!['issued', 'partial'].includes(lower(book.status))) continue;
    if (seenOutstanding.has(book.legacyId) || seenReturned.has(book.legacyId) || allReturnedBookIds.has(book.legacyId)) continue;
    const period = lower(book.group) === 'g2' ? 2 : lower(book.group) === 'g1' ? 1 : null;
    orphanBooks.push({
      issueId: `physical:${book.legacyId}`, issueLegacyId: `book:${book.legacyId}`, issueKind: 'Normal',
      issueDate: book.issueDate ?? '', itemKey: `book:${book.legacyId}`, bookLegacyId: book.legacyId,
      number: book.bookNo ?? '', type: book.type ?? '', serial: '', group: book.group ?? null, period,
      periodSource: 'saved', deadlineDate: deadlineFromSaved(book.issueDate, period, period ? 'saved' : 'unresolved', null),
      source: 'Physical Book',
    });
  }
  return {rows, orphanBooks, seenOutstanding};
}

export async function outstandingForProfile(profile: LeanDoc, asOf = todayIso()): Promise<OutstandingBook[]> {
  const data = await readProfileBookData(profile);
  const {rows, orphanBooks} = issueRows(profile, data, asOf);
  const outstanding: OutstandingBook[] = [];
  for (const row of rows) for (const item of row.items) {
    if (item.returned) continue;
    outstanding.push({
      issueId: row.id, issueLegacyId: row.legacyId ?? row.id, issueKind: row.issueKind, issueDate: row.issueDate,
      itemKey: item.itemKey, bookLegacyId: item.bookLegacyId ?? '', number: item.number, type: item.type,
      serial: item.serial, group: item.group, period: item.period as number | null, periodSource: item.periodSource,
      deadlineDate: item.deadlineDate, source: 'Book Issue',
    });
  }
  outstanding.push(...orphanBooks);
  return outstanding;
}

export async function validateIssueProfile(profile: LeanDoc, options?: {adminOnlyOffice?: boolean; actorIsAdmin?: boolean}) {
  if (!profile.legacyId) throw new BookIssueError('PROFILE_UNMAPPED', 'The selected Profile has no stable legacy identity.');
  const department = await departmentForProfile(profile);
  if (!department || !APPLICABLE_CATEGORIES.has(department.category)) {
    throw new BookIssueError('BOOK_ISSUE_NOT_APPLICABLE', 'Physical Book Issue applies only to Field Executive, PRO, and authorized Admin-issued Office Profiles. Other Department rules remain separately gated.');
  }
  if ((department.category === 'office' || department.category === 'other') && options?.adminOnlyOffice && !options.actorIsAdmin) {
    throw new BookIssueError('ADMIN_ONLY', 'Only an authorized Admin may issue or return physical books for this Profile.');
  }
  if (profile.status === 'Archive') throw new BookIssueError('PROFILE_ARCHIVED', 'Archived Profile cannot receive a Book Issue.');
  return department;
}

export async function workbenchForProfile(profile: LeanDoc, asOf = todayIso()) {
  if (!profile.legacyId) throw new BookIssueError('PROFILE_UNMAPPED', 'The selected Profile has no stable legacy identity.');
  const data = await readProfileBookData(profile);
  const department = await departmentForProfile(profile);
  const {rows, orphanBooks} = issueRows(profile, data, asOf);
  const outstanding = await outstandingForProfile(profile, asOf);
  const block = normalIssueBlock(outstanding);
  const applicable = !!department && APPLICABLE_CATEGORIES.has(department.category);
  const isOffice = department?.category === 'office';
  const periods = Array.isArray(profile.periods) ? profile.periods : [];
  const permissionLetter = profile._id
    ? await PermissionLetter.findOne({profileId: profile._id, status: 'Done', usedAt: null}).sort({doneAt: 1, _id: 1}).lean()
    : null;
  const permissionLetterAvailable = !!permissionLetter;
  const permissionBypass = block.blocked && permissionLetterAvailable;
  const billById = new Map(data.bills.map(bill => [String(bill._id), bill]));
  const returnRows = data.returns.map(entry => {
    const bill = entry.billId ? billById.get(String(entry.billId)) : undefined;
    const isFieldBill = String(bill?.billType ?? '').trim().toLowerCase() === 'field';
    return {
      id: String(entry._id), operationId: entry.operationId, status: entry.status, date: entry.date,
      completionDate: entry.completionDate ?? null, issueId: entry.issueId ? String(entry.issueId) : null,
      issueLegacyId: entry.issueLegacyId ?? null, billId: entry.billId ? String(entry.billId) : null,
      billNo: bill?.billNo ?? '', billDate: bill?.date ?? entry.date, billDateIso: bill?.dateIso ?? null,
      billStatus: bill?.status ?? (entry.status === 'Completed' ? 'Completed' : 'Pending'),
      billType: bill?.billType ?? (isFieldBill ? 'Field' : ''),
      items: (entry.items ?? []).map(item => ({itemKey: item.itemKey, bookLegacyId: item.bookLegacyId ?? null,
        number: item.number ?? '', type: item.type ?? '', serial: item.serial ?? '', group: item.group ?? null,
        period: item.period ?? null, deadlineDate: item.deadlineDate ?? null,
        overdueState: overdueState(item.deadlineDate ?? null, entry.status === 'Completed' ? entry.completionDate ?? entry.date : null)})),
    };
  });
  const availableBooks = data.books.filter(book => lower(book.status) === 'available' && !book.issuedToLegacyId).map(book => {
    const raw = parseRaw(book.rawJson);
    return {
      legacyId: book.legacyId, bookNo: book.bookNo || String(raw.number ?? raw.no ?? ''), type: book.type || String(raw.type ?? ''),
      status: book.status, serial: String(raw.serial ?? raw.serialNo ?? raw.bookSerial ?? ''), code: String(raw.code ?? ''),
    };
  }).sort((a, b) => `${a.type} ${a.bookNo} ${a.legacyId}`.localeCompare(`${b.type} ${b.bookNo} ${b.legacyId}`));
  const todayAuth = data.auths.find(auth => auth.date === asOf) ?? null;
  const histories = await Promise.all([
    BookReturn.find({profileLegacyId: profile.legacyId, status: 'Pending'}).sort({date: 1, _id: 1}).lean(),
  ]);
  return {
    asOf, profile: profileSummary(profile),
    department: department ? {id: department.id, name: department.name, category: department.category} : null,
    applicable, periods, period: profile.period ?? null,
    eligibility: {
      normalIssueAllowed: applicable && (isOffice ? true : ((!block.blocked || permissionBypass) && periods.length > 0)),
      blocked: isOffice ? false : (block.blocked && !permissionBypass), code: permissionBypass ? 'PERMISSION_LETTER' : block.code,
      reason: permissionBypass ? 'A confirmed Permission Letter is available for the Profile’s outstanding Debt; it will be consumed on successful Normal Issue.'
        : (isOffice ? 'Office physical books are issued only by an authorized Admin. Existing outstanding books do not block Admin issue.' : (block.message || (applicable ? '' : 'Book Issue is not configured for this Department in Part 03.'))),
      outstandingCount: outstanding.length, outstanding,
      permissionLetterAvailable, permissionLetterId: permissionLetter ? String(permissionLetter._id) : null,
    },
    urgent: {
      date: asOf, authorizedAt: todayAuth?.authorizedAt ? new Date(todayAuth.authorizedAt).toISOString() : null,
      usedAt: todayAuth?.usedAt ? new Date(todayAuth.usedAt).toISOString() : null, usedByIssueId: todayAuth?.usedByIssueId ? String(todayAuth.usedByIssueId) : null,
      authorizationId: todayAuth ? String(todayAuth._id) : null,
    },
    issues: rows, orphanOutstanding: orphanBooks,
    returns: returnRows, pendingReturns: returnRows.filter(entry => entry.status === 'Pending'), pendingBills: histories.length,
    availableBooks,
  };
}

export async function listProfilesForBookIssue(search: string) {
  const term = search.trim().toLowerCase();
  const profiles = await Profile.find({status: {$ne: 'Archive'}, ...(term ? {$or: [{name: {$regex: term, $options: 'i'}}, {mobile: {$regex: term, $options: 'i'}}, {legacyId: {$regex: term, $options: 'i'}}]} : {})})
    .sort({name: 1, _id: 1}).limit(50).lean();
  const departments = await Promise.all(profiles.map(profile => departmentForProfile(profile)));
  const results = await Promise.all(profiles.map(async (profile, index) => {
    const department = departments[index];
    const applicable = !!department && APPLICABLE_CATEGORIES.has(department.category);
    let outstandingCount = 0;
    if (applicable && profile.legacyId) {
      const outstanding = await outstandingForProfile(profile);
      outstandingCount = outstanding.length;
    }
    return {...profileSummary(profile), department: department ? {id: department.id, name: department.name, category: department.category} : null,
      applicable, outstandingCount, periodsConfigured: Array.isArray(profile.periods) && profile.periods.length > 0};
  }));
  return results;
}

export function isValidObjectId(value: string) {
  return /^[a-f\d]{24}$/i.test(value) && Types.ObjectId.isValid(value);
}
