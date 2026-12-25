import {describe, expect, it} from 'vitest';
import {
  BookIssueError, buildIssueSnapshots, deadlineForIssue, deriveIssueStatus, isTimelyOnDeadline, normalIssueBlock, overdueBookInfo,
  overdueState, resolveGroup, validateReturnSelection, type OutstandingBook,
} from './bookIssues.js';
import {authorize, type PolicyInput} from '../permissions/policy.js';

describe('Part 03 Book Issue rules', () => {
  it('maps periods and groups with Group One default only when both apply', () => {
    expect(resolveGroup([1], null)).toBe('G1');
    expect(resolveGroup([2], null)).toBe('G2');
    expect(resolveGroup([1, 2], null)).toBe('G1');
    expect(resolveGroup([1, 2], 'G2')).toBe('G2');
    expect(() => resolveGroup([1], 'G2')).toThrowError('G2 is not applicable');
    expect(() => resolveGroup([], null)).toThrowError('Configure Period One or Period Two');
  });

  it('uses 40/70 day deadlines and includes the final deadline day as timely', () => {
    expect(deadlineForIssue('2026-01-01', 1)).toBe('2026-02-10');
    expect(deadlineForIssue('2026-01-01', 2)).toBe('2026-03-12');
    expect(isTimelyOnDeadline('2026-02-10', '2026-02-10')).toBe(true);
    expect(overdueState('2026-02-10', '2026-02-11')).toBe('overdue');
    expect(overdueState('2026-02-10', '2026-02-10')).toBe('timely');
    expect(overdueState(null, '2026-02-10')).toBe('unresolved');
  });

  it('builds immutable per-issue snapshots with unique item keys and saved deadline', () => {
    const snapshots = buildIssueSnapshots('2026-01-01', [2], [
      {bookLegacyId: 'BK1', number: '101', type: 'Book', serial: 'S1', requestedGroup: 'G2'},
      {bookLegacyId: 'BK2', number: '102', type: 'Book'},
    ], 'OP1');
    expect(snapshots).toEqual([
      {itemKey: 'OP1:BK1', bookLegacyId: 'BK1', number: '101', type: 'Book', status: 'Issued', serial: 'S1', code: '', group: 'G2', period: 2, periodSource: 'saved', deadlineDate: '2026-03-12'},
      {itemKey: 'OP1:BK2', bookLegacyId: 'BK2', number: '102', type: 'Book', status: 'Issued', serial: '', code: '', group: 'G2', period: 2, periodSource: 'saved', deadlineDate: '2026-03-12'},
    ]);
    expect(() => buildIssueSnapshots('2026-01-01', [1], [{bookLegacyId: 'BK1'}, {bookLegacyId: 'BK1'}])).toThrow(BookIssueError);
    expect(() => buildIssueSnapshots('2026-01-01', [1], [{bookLegacyId: 'BK1', requestedGroup: 'G2'}])).toThrow('not applicable');
    expect(() => buildIssueSnapshots('2026-01-01', [2], [{bookLegacyId: 'BK1', requestedGroup: 'g1'}])).toThrow('not applicable');
  });

  it('blocks normal issue when any physical book remains outstanding', () => {
    const book: OutstandingBook = {issueId: 'I1', issueLegacyId: 'BI1', issueKind: 'Urgent', issueDate: '2025-12-01', itemKey: 'K1',
      bookLegacyId: 'BK1', number: '101', type: 'Book', serial: '', group: 'G1', period: 1, periodSource: 'saved', deadlineDate: '2026-01-10', source: 'Book Issue'};
    expect(normalIssueBlock([])).toMatchObject({blocked: false});
    const blocked = normalIssueBlock([book]);
    expect(blocked).toMatchObject({blocked: true, code: 'OUTSTANDING_BOOKS'});
    expect(blocked.message).toContain('101');
  });

  it('keeps partial return status independent and rejects invalid return selections', () => {
    expect(deriveIssueStatus(2, 0)).toBe('Issued');
    expect(deriveIssueStatus(2, 1)).toBe('Partial');
    expect(deriveIssueStatus(2, 2)).toBe('Returned');
    const items = [{itemKey: 'K1', bookLegacyId: 'BK1'}, {itemKey: 'K2', bookLegacyId: 'BK2'}];
    expect(validateReturnSelection(items, [], ['K1'])).toEqual(['K1']);
    expect(() => validateReturnSelection(items, ['K1'], ['K1'])).toThrow('already returned');
    expect(() => validateReturnSelection(items, [], ['K9'])).toThrow('does not belong');
    expect(() => validateReturnSelection(items, [], ['K1', 'K1'])).toThrow('only once');
  });

  it('distinguishes timely returned, overdue returned and outstanding overdue books', () => {
    expect(overdueBookInfo({deadlineDate: '2026-02-10', returned: true, returnDate: '2026-02-10', asOf: '2026-04-01'})).toMatchObject({state: 'timely', daysOverdue: null});
    expect(overdueBookInfo({deadlineDate: '2026-02-10', returned: true, returnDate: '2026-02-11', asOf: '2026-04-01'})).toMatchObject({state: 'overdue', daysOverdue: 1});
    expect(overdueBookInfo({deadlineDate: '2026-02-10', returned: false, returnDate: null, asOf: '2026-03-02'})).toMatchObject({state: 'overdue', daysOverdue: 20});
  });
});

describe('Part 03 Urgent Issue authorization boundary', () => {
  const input: PolicyInput = {
    actor: {userId: 'U1', systemRole: 'admin', departmentIds: ['D1'], activeDepartmentId: 'D1'},
    category: 'office', nodeId: 'inventory.bookIssues.urgent', operation: 'operate',
    grants: [{nodeId: 'inventory.bookIssues.urgent', level: 'full', scope: 'allApplicable'}],
    applicability: [{nodeId: 'inventory', eligibleDepartmentIds: ['D1']}],
  };
  it('requires an Admin actor and an explicit urgent capability grant', () => {
    expect(authorize(input)).toBe(true);
    expect(authorize({...input, actor: {...input.actor, systemRole: 'user'}})).toBe(false);
    expect(authorize({...input, grants: []})).toBe(false);
  });
  it('does not extend Urgent Book Issue to restricted Field Executive/PRO categories', () => {
    expect(authorize({...input, category: 'field-executive'})).toBe(false);
    expect(authorize({...input, category: 'pro'})).toBe(false);
  });
});
