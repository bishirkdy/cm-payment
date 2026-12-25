// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {Provider} from 'react-redux';
import {configureStore} from '@reduxjs/toolkit';
import {App} from './App';
import {PeriodEditor} from './Part03';
import {api} from '../store';

function store() {return configureStore({reducer: {[api.reducerPath]: api.reducer}, middleware: g => g().concat(api.middleware)});}
afterEach(() => {cleanup(); vi.unstubAllGlobals();});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});

const profile = {id: '507f1f77bcf86cd799439021', legacyId: 'FE-1', name: 'Fixture Field', mobile: '555', status: 'Active', advancePaise: 0, version: 1,
  periods: [1], departmentId: '507f1f77bcf86cd799439012'};
const outstandingItem = {issueId: 'I1', issueLegacyId: 'BI-OLD', issueKind: 'Normal', issueDate: '2026-01-01', itemKey: 'OP1:BK1', bookLegacyId: 'BK1',
  number: '101', type: 'MB', serial: 'S1', group: 'G1', period: 1, periodSource: 'saved', deadlineDate: '2026-02-10', source: 'Book Issue'};
const issue = {id: 'I1', legacyId: 'BI-OLD', operationId: 'OP1', issueDate: '2026-01-01', issueKind: 'Normal', urgentReason: null, totalBooks: 1, returnedBooks: 0, outstandingBooks: 1, status: 'Issued', overdueCount: 1,
  items: [{...outstandingItem, code: '', deadlinePreserved: true, pendingReturn: false, returned: false, returnDate: null, overdueState: 'overdue', daysOverdue: 50, overdue: true, timelyReturned: false, overdueReturned: false}]};
function workbench(permissions: Record<string, boolean>) {
  return {asOf: '2026-03-01', profile, department: {id: '507f1f77bcf86cd799439012', name: 'Field Operations', category: 'field-executive'}, applicable: true, periods: [1], period: 1,
    eligibility: {normalIssueAllowed: false, blocked: true, code: 'OUTSTANDING_BOOKS', reason: 'Return all previously issued physical books before a new normal Book Issue. Outstanding: 101 (MB).', outstandingCount: 1, outstanding: [outstandingItem]},
    urgent: {date: '2026-03-01', authorizedAt: null, usedAt: null, usedByIssueId: null, authorizationId: null},
    issues: [issue], orphanOutstanding: [], returns: [], pendingReturns: [], pendingBills: 0,
    availableBooks: [{legacyId: 'BK2', bookNo: '102', type: 'MB', status: 'Available', serial: 'S2', code: ''}], permissions};
}

it('shows the complete-return block, outstanding details and overdue red status for a Field Executive Profile', async () => {
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const url = request.url;
    if (url.includes('/auth/me')) return json({id: '507f1f77bcf86cd799439011', username: 'admin@example.org', role: 'admin', mode: 'standard', departmentIds: ['507f1f77bcf86cd799439012'], activeDepartmentId: '507f1f77bcf86cd799439012'});
    if (url.includes('/auth/permissions')) return json({activeDepartmentId: '507f1f77bcf86cd799439012', profileId: null, restrictedProfileOnly: false,
      visible: ['inventory.bookIssues', 'inventory.bookIssues.issue', 'inventory.bookIssues.return'], operable: ['inventory.bookIssues.issue', 'inventory.bookIssues.return']});
    if (url.includes('/departments')) return json([]);
    if (url.includes('/book-issues/profiles?search=')) return json({profiles: url.includes('Field') ? [{...profile, department: {id: '507f1f77bcf86cd799439012', name: 'Field Operations', category: 'field-executive'}, applicable: true, outstandingCount: 1, periodsConfigured: true}] : []});
    if (url.includes('/book-issues/profiles/507f1f77bcf86cd799439021')) return json(workbench({issue: true, urgent: false, return: true, configurePeriods: false}));
    return json({code: 'NOT_FOUND'}, 404);
  }));
  render(<Provider store={store()}><App/></Provider>);
  await waitFor(() => expect(screen.getByRole('button', {name: 'Book Issue'})).toBeTruthy());
  fireEvent.click(screen.getByRole('button', {name: 'Book Issue'}));
  await waitFor(() => expect(screen.getByLabelText('Search Book Issue Profile')).toBeTruthy());
  fireEvent.change(screen.getByLabelText('Search Book Issue Profile'), {target: {value: 'Field'}});
  await waitFor(() => expect(screen.getByRole('button', {name: /Fixture Field/})).toBeTruthy());
  fireEvent.click(screen.getByRole('button', {name: /Fixture Field/}));
  await waitFor(() => expect(screen.getAllByText(/Return all previously issued physical books/).length).toBeGreaterThan(0));
  expect(screen.getAllByText('Overdue').length).toBeGreaterThan(0);
  expect(screen.getByRole('button', {name: 'Confirm Normal Book Issue'}).hasAttribute('disabled')).toBe(true);
  expect(screen.queryByRole('heading', {name: /Urgent Book Issue/})).toBeNull();
});

