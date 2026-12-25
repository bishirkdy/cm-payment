import type {CalendarIssue} from './calendar.js';
import type {AttendancePeriodReport} from './attendance.js';
import {formatPaise} from './money.js';

export interface ProfileSection {
  key: string;
  label: string;
  legacySection: string;
  capability: string;
  data: unknown;
}

const LOCATION_KEYS = ['workCountry', 'workState', 'workDistrict', 'workLocalBodyType', 'workLocalBody', 'workPinNumber', 'workWardOrDivision', 'workArea'];

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function parseLegacyProfile(profile: {legacyDataJson?: string | null}): Record<string, unknown> {
  if (!profile.legacyDataJson) return {};
  try {
    const parsed = JSON.parse(profile.legacyDataJson);
    return isObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function profileSubData(profile: {legacyDataJson?: string | null}): Record<string, unknown> {
  const legacy = parseLegacyProfile(profile);
  return isObject(legacy.subData) ? legacy.subData : {};
}

function objectAt(source: Record<string, unknown>, key: string): Record<string, unknown> {
  return isObject(source[key]) ? source[key] as Record<string, unknown> : {};
}

export function buildProfileSections(profile: {
  legacyDataJson?: string | null;
  periods?: number[];
  period?: number | null;
  salaryGroups?: string[];
  advancePaise?: number;
  legacyDepartmentLabel?: string | null;
}, view: {
  department: {id: string; name: string; category: string} | null;
  oldBalances: Array<{legacyId: string; date: string; kind: string; amountPaise: number; balancePaise: number; note: string}>;
  ledgerAdjustments: Array<Record<string, unknown>>;
  calendar: {today: string; thresholds: unknown; issues: CalendarIssue[]};
  attendance: AttendancePeriodReport[];
  periodHistory?: Array<{periods: number[]; period?: number | null; previousPeriods: number[]; createdAt?: Date; changedAt?: Date}>;
  category?: string | null;
}): ProfileSection[] {
  const subData = profileSubData(profile);
  const personal = objectAt(subData, 'personal');
  const work = objectAt(subData, 'work');
  const salary = objectAt(subData, 'salary');
  const rawLedger = objectAt(subData, 'partner_ledger');
  const rawLedgerEntries = Array.isArray(rawLedger.entries) ? rawLedger.entries : [];
  const workRemaining = Object.fromEntries(Object.entries(work).filter(([key]) => key !== 'department' && !LOCATION_KEYS.includes(key)));
  const location = Object.fromEntries(LOCATION_KEYS.map(key => [key, work[key] ?? null]));
  const periods = (Array.isArray(profile.periods) ? profile.periods : []).map(Number).filter(value => value === 1 || value === 2);
  const section = (key: string, label: string, legacySection: string, capability: string, data: unknown): ProfileSection => ({key, label, legacySection, capability, data});
  const departmentInfo = {
    current: view.department, legacyLabel: profile.legacyDepartmentLabel ?? (typeof work.department === 'string' ? work.department : null), mapped: !!view.department,
  };
  if (view.category === 'office') {
    return [
      section('personal', 'Personal Information', 'personal', 'contacts.profile.personal', personal),
      section('work', 'Work Information', 'work', 'contacts.profile.work', {department: departmentInfo}),
      section('boxes', 'Boxes', 'box', 'contacts.profile.boxes', objectAt(subData, 'box')),
      section('collection', 'Collection', 'collection', 'contacts.profile.collection', objectAt(subData, 'collection')),
      section('bank', 'Bank', 'bank', 'contacts.profile.bank', objectAt(subData, 'bank')),
    ];
  }

  return [
    section('personal', 'Personal Information', 'personal', 'contacts.profile.personal', personal),
    section('work', 'Work Information', 'work', 'contacts.profile.work', workRemaining),
    section('department', 'Department Information', 'work', 'contacts.profile.department', departmentInfo),
    section('location', 'Location Information', 'work', 'contacts.profile.location', location),
    section('salary', 'Salary Information', 'salary', 'contacts.profile.salary', {salaryGroups: profile.salaryGroups ?? []}),
    section('period', 'Period Information', 'salary', 'contacts.profile.period', {periods, period: profile.period ?? null,
      history: (view.periodHistory ?? []).map(entry => ({periods: entry.periods ?? [], period: entry.period ?? null,
        previousPeriods: entry.previousPeriods ?? [], changedAt: entry.createdAt ?? entry.changedAt ?? null}))}),
    section('commission.general', 'General Commission', 'salary', 'contacts.profile.commission.general', {
      generalCommissionOne: salary.generalCommissionOne ?? null, generalCommissionTwo: salary.generalCommissionTwo ?? null,
    }),
    section('commission.special', 'Special Commission', 'salary', 'contacts.profile.commission.special', {customCommissionPlans: salary.customCommissionPlans ?? []}),
    section('allowance', 'Allowance', 'salary', 'contacts.profile.allowance', {
      generalAllowanceOne: salary.generalAllowanceOne ?? null, generalAllowanceTwo: salary.generalAllowanceTwo ?? null,
    }),
    section('partnerLedger', 'Partner Ledger', 'partner_ledger', 'contacts.profile.partnerLedger', {
      ...rawLedger, advance: formatPaise(profile.advancePaise ?? 0),
      entries: [...rawLedgerEntries, ...view.ledgerAdjustments], advancePaise: profile.advancePaise ?? 0,
    }),
    section('books', 'Books', 'books', 'contacts.profile.books', objectAt(subData, 'books')),
    section('boxes', 'Box', 'box', 'contacts.profile.boxes', objectAt(subData, 'box')),
    section('collection', 'Collection', 'collection', 'contacts.profile.collection', objectAt(subData, 'collection')),
    section('referral', 'Referral', 'referral', 'contacts.profile.referral', objectAt(subData, 'referral')),
    section('relief', 'Relief', 'relief', 'contacts.profile.relief', objectAt(subData, 'relief')),
    section('assets', 'Assets', 'assets', 'contacts.profile.assets', objectAt(subData, 'assets')),
    section('bank', 'Bank', 'bank', 'contacts.profile.bank', objectAt(subData, 'bank')),
    section('oldBalance', 'Old Balance', 'old_balance', 'contacts.profile.oldBalance', {
      entries: view.oldBalances,
      totalPaise: view.oldBalances.reduce((total, entry) => total + (entry.kind === 'Old Balance' ? entry.amountPaise : entry.kind === 'New Payment' ? -entry.amountPaise : 0), 0),
    }),
    section('calendar', 'Profile Calendar', 'calendar', 'contacts.profile.calendar', view.calendar),
    section('attendance', 'Attendance', 'attendance', 'contacts.profile.attendance', {periods: view.attendance}),
  ];
}
