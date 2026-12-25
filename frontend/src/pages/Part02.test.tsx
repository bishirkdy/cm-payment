// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {Provider} from 'react-redux';
import {configureStore} from '@reduxjs/toolkit';
import {App} from './App';
import {api} from '../store';

function store() {return configureStore({reducer: {[api.reducerPath]: api.reducer}, middleware: g => g().concat(api.middleware)});}
afterEach(() => {cleanup(); vi.unstubAllGlobals();});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});

it('opens the own Profile directly for a restricted Field Executive and hides SLR operations', async () => {
  const urls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    urls.push(request.url);
    if (request.url.includes('/auth/me')) return json({id: '507f1f77bcf86cd799439011', username: 'fe@example.org', role: 'user', mode: 'standard', departmentIds: ['507f1f77bcf86cd799439012'], activeDepartmentId: '507f1f77bcf86cd799439012'});
    if (request.url.includes('/auth/permissions')) return json({activeDepartmentId: '507f1f77bcf86cd799439012', profileId: 'P-1', restrictedProfileOnly: true,
      visible: ['contacts.profile', 'contacts.profile.personal', 'contacts.profile.calendar', 'contacts.profile.attendance', 'contacts.profile.attendance.print', 'inventory.boxes.history'], operable: []});
    if (request.url.includes('/profiles/me/sections')) return json({profile: {id: '507f1f77bcf86cd799439013', legacyId: 'P-1', name: 'Field User', mobile: '999', status: 'Active', advancePaise: 0, version: 1},
      sections: [
        {key: 'personal', label: 'Personal Information', legacySection: 'personal', capability: 'contacts.profile.personal', data: {place: 'Sample'}},
        {key: 'calendar', label: 'Profile Calendar', legacySection: 'calendar', capability: 'contacts.profile.calendar', data: {today: '2026-02-20', thresholds: {'1': {warningDays: 30, dueDays: 40}},
          issues: [{issueId: 'I1', bookLegacyId: 'B1', number: '101', type: 'Book', issueDate: '2026-01-01', group: 'G1', period: 1, periodSource: 'profile', currentStatus: 'issued', dueDate: '2026-02-10', warningDate: '2026-01-31', daysSinceIssue: 50, status: 'overdue', returned: false}]}},
        {key: 'attendance', label: 'Attendance', legacySection: 'attendance', capability: 'contacts.profile.attendance', data: {periods: [{period: 1, attended: true, latest: {date: '2026-01-05', billNo: '10', billId: 'BL_1', otherBills: []},
          rows: [{date: '2026-01-05', billNo: '10', billId: 'BL_1', otherBills: []}], pending: [], pendingSummary: '-'}]}},
      ], visibleCapabilities: ['contacts.profile.personal', 'contacts.profile.calendar', 'contacts.profile.attendance']});
    if (request.url.includes('/boxes/history')) return json({profile: {name: 'Field User'}, boxes: [{date: '2026-12-11', boxIssued: 'No Serial (50) - LARGE Fresh x50', balance: '50'}]});
    return json({code: 'NOT_FOUND'}, 404);
  }));
  render(<Provider store={store()}><App/></Provider>);
  await waitFor(() => expect(screen.getByRole('heading', {name: 'Personal Information'})).toBeTruthy());
  expect(screen.queryByRole('button', {name: 'SLR Advance'})).toBeNull();
  expect(screen.queryByRole('button', {name: 'Payments'})).toBeNull();
  expect(screen.getByText('Field User')).toBeTruthy();
  expect(urls.some(url => /\/profiles\?/.test(url))).toBe(false);
  fireEvent.click(screen.getByRole('button', {name: 'Profile Calendar'}));
  await waitFor(() => expect(screen.getByText('2026-02-10')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', {name: 'Box History'}));
  await waitFor(() => expect(screen.getByText('No Serial (50) - LARGE Fresh x50')).toBeTruthy());
});

it('maps an exact historical Department label through the Admin API', async () => {
  let mappedBody: unknown = null;
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    if (request.url.includes('/auth/me')) return json({id: '507f1f77bcf86cd799439011', username: 'admin@example.org', role: 'admin', mode: 'standard', departmentIds: [], activeDepartmentId: null});
    if (request.url.includes('/auth/permissions')) return json({activeDepartmentId: null, profileId: null, restrictedProfileOnly: false, visible: [], operable: []});
    if (request.url.includes('/admin/department-label-mappings') && request.method === 'PUT') {mappedBody = await request.json(); return json({label: 'IMSAR ', updatedProfiles: 3});}
    if (request.url.includes('/admin/departments')) return json({departments: [{id: '507f1f77bcf86cd799439012', name: 'Office', category: 'office', version: 0}],
      mappings: [], labels: [{name: 'IMSAR ', count: 3}], unmappedLabels: [{name: 'IMSAR ', count: 3}]});
    if (request.url.includes('/admin/users') || request.url.includes('/admin/history') || request.url.includes('/permissions/catalog')) return json([]);
    if (request.url.includes('/admin/access-templates')) return json({grants: []});
    return json({code: 'NOT_FOUND'}, 404);
  }));
  render(<Provider store={store()}><App/></Provider>);
  await waitFor(() => expect(screen.getByText('"IMSAR "')).toBeTruthy());
  fireEvent.change(screen.getByLabelText('Exact historical label'), {target: {value: 'IMSAR '}});
  fireEvent.change(screen.getByLabelText('Configured Department'), {target: {value: '507f1f77bcf86cd799439012'}});
  fireEvent.click(screen.getByRole('button', {name: 'Map exact label'}));
  await waitFor(() => expect(mappedBody).toEqual({label: 'IMSAR ', departmentId: '507f1f77bcf86cd799439012'}));
});
