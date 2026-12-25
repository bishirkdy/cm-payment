import {Types} from 'mongoose';
import {Bill, Book, BookIssue, BookReturn, Box, BoxCollection, BoxCustomer, BoxHolding, BoxMove, BoxUnit, Department, OldBalanceEntry, PartnerLedgerEntry, Profile, ProfilePeriodConfig, SlrAgreement} from '../models.js';
import {buildAttendanceReport, type AttendancePeriodReport} from '../domain/attendance.js';
import {buildBoxHistoryRows, buildUnitBoxHistoryRows, type BoxHoldingInput, type BoxMoveInput} from '../domain/boxes.js';
import {buildProfileCalendar} from '../domain/calendar.js';
import {localTime, todayIso, toLegacyDate} from '../domain/dates.js';
import {formatPaise} from '../domain/money.js';
import {buildProfileSections, type ProfileSection} from '../domain/profileSections.js';
import {slrEligibleForNewAgreement} from '../domain/slr.js';
import type {RecordTarget} from '../permissions/policy.js';

export type LeanDoc = Record<string, any>;

export function profileRecord(profile: LeanDoc): RecordTarget {
  return {profileId: profile.legacyId ?? String(profile._id), departmentId: profile.departmentId ? String(profile.departmentId) : undefined};
}

export async function resolveProfile(profileId: string): Promise<LeanDoc | null> {
  if (Types.ObjectId.isValid(profileId) && /^[a-f\d]{24}$/i.test(profileId)) {
    return await Profile.findById(profileId).lean() as LeanDoc | null;
  }
  return await Profile.findOne({legacyId: profileId}).lean() as LeanDoc | null;
}

export function profileSummary(profile: LeanDoc) {
  return {
    id: String(profile._id), legacyId: profile.legacyId ?? null, name: profile.name, mobile: profile.mobile, status: profile.status,
    advancePaise: profile.advancePaise, version: profile.version, departmentId: profile.departmentId ? String(profile.departmentId) : null,
    legacyDepartmentLabel: profile.legacyDepartmentLabel ?? null, periods: profile.periods ?? [], period: profile.period ?? null, salaryGroups: profile.salaryGroups ?? [],
  };
}

export async function departmentForProfile(profile: LeanDoc): Promise<{id: string; name: string; category: string} | null> {
  if (!profile.departmentId) return null;
  const department = await Department.findById(profile.departmentId, {name: 1, category: 1}).lean();
  return department ? {id: String(department._id), name: department.name, category: department.category} : null;
}

export async function calendarForProfile(profile: LeanDoc) {
  const issues = await BookIssue.find({profileLegacyId: profile.legacyId}).sort({issueDate: -1, _id: 1}).lean();
  const bookIds = [...new Set(issues.flatMap(issue => (issue.books ?? []).map(book => book.bookLegacyId).filter(Boolean) as string[]))];
  const [currentBooks, returns] = await Promise.all([
    bookIds.length ? Book.find({legacyId: {$in: bookIds}}, {legacyId: 1, status: 1}).lean() : Promise.resolve([]),
    BookReturn.find({profileLegacyId: profile.legacyId, status: 'Completed'}).lean(),
  ]);
  const statusByLegacyId = new Map(currentBooks.map(book => [book.legacyId, book.status]));
  const returnByKey = new Map<string, string>();
  for (const entry of returns) for (const item of entry.items ?? []) returnByKey.set(item.itemKey, entry.completionDate ?? entry.date);
  const flattened = issues.flatMap(issue => (issue.books ?? []).map(book => {
    const itemKey = book.itemKey || `${issue.legacyId}:${book.bookLegacyId ?? book.number}`;
    const returnDate = returnByKey.get(itemKey) ?? null;
    return {
      issueId: issue.legacyId, itemKey, issueKind: issue.issueKind ?? 'Normal', bookLegacyId: book.bookLegacyId ?? '', number: book.number ?? '', type: book.type ?? '',
      issueDate: issue.issueDate, group: book.group ?? null, period: book.period ?? null, periodSource: book.periodSource ?? 'unresolved',
      deadlineDate: book.deadlineDate ?? null, returnDate,
      currentStatus: returnDate ? 'Returned' : (book.bookLegacyId ? statusByLegacyId.get(book.bookLegacyId) : undefined) ?? book.status ?? null,
    };
  }));
  return buildProfileCalendar(flattened, todayIso());
}

