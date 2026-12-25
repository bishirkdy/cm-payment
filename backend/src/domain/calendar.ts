import {addDays, daysBetween, validIsoDate} from './dates.js';

export const CALENDAR_THRESHOLDS = {
  1: {warningDays: 30, dueDays: 40},
  2: {warningDays: 60, dueDays: 70},
} as const;

export interface CalendarIssueInput {
  issueId: string;
  itemKey?: string;
  issueKind?: string;
  bookLegacyId: string;
  number: string;
  type: string;
  issueDate: string;
  group: string | null;
  period: number | null;
  periodSource: string;
  deadlineDate?: string | null;
  returnDate?: string | null;
  currentStatus?: string | null;
}

export interface CalendarIssue extends CalendarIssueInput {
  period: 1 | 2 | null;
  dueDate: string | null;
  warningDate: string | null;
  daysSinceIssue: number | null;
  status: 'normal' | 'warning' | 'overdue' | 'unresolved' | 'invalid-date';
  returned: boolean;
  returnedOverdue: boolean | null;
  deadlinePreserved: boolean;
}

export function buildProfileCalendar(issues: CalendarIssueInput[], today: string): {today: string; thresholds: typeof CALENDAR_THRESHOLDS; issues: CalendarIssue[]} {
  if (!validIsoDate(today)) throw new Error('Invalid calendar date');
  const output: CalendarIssue[] = issues.map(issue => {
    const period: 1 | 2 | null = issue.period === 1 || issue.period === 2 ? issue.period : null;
    const currentStatus = String(issue.currentStatus ?? '').toLowerCase();
    const returned = !!currentStatus && !['issued', 'partial'].includes(currentStatus);
    // A Period inferred from the current Profile configuration must not
    // retroactively create a deadline for a historical Issue.
    const unresolved = !period || issue.periodSource === 'profile' || issue.periodSource === 'unresolved';
    if (unresolved) return {...issue, period: issue.periodSource === 'profile' ? period : null, dueDate: null, warningDate: null, daysSinceIssue: null,
      status: 'unresolved', returned, returnedOverdue: null, deadlinePreserved: false};
    const threshold = CALENDAR_THRESHOLDS[period];
    if (!validIsoDate(issue.issueDate)) return {...issue, period, dueDate: null, warningDate: null, daysSinceIssue: null, status: 'invalid-date', returned, returnedOverdue: null, deadlinePreserved: true};
    const dueDate = issue.deadlineDate && validIsoDate(issue.deadlineDate) ? issue.deadlineDate : addDays(issue.issueDate, threshold.dueDays);
    const warningDate = addDays(issue.issueDate, threshold.warningDays);
    const daysSinceIssue = daysBetween(issue.issueDate, today);
    const compareDate = returned && issue.returnDate && validIsoDate(issue.returnDate) ? issue.returnDate : today;
    const status: CalendarIssue['status'] = compareDate > dueDate ? 'overdue' : compareDate > warningDate ? 'warning' : 'normal';
    const returnedOverdue = returned && issue.returnDate && validIsoDate(issue.returnDate) ? issue.returnDate > dueDate : null;
    return {...issue, period, dueDate, warningDate, daysSinceIssue, status, returned, returnedOverdue, deadlinePreserved: true};
  });
  return {today, thresholds: CALENDAR_THRESHOLDS, issues: output};
}
