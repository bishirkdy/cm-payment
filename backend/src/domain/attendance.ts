import {addDays, daysBetween, parseLegacyDate, validIsoDate} from './dates.js';

export interface AttendanceBillInput {
  legacyId: string;
  billNo: string;
  date: string;
  dateIso: string | null;
  billType: string;
  archived: boolean;
  status?: string | null;
  lines: Array<{group: string | null}>;
}

export interface AttendanceStockInput {
  kind: 'book' | 'box';
  legacyId: string;
  number: string;
  status: string;
  issuedToLegacyId: string | null;
  issueDate: string | null;
  group: string | null;
}

export interface PendingAttendanceRow {
  kind: 'book' | 'box';
  legacyId: string;
  number: string;
  issueDate: string | null;
  dueDate: string | null;
  leftDays: number | null;
  overdueDays: number | null;
  text: string;
}

export interface AttendanceDateRow {
  date: string;
  billNo: string;
  billId: string;
  otherBills: Array<{date: string; billNo: string; billId: string}>;
}

export interface AttendancePeriodReport {
  period: 1 | 2;
  attended: boolean;
  latest: AttendanceDateRow | null;
  rows: AttendanceDateRow[];
  pending: PendingAttendanceRow[];
  pendingSummary: string;
}

function legacyBillIdNumber(legacyId: string): number {
  return Number(legacyId.replace(/^BL_/, '')) || 0;
}

function isArchivedStatus(status: string | null | undefined): boolean {
  return ['archived', 'cancelled', 'canceled', 'pending'].includes(String(status ?? '').toLowerCase());
}

export function activeFieldBills(bills: AttendanceBillInput[], archivedBillIds: Iterable<string> = []): AttendanceBillInput[] {
  const archived = new Set(Array.from(archivedBillIds, String));
  const seen = new Set<string>();
  return bills.filter(bill => {
    if (archived.has(String(bill.legacyId)) || bill.archived || isArchivedStatus(bill.status)) return false;
    if ((bill.billType || 'Field') !== 'Field') return false;
    return !seen.has(String(bill.legacyId)) && !!seen.add(String(bill.legacyId));
  });
}

function billDateIso(bill: AttendanceBillInput): string {
  return bill.dateIso && validIsoDate(bill.dateIso) ? bill.dateIso : parseLegacyDate(bill.date) ?? '';
}

export function buildPendingAttendance(stock: AttendanceStockInput[], profileLegacyId: string, period: 1 | 2, asOf: string): PendingAttendanceRow[] {
  const group = `G${period}`;
  const dueDays = period === 1 ? 40 : 70;
  return stock.filter(item => item.issuedToLegacyId === profileLegacyId
      && ['issued', 'partial'].includes(String(item.status).toLowerCase())
      && item.group === group)
    .map(item => {
      const number = item.number || item.legacyId;
      const issueDate = item.issueDate && validIsoDate(item.issueDate) ? item.issueDate : parseLegacyDate(item.issueDate);
      if (!issueDate) return {kind: item.kind, legacyId: item.legacyId, number, issueDate: null, dueDate: null, leftDays: null, overdueDays: null,
        text: `${number}: Issue date missing — review`};
      const dueDate = addDays(issueDate, dueDays);
      const leftDays = daysBetween(dueDate, asOf);
      const text = `${number} / Issue ${issueDate} / Due ${dueDate} / ${leftDays > 0 ? `${leftDays} days overdue` : leftDays === 0 ? 'Due today' : `${-leftDays} days left`}`;
      return {kind: item.kind, legacyId: item.legacyId, number, issueDate, dueDate, leftDays, overdueDays: leftDays > 0 ? leftDays : 0, text};
    });
}

export function buildAttendanceReport(input: {
  profileLegacyId: string;
  bills: AttendanceBillInput[];
  archivedBillIds?: Iterable<string>;
  stock: AttendanceStockInput[];
  asOf: string;
}): AttendancePeriodReport[] {
  if (!validIsoDate(input.asOf)) throw new Error('Invalid attendance date');
  const activeBills = activeFieldBills(input.bills, input.archivedBillIds);
  return ([1, 2] as const).map(period => {
    const group = `G${period}`;
    const periodBills = activeBills.filter(bill => bill.lines.some(line => line.group === group));
    const sorted = [...periodBills].sort((a, b) => billDateIso(b).localeCompare(billDateIso(a)) || legacyBillIdNumber(b.legacyId) - legacyBillIdNumber(a.legacyId));
    const byDate = new Map<string, AttendanceBillInput[]>();
    for (const bill of sorted) {
      const date = billDateIso(bill);
      if (!byDate.has(date)) byDate.set(date, []);
      byDate.get(date)!.push(bill);
    }
    const rows: AttendanceDateRow[] = [...byDate.entries()].map(([date, bills]) => ({
      date,
      billNo: bills[0].billNo,
      billId: bills[0].legacyId,
      otherBills: bills.slice(1).map(bill => ({date, billNo: bill.billNo, billId: bill.legacyId})),
    }));
    const pending = buildPendingAttendance(input.stock, input.profileLegacyId, period, input.asOf);
    return {
      period,
      attended: rows.length > 0,
      latest: rows[0] ?? null,
      rows,
      pending,
      pendingSummary: pending.map(row => row.text).join(' | ') || '—',
    };
  });
}