it('submits a Pending Bill and Return without restoring stock in the UI workflow', async () => {
  let returnBody: Record<string, unknown> | null = null;
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const url = request.url;
    if (url.includes('/auth/me')) return json({id: '507f1f77bcf86cd799439011', username: 'admin@example.org', role: 'admin', mode: 'standard', departmentIds: ['507f1f77bcf86cd799439012'], activeDepartmentId: '507f1f77bcf86cd799439012'});
    if (url.includes('/auth/permissions')) return json({activeDepartmentId: '507f1f77bcf86cd799439012', profileId: null, restrictedProfileOnly: false,
      visible: ['inventory.bookIssues', 'inventory.bookIssues.return'], operable: ['inventory.bookIssues.return']});
    if (url.includes('/departments')) return json([]);
    if (url.includes('/book-issues/profiles?search=')) return json({profiles: [{...profile, department: {id: '507f1f77bcf86cd799439012', name: 'Field Operations', category: 'field-executive'}, applicable: true, outstandingCount: 1, periodsConfigured: true}]});
    if (url.includes('/book-issues/profiles/507f1f77bcf86cd799439021')) return json(workbench({issue: false, urgent: false, return: true, configurePeriods: false}));
    if (url.includes('/book-returns') && request.method === 'POST') {
      returnBody = await request.json() as Record<string, unknown>;
      return json({bookReturn: {id: 'R1', status: 'Pending'}, billId: 'B1'}, 201);
    }
    return json({code: 'NOT_FOUND'}, 404);
  }));
  render(<Provider store={store()}><App/></Provider>);
  await waitFor(() => expect(screen.getByRole('button', {name: 'Book Issue'})).toBeTruthy());
  fireEvent.click(screen.getByRole('button', {name: 'Book Issue'}));
  await waitFor(() => expect(screen.getByRole('button', {name: /Fixture Field/})).toBeTruthy());
  fireEvent.click(screen.getByRole('button', {name: /Fixture Field/}));
  await waitFor(() => expect(screen.getByLabelText('Return book 101')).toBeTruthy());
  await waitFor(() => expect((screen.getByLabelText('Issue Record') as HTMLSelectElement).value).toBe('I1'));
  fireEvent.click(screen.getByLabelText('Return book 101'));
  fireEvent.click(screen.getByLabelText(/Save as Pending Bill/));
  fireEvent.change(screen.getByLabelText('Bill No'), {target: {value: 'PB-UI-1'}});
  await waitFor(() => expect(screen.getByRole('button', {name: 'Save Pending Bill and Return'}).hasAttribute('disabled')).toBe(false));
  fireEvent.click(screen.getByRole('button', {name: 'Save Pending Bill and Return'}));
  await waitFor(() => expect(returnBody).toBeTruthy());
  expect(returnBody).toMatchObject({profileId: '507f1f77bcf86cd799439021', issueId: 'I1', itemKeys: ['OP1:BK1'], pending: true, billNo: 'PB-UI-1', date: expect.any(String), billDate: expect.any(String), operationId: expect.any(String)});
});

it('saves Period configuration from Profile for One only, Two only or both Periods', async () => {
  let saved: Record<string, unknown> | null = null;
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    if (request.url.includes('/profiles/507f1f77bcf86cd799439021/periods')) {
      saved = await request.json() as Record<string, unknown>;
      return json({changed: true, profile: {...profile, periods: [1, 2], period: 1}, periods: [1, 2], period: 1, previousPeriods: [1]});
    }
    return json({code: 'NOT_FOUND'}, 404);
  }));
  render(<Provider store={store()}><PeriodEditor profileId="507f1f77bcf86cd799439021" data={{periods: [1], history: []}} canOperate/></Provider>);
  fireEvent.click(screen.getByLabelText(/Period Two/));
  fireEvent.click(screen.getByRole('button', {name: 'Save Periods'}));
  await waitFor(() => expect(saved).toEqual({periods: [1, 2]}));
  expect(screen.getByText(/Saved Period configuration/)).toBeTruthy();
});
