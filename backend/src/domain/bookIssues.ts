import {addDays, validIsoDate} from './dates.js';

export const BOOK_ISSUE_RULE_VERSION = 1;
export const PERIOD_DUE_DAYS = {1: 40, 2: 70} as const;
export type IssueKind = 'Normal' | 'Urgent';
export type IssuePeriod = 1 | 2;

export interface IssueBookInput {
  bookLegacyId: string;
  number?: string;
  type?: string;
  serial?: string;
  code?: string;
  requestedGroup?: string | null;
}

export interface IssueBookSnapshot {
  itemKey: string;
  bookLegacyId: string;
  number: string;
  type: string;
  status: string;
  serial: string;
  code: string;
  group: 'G1' | 'G2';
  period: IssuePeriod;
  periodSource: 'saved';
  deadlineDate: string;
}

export class BookIssueError extends Error {
  code: string;
  details: unknown;
  constructor(code: string, message: string, details: unknown = null) {
    super(message);
    this.name = 'BookIssueError';
    this.code = code;
    this.details = details;
  }
}

export function normalizePeriods(value: unknown): IssuePeriod[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(Number).filter((item): item is IssuePeriod => item === 1 || item === 2))].sort();
}

export function periodForGroup(group: string): IssuePeriod | null {
  const normalized = String(group ?? '').trim().toUpperCase();
  if (normalized === 'G1') return 1;
  if (normalized === 'G2') return 2;
  return null;
}

export function groupForPeriod(period: IssuePeriod): 'G1' | 'G2' {
  return period === 1 ? 'G1' : 'G2';
}

export function dueDaysForPeriod(period: IssuePeriod): number {
  return PERIOD_DUE_DAYS[period];
}

export function deadlineForIssue(issueDate: string, period: IssuePeriod): string {
  if (!validIsoDate(issueDate)) throw new BookIssueError('INVALID_DATE', 'Use a valid YYYY-MM-DD Issue Date.');
  return addDays(issueDate, dueDaysForPeriod(period));
}

export function allowedGroups(periods: unknown): Array<'G1' | 'G2'> {
  return normalizePeriods(periods).map(groupForPeriod);
}

export function defaultGroup(periods: unknown): 'G1' | 'G2' | null {
  const normalized = normalizePeriods(periods);
  if (!normalized.length) return null;
  return normalized.includes(1) ? 'G1' : 'G2';
}

export function resolveGroup(periods: unknown, requestedGroup?: string | null): 'G1' | 'G2' {
  const available = normalizePeriods(periods);
  if (!available.length) throw new BookIssueError('PERIOD_NOT_CONFIGURED', 'Configure Period One or Period Two for this Profile before Book Issue.');
  const fallback = defaultGroup(available)!;
  if (requestedGroup === undefined || requestedGroup === null || requestedGroup === '') return fallback;
  const normalized = String(requestedGroup).trim().toUpperCase();
  if (normalized !== 'G1' && normalized !== 'G2') throw new BookIssueError('INVALID_GROUP', 'Select Group One or Group Two.');
  const period = periodForGroup(normalized);
  if (!period || !available.includes(period)) throw new BookIssueError('GROUP_NOT_APPLICABLE', `${normalized} is not applicable to this Profile's configured Periods.`);
  return normalized;
}

export function buildIssueSnapshots(issueDate: string, periods: unknown, books: IssueBookInput[], itemKeyPrefix = ''): IssueBookSnapshot[] {
  if (!validIsoDate(issueDate)) throw new BookIssueError('INVALID_DATE', 'Use a valid YYYY-MM-DD Issue Date.');
  if (!books.length) throw new BookIssueError('NO_BOOKS', 'Select at least one physical book to issue.');
  const seen = new Set<string>();
  const normalizedPeriods = normalizePeriods(periods);
  if (!normalizedPeriods.length) throw new BookIssueError('PERIOD_NOT_CONFIGURED', 'Configure Period One or Period Two for this Profile before Book Issue.');
  return books.map(book => {
    const bookLegacyId = String(book.bookLegacyId ?? '').trim();
    if (!bookLegacyId) throw new BookIssueError('BOOK_ID_MISSING', 'Every selected book needs a stable Book ID.');
    if (seen.has(bookLegacyId)) throw new BookIssueError('DUPLICATE_BOOK', `Book ${bookLegacyId} was selected more than once.`, {bookLegacyId});
    seen.add(bookLegacyId);
    const group = resolveGroup(normalizedPeriods, book.requestedGroup);
    const period = periodForGroup(group)!;
    return {
      itemKey: itemKeyPrefix ? `${itemKeyPrefix}:${bookLegacyId}` : bookLegacyId,
      bookLegacyId,
      number: String(book.number ?? ''),
      type: String(book.type ?? ''),
      status: 'Issued',
      serial: String(book.serial ?? ''),
      code: String(book.code ?? ''),
      group,
      period,
      periodSource: 'saved',
      deadlineDate: deadlineForIssue(issueDate, period),
    };
  });
}

