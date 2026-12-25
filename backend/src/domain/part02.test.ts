import {describe, expect, it} from 'vitest';
import {computeSlrPayment, slrEligibleForNewAgreement, slrNext} from './slr.js';
import {buildProfileCalendar} from './calendar.js';
import {buildAttendanceReport} from './attendance.js';

const state = {remainingPaise: 100000, installmentPaise: 25000, partialPaise: 0, cycle: 1, n: 1, t: 'Month' as const, start: '2026-01-31', next: '2026-02-28'};

describe('Part 02 SLR', () => {
  it('clamps month-end schedules and preserves eligibility dates', () => {
    expect(slrNext('2026-01-31', 1, 'Month')).toBe('2026-02-28');
    expect(slrNext('2026-01-31', 2, 'Month')).toBe('2026-03-31');
    expect(slrEligibleForNewAgreement([{remainingPaise: 100, next: '2026-02-28'}], '2026-02-28')).toBe(true);
    expect(slrEligibleForNewAgreement([{remainingPaise: 100, next: '2026-02-27'}], '2026-02-28')).toBe(false);
  });
  it('credits excess, advances one installment on partial target, and rejects over-transfer', () => {
    expect(computeSlrPayment(state, {cashPaise: 10000, voucherPaise: 5000, transferPaise: 10000}, 50000)).toMatchObject({
      totalReceivedPaise: 25000, appliedPaise: 25000, excessPaise: 0, remainingPaise: 75000, partialPaise: 0, cycle: 2, next: '2026-03-31'});
    expect(computeSlrPayment(state, {cashPaise: 30000, voucherPaise: 0, transferPaise: 0}, 0)).toMatchObject({
      appliedPaise: 30000, excessPaise: 0, remainingPaise: 70000, partialPaise: 5000, cycle: 2, next: '2026-03-31'});
    expect(() => computeSlrPayment(state, {cashPaise: 0, voucherPaise: 0, transferPaise: 15000}, 10000)).toThrow('Insufficient Advance Balance');
  });
  it('applies final payment and credits overpayment as excess', () => {
    const final = computeSlrPayment({...state, remainingPaise: 10000}, {cashPaise: 12000, voucherPaise: 0, transferPaise: 0}, 0);
    expect(final).toMatchObject({appliedPaise: 10000, excessPaise: 2000, remainingPaise: 0, partialPaise: 0, nextPayment: 'Completed'});
  });
});

describe('Part 02 Calendar and Attendance', () => {
  it('preserves deadlines after partial return and applies period thresholds', () => {
    const issue = {issueId: 'I1', bookLegacyId: 'B1', number: '101', type: 'Book', issueDate: '2026-01-01', group: 'G1', period: 1,
      periodSource: 'saved', deadlineDate: '2026-02-10', currentStatus: 'partial'};
    const report = buildProfileCalendar([issue, {...issue, issueId: 'I2', period: 2, deadlineDate: '2026-03-12', currentStatus: 'returned'},
      {...issue, issueId: 'I3', periodSource: 'profile', deadlineDate: null}], '2026-02-20');
    expect(report.issues[0]).toMatchObject({dueDate: '2026-02-10', warningDate: '2026-01-31', status: 'overdue', returned: false, deadlinePreserved: true});
    expect(report.issues[1]).toMatchObject({dueDate: '2026-03-12', status: 'normal', returned: true, deadlinePreserved: true});
    expect(report.issues[2]).toMatchObject({dueDate: null, status: 'unresolved', deadlinePreserved: false});
  });
  it('derives attendance from active Field bills and pending stock only', () => {
    const bills = [
      {legacyId: 'BL_1', billNo: '10', date: '2026-01-05', dateIso: '2026-01-05', billType: 'Field', archived: false, lines: [{group: 'G1'}]},
      {legacyId: 'BL_2', billNo: '11', date: '2026-01-05', dateIso: '2026-01-05', billType: 'Field', archived: false, lines: [{group: 'G1'}]},
      {legacyId: 'BL_3', billNo: '12', date: '2026-01-06', dateIso: '2026-01-06', billType: 'Field', archived: false, status: 'cancelled', lines: [{group: 'G2'}]},
      {legacyId: 'BL_4', billNo: '13', date: '2026-01-06', dateIso: '2026-01-06', billType: 'Office', archived: false, lines: [{group: 'G1'}]},
    ];
    const stock = [
      {kind: 'book' as const, legacyId: 'BK1', number: 'A', status: 'issued', issuedToLegacyId: 'P', issueDate: '2026-01-01', group: 'G1'},
      {kind: 'box' as const, legacyId: 'BX1', number: 'X', status: 'issued', issuedToLegacyId: 'P', issueDate: '2026-01-02', group: 'G2'},
    ];
    const report = buildAttendanceReport({profileLegacyId: 'P', bills, stock, asOf: '2026-02-20'});
    expect(report[0]).toMatchObject({period: 1, attended: true, latest: {billNo: '11', otherBills: [{billNo: '10'}]}});
    expect(report[0].pending[0].text).toBe('A / Issue 2026-01-01 / Due 2026-02-10 / 10 days overdue');
    expect(report[1]).toMatchObject({period: 2, attended: false, latest: null});
    expect(report[1].pending[0].text).toBe('X / Issue 2026-01-02 / Due 2026-03-13 / 21 days left');
  });
});

