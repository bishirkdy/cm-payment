// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {fireEvent, render, screen, waitFor, cleanup} from '@testing-library/react';
import {Provider} from 'react-redux';
import {configureStore} from '@reduxjs/toolkit';
import {App} from './App';
import {api} from '../store';

function store() {return configureStore({reducer: {[api.reducerPath]: api.reducer}, middleware: g => g().concat(api.middleware)});}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('requires login before the account screens can be opened', async () => {
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => new Response(JSON.stringify({code: request.url.includes('/auth/login') ? 'INVALID_CREDENTIALS' : 'UNAUTHORIZED'}), {status: 401, headers: {'Content-Type': 'application/json'}})));
  render(<Provider store={store()}><App/></Provider>);
  await waitFor(() => expect(screen.getByRole('button', {name: 'Login'})).toBeTruthy());
  expect(screen.queryByRole('navigation', {name: 'Main navigation'})).toBeNull();
  fireEvent.change(screen.getByLabelText('Email or username'), {target: {value: 'admin@example.org'}});
  fireEvent.change(screen.getByLabelText('Password'), {target: {value: 'incorrect'}});
  fireEvent.click(screen.getByRole('button', {name: 'Login'}));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('INVALID_CREDENTIALS'));
});

it('shows source profiles as read-only and hides financial editing', async () => {
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const data = request.url.includes('/auth/me') ? {username: 'admin@example.org', role: 'admin', mode: 'legacy-readonly'}
      : request.url.includes('/legacy/summary') ? {profiles: 31, people: 2, books: 251, boxes: 101, handovers: 1}
      : [{id: 'P-1', name: 'Example Profile', mobile: '123', status: 'Active', advancePaise: 0, version: 0}];
    return new Response(JSON.stringify(data), {status: 200, headers: {'Content-Type': 'application/json'}});
  }));
  render(<Provider store={store()}><App/></Provider>);
  await waitFor(() => expect(screen.getByText('Original database — read-only access. Saving and payments require the verified migration.')).toBeTruthy());
  await waitFor(() => expect(screen.getByText('31')).toBeTruthy());
  expect(screen.queryByRole('button', {name: 'Payments'})).toBeNull();
  fireEvent.click(screen.getByRole('button', {name: 'Contacts'}));
  await waitFor(() => expect(screen.getByText('Example Profile')).toBeTruthy());
  expect(screen.queryByRole('button', {name: 'Save'})).toBeNull();
});

it('opens the read-only account screen after a successful email login', async () => {
  let loggedIn = false;
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const headers = {'Content-Type': 'application/json'};
    if (request.url.includes('/auth/login')) {
      loggedIn = true;
      return new Response(JSON.stringify({username: 'admin@example.org', role: 'admin', mode: 'legacy-readonly'}), {status: 200, headers});
    }
    if (request.url.includes('/auth/me') && !loggedIn) return new Response(JSON.stringify({code: 'UNAUTHORIZED'}), {status: 401, headers});
    return new Response(JSON.stringify(request.url.includes('/profiles/count') ? {count: 31} : {username: 'admin@example.org', role: 'admin', mode: 'legacy-readonly'}), {status: 200, headers});
  }));
  render(<Provider store={store()}><App/></Provider>);
  await waitFor(() => expect(screen.getByRole('button', {name: 'Login'})).toBeTruthy());
  fireEvent.change(screen.getByLabelText('Email or username'), {target: {value: 'admin@example.org'}});
  fireEvent.change(screen.getByLabelText('Password'), {target: {value: 'correct-password'}});
  fireEvent.click(screen.getByRole('button', {name: 'Login'}));
  await waitFor(() => expect(screen.getByText('Original database — read-only access. Saving and payments require the verified migration.')).toBeTruthy());
  expect(screen.queryByRole('button', {name: 'Payments'})).toBeNull();
});