export async function attendanceForProfile(profile: LeanDoc): Promise<AttendancePeriodReport[]> {
  const [rawBills, books, boxes] = await Promise.all([
    Bill.find({profileLegacyId: profile.legacyId}).sort({dateIso: -1, legacyId: -1}).lean(),
    Book.find({issuedToLegacyId: profile.legacyId}).lean(),
    Box.find({issuedToLegacyId: profile.legacyId}).lean(),
  ]);
  return buildAttendanceReport({
    profileLegacyId: profile.legacyId,
    bills: rawBills.map(bill => ({
      legacyId: bill.legacyId, billNo: bill.billNo ?? '', date: bill.date ?? '', dateIso: bill.dateIso ?? null,
      billType: bill.billType || 'Field', archived: bill.archived === true, status: bill.status ?? '',
      lines: (bill.lines ?? []).map(line => ({group: line.group ?? null})),
    })),
    stock: [
      ...books.map(book => ({kind: 'book' as const, legacyId: book.legacyId, number: book.bookNo ?? '', status: book.status ?? '',
        issuedToLegacyId: book.issuedToLegacyId ?? null, issueDate: book.issueDate ?? null, group: book.group ?? null})),
      ...boxes.map(box => ({kind: 'box' as const, legacyId: box.legacyId, number: box.boxNo ?? '', status: box.status ?? '',
        issuedToLegacyId: box.issuedToLegacyId ?? null, issueDate: box.issueDate ?? null, group: box.group ?? null})),
    ],
    asOf: todayIso(),
  });
}

export async function oldBalancesForProfile(profile: LeanDoc) {
  const entries = await OldBalanceEntry.find({profileLegacyId: profile.legacyId}).sort({date: 1, _id: 1}).lean();
  return entries.map(entry => ({legacyId: entry.legacyId, date: entry.date ?? '', kind: entry.kind ?? 'Old Balance',
    amountPaise: entry.amountPaise ?? 0, balancePaise: entry.balancePaise ?? 0, note: entry.note ?? ''}));
}

export async function ledgerAdjustmentsForProfile(profile: LeanDoc) {
  const entries = await PartnerLedgerEntry.find({profileId: profile._id, kind: {$in: ['slrTransfer', 'slrExcess']}}).sort({createdAt: 1, _id: 1}).lean();
  return entries.map(entry => {
    const amount = formatPaise(entry.adjustmentPaise ?? 0);
    return {id: String(entry._id), date: entry.date ?? '', advance: formatPaise(entry.advancePaise ?? 0), balance: '0', note: entry.note ?? '',
      ...(entry.kind === 'slrTransfer' ? {slrTransfer: amount} : {slrExcess: amount})};
  });
}

export async function sectionsDataForProfile(profile: LeanDoc): Promise<{summary: ReturnType<typeof profileSummary>; sections: ProfileSection[]}> {
  const [department, calendar, attendance, oldBalances, ledgerAdjustments, periodHistory] = await Promise.all([
    departmentForProfile(profile), calendarForProfile(profile), attendanceForProfile(profile), oldBalancesForProfile(profile), ledgerAdjustmentsForProfile(profile),
    ProfilePeriodConfig.find({profileId: profile._id}).sort({createdAt: -1, _id: -1}).limit(100).lean(),
  ]);
  return {
    summary: profileSummary(profile),
    sections: buildProfileSections(profile, {department, calendar, attendance, oldBalances, ledgerAdjustments, periodHistory, category: department?.category ?? null}),
  };
}

export function serializeSlrAgreement(agreement: LeanDoc, profileName: string | null = null, today = todayIso()) {
  const duePaise = Math.min(agreement.remainingPaise ?? 0, Math.max(0, (agreement.installmentPaise ?? 0) - (agreement.partialPaise ?? 0)));
  return {
    id: String(agreement._id), legacyId: agreement.legacyId, profileId: String(agreement.profileId), profileLegacyId: agreement.profileLegacyId,
    profileName, serial: agreement.serial, date: agreement.date, principalPaise: agreement.principalPaise, remainingPaise: agreement.remainingPaise,
    installmentPaise: agreement.installmentPaise, n: agreement.n, t: agreement.t, start: agreement.start, next: agreement.next,
    partialPaise: agreement.partialPaise, cycle: agreement.cycle, duePaise, overdue: (agreement.remainingPaise ?? 0) > 0 && !!agreement.next && agreement.next < today,
    version: agreement.version ?? 0,
    creationReceipt: {
      creation: true, id: agreement.creationReceiptId, date: agreement.date, name: profileName, serial: agreement.serial,
      principalPaise: agreement.principalPaise, installmentPaise: agreement.installmentPaise, start: agreement.start, n: agreement.n, t: agreement.t,
      nextPayment: agreement.next,
    },
    history: (agreement.history ?? []).map((entry: LeanDoc) => ({
      receiptId: entry.receiptId, date: entry.date, capturedAt: entry.capturedAt, cashPaise: entry.cashPaise, voucherPaise: entry.voucherPaise,
      transferPaise: entry.transferPaise, totalPaise: entry.totalPaise, appliedPaise: entry.appliedPaise, excessPaise: entry.excessPaise,
      principalPaise: entry.principalPaise, outstandingPaise: entry.outstandingPaise, duePaiseBefore: entry.duePaiseBefore,
      installmentPaise: entry.installmentPaise, scheduleLabel: entry.scheduleLabel, nextPayment: entry.nextPayment, note: entry.note ?? '',
    })),
  };
}