export interface OutstandingBook {
  issueId: string;
  issueLegacyId: string;
  issueKind: string;
  issueDate: string;
  itemKey: string;
  bookLegacyId: string;
  number: string;
  type: string;
  serial: string;
  group: string | null;
  period: number | null;
  periodSource: string;
  deadlineDate: string | null;
  source: 'Book Issue' | 'Physical Book';
}

export function normalIssueBlock(outstanding: OutstandingBook[]): {blocked: boolean; code: string | null; message: string; outstanding: OutstandingBook[]} {
  if (!outstanding.length) return {blocked: false, code: null, message: '', outstanding};
  const labels = outstanding.slice(0, 5).map(book => `${book.number || book.bookLegacyId || book.itemKey} (${book.type || 'Book'})`);
  const more = outstanding.length > labels.length ? ` and ${outstanding.length - labels.length} more` : '';
  return {
    blocked: true,
    code: 'OUTSTANDING_BOOKS',
    message: `Return all previously issued physical books before a new normal Book Issue. Outstanding: ${labels.join(', ')}${more}.`,
    outstanding,
  };
}

export function isReturnedBookStatus(status: unknown): boolean {
  const value = String(status ?? '').trim().toLowerCase();
  return ['returned', 'collected', 'available'].includes(value);
}

export function isOutstandingBookStatus(status: unknown): boolean {
  const value = String(status ?? '').trim().toLowerCase();
  return ['issued', 'partial'].includes(value);
}

export type OverdueState = 'timely' | 'overdue' | 'unresolved';

export function overdueState(deadlineDate: string | null | undefined, actualDate: string | null | undefined): OverdueState {
  if (!deadlineDate || !validIsoDate(deadlineDate) || !actualDate || !validIsoDate(actualDate)) return 'unresolved';
  return actualDate > deadlineDate ? 'overdue' : 'timely';
}

export function isTimelyOnDeadline(returnDate: string, deadlineDate: string): boolean {
  if (!validIsoDate(returnDate) || !validIsoDate(deadlineDate)) throw new BookIssueError('INVALID_DATE', 'Use valid YYYY-MM-DD dates.');
  return returnDate <= deadlineDate;
}

export function deriveIssueStatus(total: number, returned: number): 'Issued' | 'Partial' | 'Returned' {
  if (returned <= 0) return 'Issued';
  return returned >= total ? 'Returned' : 'Partial';
}

export function validateReturnSelection(items: Array<{itemKey: string; bookLegacyId?: string}>, alreadyReturnedKeys: Iterable<string>, selectedKeys: string[]): string[] {
  if (!selectedKeys.length) throw new BookIssueError('NO_BOOKS', 'Select at least one book to return.');
  if (new Set(selectedKeys).size !== selectedKeys.length) throw new BookIssueError('DUPLICATE_BOOK', 'A book may be selected only once in a Return.');
  const byKey = new Map(items.map(item => [item.itemKey, item]));
  const returned = new Set(Array.from(alreadyReturnedKeys, String));
  return selectedKeys.map(key => {
    const item = byKey.get(key);
    if (!item) throw new BookIssueError('WRONG_ISSUE', 'A selected book does not belong to the chosen Book Issue record.');
    if (returned.has(key)) throw new BookIssueError('ALREADY_RETURNED', `Book ${item.bookLegacyId || item.itemKey} was already returned against this Issue.`);
    return key;
  });
}

export function overdueBookInfo(book: {deadlineDate: string | null; returned?: boolean; returnDate?: string | null; asOf: string}): {state: OverdueState; returned: boolean; daysOverdue: number | null} {
  const date = book.returned ? book.returnDate ?? null : book.asOf;
  const state = overdueState(book.deadlineDate, date);
  let daysOverdue: number | null = null;
  if (state === 'overdue' && book.deadlineDate && date) daysOverdue = Math.max(0, Math.round((Date.parse(date) - Date.parse(book.deadlineDate)) / 86400000));
  return {state, returned: !!book.returned, daysOverdue};
}
