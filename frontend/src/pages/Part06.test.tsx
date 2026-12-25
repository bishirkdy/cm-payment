// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {Provider} from 'react-redux';
import {configureStore} from '@reduxjs/toolkit';
import {NonFieldBillPanel} from './Part04';
import {api} from '../store';

afterEach(() => {cleanup(); vi.unstubAllGlobals();});

it('reopens an existing Office draft and saves an optimistic versioned edit', async () => {
  const draftId = '507f1f77bcf86cd799439022';
  const requests: Array<Record<string, unknown>> = [];
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const path = new URL(request.url).pathname;
    const body = path === '/api/v1/non-field-bills/drafts' && request.method === 'POST'
      ? (requests.push(await request.json() as Record<string, unknown>), {draft: {id: draftId, version: 2}})
      : path === '/api/v1/non-field-bills/profiles'
        ? {profiles: [{id: '507f1f77bcf86cd799439021', legacyId: 'OFFICE-1', name: 'Office Profile', status: 'Active', department: {name: 'Office'}}]}
        : {profile: {name: 'Office Profile'}, department: {name: 'Office'}, issuedBooks: [{legacyId: 'NF-1', bookNo: 'N1', type: 'MB', serial: 'S1'}],
          drafts: [{id: draftId, version: 1, date: '2026-12-25', dateIso: '2026-12-25', note: 'Saved', lines: [{bookLegacyId: 'NF-1', status: 'Collected', amountStored: 12.5, leaves: []}]}], bills: []};
    return new Response(JSON.stringify(body), {status: 200, headers: {'Content-Type': 'application/json'}});
  }));
  const store = configureStore({reducer: {[api.reducerPath]: api.reducer}, middleware: get => get().concat(api.middleware)});
  render(<Provider store={store}><NonFieldBillPanel permissions={{activeDepartmentId: null, profileId: null,
    restrictedProfileOnly: false, isAdmin: true, visible: ['transactions.bills'], operable: ['transactions.bills']}}/></Provider>);
  await waitFor(() => expect(screen.getByRole('button', {name: /Office Profile/})).toBeTruthy());
  fireEvent.click(screen.getByRole('button', {name: /Office Profile/}));
  await waitFor(() => expect(screen.getByRole('button', {name: 'Open Draft'})).toBeTruthy());
  fireEvent.click(screen.getByRole('button', {name: 'Open Draft'}));
  expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe('12.5');
  fireEvent.click(screen.getByRole('button', {name: 'Save Pending Draft'}));
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0]).toMatchObject({profileId: '507f1f77bcf86cd799439021', draftId, expectedVersion: 1,
    date: '2026-12-25', note: 'Saved', lines: [{bookLegacyId: 'NF-1', status: 'Collected', amountPaise: 1250}]});
});
