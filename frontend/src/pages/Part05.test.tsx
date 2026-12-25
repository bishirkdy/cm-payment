// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {Provider} from 'react-redux';
import {configureStore} from '@reduxjs/toolkit';
import {InventoryBoxesPanel, ProfileBoxesPanel} from './Part05';
import {api, type Permissions} from '../store';

const profile = {id: '507f1f77bcf86cd799439021', legacyId: 'FE-1', name: 'Field Fixture', mobile: '555', status: 'Active'};
const customer = {id: '507f1f77bcf86cd799439022', legacyId: 'C-1', name: 'Test Customer', mobile: '777',
  ownerProfileLegacyId: 'FE-2', ownerProfileName: 'Other Field', originalOwnerLegacyId: 'FE-2', createdByProfileLegacyId: 'FE-2',
  status: 'Active', boxCount: 1, boxAccount: [{id: 'U-OLD', serial: 'S0', type: 'SMALL', condition: 'Fresh', boxNo: ''}], address: 'Test Street', landmark: '', date: ''};
const unit = {id: '507f1f77bcf86cd799439023', legacyId: 'U-1', type: 'SMALL', serial: 'S1', boxNo: '', condition: 'Fresh',
  status: 'Profile Issued', location: 'profile', profileLegacyId: 'FE-1', customerLegacyId: '', holder: 'Field Fixture',
  profileName: 'Field Fixture', customerName: '', customerMobile: '', issueDate: '2026-01-01', receivedDate: '2026-01-01',
  lostDate: '', lostReturned: false, lostReason: '', lostReturnDate: '', unverified: false};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});
const newStore = () => configureStore({reducer: {[api.reducerPath]: api.reducer}, middleware: getDefault => getDefault().concat(api.middleware)});
afterEach(() => {cleanup(); vi.unstubAllGlobals();});

it('shows all required Profile Boxes subheadings and sends a cross-owner Customer Issue from the actual Profile stock', async () => {
  const sent: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const url = new URL(request.url);
    if (url.pathname === '/api/v1/auth/me') return json({role: 'staff', mode: 'standard', username: 'field', profileId: 'FE-1'});
    if (url.pathname === '/api/v1/boxes/orders') return json({orders: [], types: [], vendors: [], permissions: {manage: false}});
    if (url.pathname === '/api/v1/boxes/customers') return json({customers: [customer], total: 1});
    if (url.pathname === '/api/v1/boxes/units') return json({units: [unit], total: 1, summary: {}});
    if (url.pathname === '/api/v1/boxes/customer-issue' && request.method === 'POST') {
      sent.push(await request.json() as Record<string, unknown>);
      return json({action: 'Issue', units: [{id: 'U-1'}]}, 201);
    }
    return json({code: 'NOT_FOUND'}, 404);
  }));
  const caps = ['orders', 'customerIssue', 'customerReturn', 'addCollection', 'issued', 'history', 'customers', 'collectionTracking', 'collectedByOthers'];
  const permissions: Permissions = {activeDepartmentId: 'D1', profileId: 'FE-1', restrictedProfileOnly: true,
    visible: caps.map(cap => `inventory.boxes.${cap}`), operable: ['inventory.boxes.customerIssue']};
  render(<Provider store={newStore()}><ProfileBoxesPanel profileId={profile.legacyId} permissions={permissions}/></Provider>);
  for (const heading of ['Order', 'Customer Box Issue', 'Customer Box Return', 'Add Collection', 'Issued Boxes', 'Box History',
    'Customers', 'Collection Tracking', 'Collected by Others']) {
    expect(screen.getAllByRole('button', {name: heading}).length).toBeGreaterThan(0);
  }
  expect(screen.queryByRole('button', {name: 'Create Type'})).toBeNull();
  fireEvent.click(screen.getByRole('button', {name: 'Customer Box Issue'}));
  fireEvent.change(screen.getByLabelText('Search Customer'), {target: {value: 'Test'}});
  await waitFor(() => expect(screen.getByRole('option', {name: /Test Customer/})).toBeTruthy());
  fireEvent.click(screen.getByRole('option', {name: /Test Customer/}));
  await waitFor(() => expect(screen.getByLabelText('Select S1')).toBeTruthy());
  fireEvent.click(screen.getByLabelText('Select S1'));
  fireEvent.click(screen.getByRole('button', {name: 'Issue (1)'}));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).toMatchObject({profileId: 'FE-1', customerId: 'C-1', unitIds: ['U-1']});
  expect(String(sent[0].operationId).length).toBeGreaterThan(8);
  await waitFor(() => expect(screen.getByText('Issue saved for 1 Box(es).')).toBeTruthy());
});

it('shows Inventory → Boxes Collected by Others with owner, collector and time, without view-only mutation controls', async () => {
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const url = new URL(request.url);
    if (url.pathname === '/api/v1/auth/me') return json({role: 'staff', mode: 'standard', username: 'office'});
    if (url.pathname === '/api/v1/boxes/profiles') return json([]);
    if (url.pathname === '/api/v1/boxes/collections/by-others') return json({rows: [{id: 'BC-1', date: '2026-03-01', time: '11:15:00',
      customerId: 'C-1', customerName: 'Test Customer', mobile: '777', ownerProfileLegacyId: 'FE-1', ownerProfileName: 'Original Owner',
      collectedByLegacyId: 'FE-2', collectedByName: 'Actual Collector', amountPaise: 1234}], totalPaise: 1234});
    return json({rows: [], totalPaise: 0});
  }));
  const permissions: Permissions = {activeDepartmentId: 'D1', profileId: null, restrictedProfileOnly: false,
    visible: ['inventory.boxes.collectedByOthers'], operable: []};
  render(<Provider store={newStore()}><InventoryBoxesPanel permissions={permissions}/></Provider>);
  expect(screen.getByText('Inventory → Boxes')).toBeTruthy();
  await waitFor(() => expect(screen.getByText('Actual Collector')).toBeTruthy());
  expect(screen.getByText('Original Owner')).toBeTruthy();
  expect(screen.getByText('11:15:00')).toBeTruthy();
  expect(screen.queryByRole('button', {name: 'Add'})).toBeNull();
  expect(screen.queryByRole('button', {name: 'Profile Issue'})).toBeNull();
});
