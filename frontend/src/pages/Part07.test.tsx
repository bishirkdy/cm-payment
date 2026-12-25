// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {Provider} from 'react-redux';
import {configureStore} from '@reduxjs/toolkit';
import {DigitalPaymentPanel} from './Part07';
import {api} from '../store';

afterEach(() => {cleanup(); vi.unstubAllGlobals();});

it('selects an allocated Book, Customer and Purpose for an Office Payment without showing Admin controls', async () => {
  const submitted: Array<Record<string, unknown>> = [];
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const path = new URL(request.url).pathname;
    let body: unknown = {};
    if (path === '/api/v1/digital-payments' && request.method === 'GET') body = {
      permissions: {payment: true, createPayment: true, customers: true, collection: true, handover: true,
        purpose: true, purposeOverview: false, managePurpose: false, manageBooks: false},
      profiles: [{id: '507f1f77bcf86cd799439011', legacyId: 'OFFICE-1', name: 'Office One'}],
    };
    else if (path === '/api/v1/digital-payments/books') body = {books: [{id: '507f1f77bcf86cd799439012', bookNo: '10', type: 'Donation', nextLeaf: 101, remaining: 2}]};
    else if (path === '/api/v1/digital-payments/customers') body = {customers: [{id: '507f1f77bcf86cd799439013', name: 'Donor', mobile: '123', ownerProfileLegacyId: 'OFFICE-2'}]};
    else if (path === '/api/v1/digital-payments/purposes') body = {purposes: [{id: '507f1f77bcf86cd799439014', name: 'Building'}]};
    else if (path === '/api/v1/digital-payments/receipts' && request.method === 'GET') body = {receipts: []};
    else if (path === '/api/v1/digital-payments/receipts' && request.method === 'POST') {
      submitted.push(await request.json() as Record<string, unknown>);
      body = {created: true, receipt: {id: '507f1f77bcf86cd799439015', receiptNumber: '10/101', bookNo: '10', leaf: 101,
        date: '2026-12-25', customerName: 'Donor', customerMobile: '123', customerPlace: '', profileLegacyId: 'OFFICE-1',
        cashPaise: 1250, bankPaise: 200, totalPaise: 1450, purposes: [{name: 'Building', amountPaise: 1450}]}};
    }
    return new Response(JSON.stringify(body), {status: 200, headers: {'Content-Type': 'application/json'}});
  }));
  const store = configureStore({reducer: {[api.reducerPath]: api.reducer}, middleware: get => get().concat(api.middleware)});
  render(<Provider store={store}><DigitalPaymentPanel permissions={{activeDepartmentId: null, profileId: 'OFFICE-1', category: 'office',
    restrictedProfileOnly: true, visible: ['transactions.digitalPayment'], operable: ['transactions.digitalPayment']}}/></Provider>);
  await waitFor(() => expect(screen.getByRole('option', {name: /Donation 10/})).toBeTruthy());
  expect(screen.queryByRole('button', {name: 'Purpose'})).toBeNull();
  expect(screen.queryByRole('button', {name: 'Digital Books'})).toBeNull();
  fireEvent.change(screen.getByLabelText('Allocated Digital Book'), {target: {value: '507f1f77bcf86cd799439012'}});
  await waitFor(() => expect(screen.getByRole('option', {name: /Donor/})).toBeTruthy());
  fireEvent.change(screen.getByLabelText('Digital Customer'), {target: {value: '507f1f77bcf86cd799439013'}});
  fireEvent.change(screen.getByLabelText('Receipt Purpose'), {target: {value: '507f1f77bcf86cd799439014'}});
  fireEvent.change(screen.getByLabelText('Cash'), {target: {value: '12.50'}});
  fireEvent.change(screen.getByLabelText('Bank'), {target: {value: '2'}});
  fireEvent.click(screen.getByRole('button', {name: 'Save Digital Payment'}));
  await waitFor(() => expect(submitted).toHaveLength(1));
  expect(submitted[0]).toMatchObject({profileId: 'OFFICE-1', bookId: '507f1f77bcf86cd799439012', leaf: 101,
    customerId: '507f1f77bcf86cd799439013', cash: '12.50', bank: '2', purposes: [{purposeId: '507f1f77bcf86cd799439014'}]});
});