it('opens inventory and shows actual source book rows from the API', async () => {
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const data = request.url.includes('/auth/me') ? {username: 'admin@example.org', role: 'admin', mode: 'legacy-readonly'}
      : request.url.includes('/legacy/summary') ? {profiles: 31, people: 2, books: 251, boxes: 101, handovers: 1}
      : request.url.includes('/legacy/records/books') ? [{id: 'B-1', bookNo: '100', type: 'MB', status: 'Issued'}] : [];
    return new Response(JSON.stringify(data), {status: 200, headers: {'Content-Type': 'application/json'}});
  }));
  render(<Provider store={store()}><App/></Provider>);
  for (const name of ['Overview', 'Contacts', 'Inventory', 'Transactions', 'Accounts', 'Management', 'Resources', 'Search']) {
    await waitFor(() => expect(screen.getByRole('navigation', {name: 'Main navigation'}).querySelectorAll('button').length).toBe(8));
    expect(screen.getByRole('button', {name})).toBeTruthy();
  }
  fireEvent.click(screen.getByRole('button', {name: 'Inventory'}));
  await waitFor(() => expect(screen.getByText('100')).toBeTruthy());
  expect(screen.getByText('Issued')).toBeTruthy();
  expect(screen.queryByRole('button', {name: 'Add Payment'})).toBeNull();
});

it('lets a migrated Admin explicitly create a Department rather than auto-seeding one', async () => {
  let created = false;
  const postBodies: unknown[] = [];
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const headers = {'Content-Type': 'application/json'};
    if (request.url.includes('/auth/me')) return new Response(JSON.stringify({id: '507f1f77bcf86cd799439011', username: 'admin@example.org', role: 'admin', mode: 'standard', departmentIds: [], activeDepartmentId: null}), {status: 200, headers});
    if (request.url.includes('/auth/permissions')) return new Response(JSON.stringify({activeDepartmentId: null, visible: ['admin.departments.view', 'admin.departments.manage']}), {status: 200, headers});
    if (request.url.includes('/admin/departments') && request.method === 'POST') {
      postBodies.push(await request.json()); created = true;
      return new Response(JSON.stringify({id: '507f1f77bcf86cd799439012', name: 'Field Executive', category: 'field-executive', version: 0}), {status: 201, headers});
    }
    if (request.url.includes('/admin/departments')) return new Response(JSON.stringify({departments: created ? [{id: '507f1f77bcf86cd799439012', name: 'Field Executive', category: 'field-executive', version: 0}] : [], unmappedLabels: []}), {status: 200, headers});
    if (request.url.includes('/admin/users') || request.url.includes('/admin/history') || request.url.includes('/permissions/catalog')) return new Response(JSON.stringify([]), {status: 200, headers});
    if (request.url.includes('/admin/access-templates')) return new Response(JSON.stringify({grants: []}), {status: 200, headers});
    return new Response(JSON.stringify({code: 'NOT_FOUND'}), {status: 404, headers});
  }));
  render(<Provider store={store()}><App/></Provider>);
  await waitFor(() => expect(screen.getByRole('button', {name: 'Create Department'})).toBeTruthy());
  expect(postBodies).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Field Executive'}});
  fireEvent.change(screen.getByLabelText('Category'), {target: {value: 'field-executive'}});
  fireEvent.click(screen.getByRole('button', {name: 'Create Department'}));
  await waitFor(() => expect(postBodies).toEqual([{name: 'Field Executive', category: 'field-executive'}]));
});

it.each([{isAdmin: true, expected: true}, {isAdmin: false, expected: false}])(
  'shows the administrative Non-Field Bill action only to an authorized Admin ($isAdmin)', async ({isAdmin, expected}) => {
    vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
      const path = new URL(request.url).pathname;
      const data = path === '/api/v1/auth/me'
        ? {id: '507f1f77bcf86cd799439011', username: 'fixture@example.org', role: isAdmin ? 'admin' : 'staff', mode: 'standard', departmentIds: [], activeDepartmentId: null}
        : path === '/api/v1/auth/permissions'
          ? {activeDepartmentId: null, profileId: null, category: 'other', isAdmin, restrictedProfileOnly: false,
              visible: ['transactions.bills'], operable: ['transactions.bills']}
          : {profiles: []};
      return new Response(JSON.stringify(data), {status: 200, headers: {'Content-Type': 'application/json'}});
    }));
    render(<Provider store={store()}><App/></Provider>);
    await waitFor(() => expect(screen.getByRole('button', {name: 'Bills'})).toBeTruthy());
    fireEvent.click(screen.getByRole('button', {name: 'Bills'}));
    await waitFor(() => expect(screen.getByRole('button', {name: 'Field / Field Executive'})).toBeTruthy());
    expect(!!screen.queryByRole('button', {name: 'Non Field / Other Departments'})).toBe(expected);
  },
);