export function isSlrEligibleProfile(profile: LeanDoc, department: {category: string} | null): boolean {
  return !!department && (department.category === 'field-executive' || department.category === 'pro') && profile.status !== 'Archive';
}

export async function slrEligibilityFor(profile: LeanDoc) {
  const department = await departmentForProfile(profile);
  const agreements = await SlrAgreement.find({profileId: profile._id}, {remainingPaise: 1, next: 1}).lean();
  const categoryEligible = isSlrEligibleProfile(profile, department);
  const scheduleEligible = slrEligibleForNewAgreement(agreements.map(agreement => ({remainingPaise: agreement.remainingPaise ?? 0, next: agreement.next ?? ''})), todayIso());
  return {eligible: categoryEligible && scheduleEligible, categoryEligible, scheduleEligible, department};
}

export async function boxHistoryForProfile(profile: LeanDoc) {
  const [moves, holdings, units] = await Promise.all([
    BoxMove.find({profileLegacyId: profile.legacyId}).lean(),
    BoxHolding.find({profileLegacyId: profile.legacyId}).lean(),
    BoxUnit.find({profileLegacyId: profile.legacyId}).lean(),
  ]);
  if (units.length) return buildUnitBoxHistoryRows(profile.legacyId, moves as unknown as BoxMoveInput[],
    units.map(unit => ({...unit, uid: unit.legacyId, pid: unit.profileLegacyId, cid: unit.customerLegacyId})) as Array<Record<string, unknown>>);
  return buildBoxHistoryRows(profile.legacyId, moves as unknown as BoxMoveInput[], holdings as unknown as BoxHoldingInput[]);
}

export async function collectionsForProfile(profile: LeanDoc) {
  const [collections, customers, collectorProfiles] = await Promise.all([
    BoxCollection.find({profileLegacyId: profile.legacyId, amountPaise: {$ne: null}}).sort({date: -1, _id: 1}).lean(),
    BoxCustomer.find({profileLegacyId: profile.legacyId}).lean(),
    Profile.find({}, {legacyId: 1, name: 1}).lean(),
  ]);
  const customersById = new Map(customers.map(customer => [customer.legacyId, customer]));
  const profileNames = new Map(collectorProfiles.map(item => [item.legacyId, item.name]));
  const rows = collections.map(collection => {
    const customer = collection.customerLegacyId ? customersById.get(collection.customerLegacyId) : undefined;
    const raw = JSON.parse(collection.rawJson || '{}');
    const collectorLegacyId = collection.collectedByLegacyId ?? null;
    const occurredAt = collection.occurredAt instanceof Date ? collection.occurredAt.toISOString() : raw.occurredAt || raw.time || null;
    return {
      id: String(collection._id), legacyId: collection.legacyId, date: collection.date ?? '',
      occurredAt, time: localTime(occurredAt),
      customerId: collection.customerLegacyId ?? null, customerName: customer?.name || raw.name || '',
      ownerProfileLegacyId: profile.legacyId, ownerProfileName: profile.name,
      mobile: customer?.mobile || raw.mobile || '',
      amountPaise: Number(collection.amountPaise ?? 0),
      collectedByLegacyId: collectorLegacyId,
      collectedByName: (collectorLegacyId ? profileNames.get(collectorLegacyId) : undefined) || collection.collectedByName || raw.collectedByName || collectorLegacyId || '',
    };
  });
  const tracking = {profile: profileSummary(profile), rows, totalPaise: rows.reduce((total, row) => total + row.amountPaise, 0)};
  const otherRows = rows.filter(row => row.collectedByLegacyId && row.collectedByLegacyId !== profile.legacyId && row.amountPaise > 0)
    .map(row => ({date: row.date, time: row.time, occurredAt: row.occurredAt, ownerProfileLegacyId: row.ownerProfileLegacyId,
      ownerProfileName: row.ownerProfileName, collector: row.collectedByName || row.collectedByLegacyId, collectorLegacyId: row.collectedByLegacyId,
      customerName: row.customerName, mobile: row.mobile, amountPaise: row.amountPaise}));
  const byOthers = {profile: profileSummary(profile), rows: otherRows, totalPaise: otherRows.reduce((total, row) => total + row.amountPaise, 0)};
  return {tracking, byOthers};
}

export function legacyDateForToday(): string {
  return toLegacyDate(todayIso());
}
