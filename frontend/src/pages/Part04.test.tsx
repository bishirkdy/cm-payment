// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {Provider} from 'react-redux';
import {configureStore} from '@reduxjs/toolkit';
import {App} from './App';
import {ProfileWorkspace} from './Part02';
import {api} from '../store';

const profileId = '507f1f77bcf86cd799439021';
const billId = '507f1f77bcf86cd799439022';
const letterId = '507f1f77bcf86cd799439023';
const departmentId = '507f1f77bcf86cd799439012';
const profile = {id: profileId, legacyId: 'FE-1', name: 'Fixture Field', mobile: '555', status: 'Active', advancePaise: 0, version: 1, periods: [1], departmentId};
const config = {profileId, profileLegacyId: 'FE-1', periods: [1], activeGroups: ['G1'], persisted: true, version: 1, updatedAt: null,
  config: {generalCommissionOneBps: 1000, generalCommissionTwoBps: 0, generalAllowanceOneBps: 500, generalAllowanceTwoBps: 0,
    specialCommissions: [{specialId: 'S1', name: 'Festival', group: 'G1', percentBps: 200, percent: '2'}]},
  percentages: {generalCommissionOne: '10', generalCommissionTwo: '0', generalAllowanceOne: '5', generalAllowanceTwo: '0'},
  enabled: {G1: true}, history: [], permissions: {view: true, editGeneralCommission: true, editSpecialCommission: true, editAllowance: true}};
const thresholds = {key: 'default', persisted: true, version: 1, updatedAt: null,
  thresholds: {c1Paise: 10000000, c2Paise: 8000000, c3Paise: 6000000, c4Paise: 4000000, c5Paise: 3500000},
  display: {c1Paise: '100000', c2Paise: '80000', c3Paise: '60000', c4Paise: '40000', c5Paise: '35000'}, history: []};
const letter = {id: letterId, operationId: 'LETTER-OP', profileId, profileLegacyId: 'FE-1', billId, financialId: billId,
  note: 'Debt approval', status: 'Attached', attachedBy: null, doneBy: null, doneAt: null, usedAt: null, usedByIssueId: null,
  events: [], createdAt: '2026-03-02T10:00:00.000Z', updatedAt: null,
  attachment: {fileName: 'approval.pdf', mimeType: 'application/pdf', sizeBytes: 8, sha256: 'test'}};
const calculation = {ruleVersion: 1, billDate: '2026-03-02', periods: [1], totalCollectionPaise: 80000, commissionPaise: 8000,
  calculatedAllowancePaise: 4000, allowancePaise: 0, netAmountPaise: 72000, bankAmountPaise: 0, advanceDuePaise: 0,
  balanceDuePaise: 30000, expectedCashReceiptPaise: 72000, cashReceiptPaise: 50000, advancePaidPaise: 0,
  balancePaidPaise: 0, previousBalancePaidPaise: 0, debtPaidComponentPaise: 0, newDebtPaise: 22000, closingAdvancePaise: 0,
  closingBalancePaise: 30000, manualCashOverrideApplied: true, autoDebtDeductionApplied: true, deductions: [],
  totalOverdueWithheldPaise: 2000, totalDebtWithheldPaise: 0, totalManualZeroWithheldPaise: 2000,
  configSnapshot: {}, thresholdSnapshot: {}, lineCount: 1,
  groups: [{group: 'G1', period: 1, active: true, collectionPaise: 80000, generalCollectionPaise: 80000, specialCollectionPaise: 0,
    generalCommissionPercentBps: 1000, generalCommissionPaise: 8000, specialCommissions: [], commissionPaise: 8000,
    netAfterCommissionPaise: 72000, generalAllowancePercentBps: 500, calculatedAllowancePaise: 4000,
    overdueWithheldPaise: 2000, manualZeroWithheldPaise: 2000, debtWithheldPaise: 0, allowancePaise: 0,
    netAfterAllowancePaise: 72000, lateCollectionPaise: 80000,
    category: {group: 'G1', period: 1, active: true, baseCategory: 'C3', category: 'C3X', xClassification: true,
      reason: 'Overdue books were included.', timelyCumulativePaise: 0, lateCollectionPaise: 80000, chains: []},
    deductionReasons: [{code: 'overdue', group: 'G1', reason: 'Overdue return', amountPaise: 2000},
      {code: 'manualZero', group: 'G1', reason: 'Manual exception', amountPaise: 2000}]}]};
const financial = {id: billId, billId, billLegacyId: 'BL-FE-1', profileId, profileLegacyId: 'FE-1', operationId: 'COMPLETE-OP',
  status: 'Completed', billDate: '2026-03-02', currentVersion: 1, completedAt: null, completedBy: null, createdAt: null,
  updatedAt: null, versionCount: 1, calculation, input: null, versions: []};
const bill = {id: billId, legacyId: 'BL-FE-1', billNo: 'FB-1', date: '02/03/2026', dateIso: '2026-03-02', billType: 'Field',
  status: 'Pending', completionDate: null, periods: [1], lines: [], financial: null};
const line = {itemKey: 'BK-1', issueId: 'I-1', bookLegacyId: 'BK-1', number: '101', group: 'G1', period: 1,
  issueDate: '2026-01-01', deadlineDate: '2026-02-10', returnDate: '2026-03-02', collectionPaise: 80000, status: 'Returned'};
const permissions = {view: true, process: true, reviseDate: true, manualOverrides: true, configureGeneralCommission: true,
  configureSpecialCommission: true, configureAllowance: true, configureThresholds: true, permissionLetterAttach: true, permissionLetterDone: true};
const workbench = {profile, department: {id: departmentId, name: 'Field Operations', category: 'office'}, config, thresholds,
  financeSummary: {periods: [1], generalCommission: [], generalAllowance: [], specialCommissions: []},
  bills: [bill], financials: [], permissionLetters: [letter], categories: [], latestCategories: [], outstandingOverdueCount: 1,
  report: {completedBills: 1, totalCashReceiptPaise: 50000, totalCommissionPaise: 8000, totalAllowancePaise: 0,
    permissionLetters: 1, usedPermissionLetters: 0, outstandingDebtPaise: 30000}, permissions};

function store() {return configureStore({reducer: {[api.reducerPath]: api.reducer}, middleware: g => g().concat(api.middleware)});}
afterEach(() => {cleanup(); vi.unstubAllGlobals();});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});
type Handler = (request: Request) => Promise<Response | undefined> | Response | undefined;
function mockApi(handler: Handler = () => undefined, overrides: {workbench?: typeof workbench; detail?: Record<string, unknown>} = {}) {
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const response = await handler(request);
    if (response) return response;
    const path = new URL(request.url).pathname;
    if (path === '/api/v1/auth/me') return json({id: '507f1f77bcf86cd799439011', username: 'admin@example.org', role: 'admin', mode: 'standard', departmentIds: [departmentId], activeDepartmentId: departmentId});
    if (path === '/api/v1/auth/permissions') return json({activeDepartmentId: departmentId, profileId: null, restrictedProfileOnly: false,
      visible: ['transactions.bills'], operable: ['transactions.bills']});
    if (path === '/api/v1/departments') return json([]);
    if (path === '/api/v1/finance/reports') return json({generatedAt: '2026-03-02', profiles: [profile], financials: [], permissionLetters: [letter], categories: []});
    if (path.endsWith('/finance-workbench')) return json(overrides.workbench ?? workbench);
    if (path === `/api/v1/field-bills/${billId}`) return json(overrides.detail ?? {bill, lines: [line], config, thresholds, financial: null, storedInput: null, permissions: {process: true, reviseDate: true}});
    return json({code: 'NOT_FOUND'}, 404);
  }));
}
async function openFinance() {
  render(<Provider store={store()}><App/></Provider>);
  await waitFor(() => expect(screen.getByRole('button', {name: 'Bills'})).toBeTruthy());
  fireEvent.click(screen.getByRole('button', {name: 'Bills'}));
  await waitFor(() => expect(screen.getByRole('button', {name: /Fixture Field/})).toBeTruthy());
  fireEvent.click(screen.getByRole('button', {name: /Fixture Field/}));
  await waitFor(() => expect(screen.getByRole('heading', {name: 'Finance Settings for Fixture Field'})).toBeTruthy());
}

it('maintains General and Special Commission and Allowance under Profile Salary Information', async () => {
  let saved: Record<string, unknown> | null = null;
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    const path = new URL(request.url).pathname;
    if (path === `/api/v1/profiles/${profileId}/sections`) return json({profile, sections: [{key: 'salary', label: 'Salary Information', legacySection: 'salary', capability: 'contacts.profile.salary', data: {salaryGroups: ['G1']}}], visibleCapabilities: ['contacts.profile.salary']});
    if (path === `/api/v1/profiles/${profileId}/finance-config` && request.method === 'GET') return json(config);
    if (path === `/api/v1/profiles/${profileId}/finance-config` && request.method === 'PUT') {
      saved = await request.json() as Record<string, unknown>;
      return json({changed: true, config});
    }
    return json({code: 'NOT_FOUND'}, 404);
  }));
  render(<Provider store={store()}><ProfileWorkspace profileId={profileId} permissions={{activeDepartmentId: departmentId, profileId: null, restrictedProfileOnly: false,
    visible: ['contacts.profile.salary', 'contacts.profile.commission.general', 'contacts.profile.commission.special', 'contacts.profile.allowance'],
    operable: ['contacts.profile.commission.general', 'contacts.profile.commission.special', 'contacts.profile.allowance']}}/></Provider>);
  await waitFor(() => expect(screen.getByRole('heading', {name: 'Finance Settings for Fixture Field'})).toBeTruthy());
  expect(screen.getByRole('heading', {name: 'Salary Information'})).toBeTruthy();
  fireEvent.change(screen.getByLabelText('General Commission One (%)'), {target: {value: '11'}});
  fireEvent.click(screen.getByRole('button', {name: 'Save Finance Settings'}));
  await waitFor(() => expect(saved).not.toBeNull());
  expect(saved).toMatchObject({generalCommissionOne: '11', generalAllowanceOne: '5', specialCommissions: [{name: 'Festival'}]});
});

it('opens Finance using Bill permissions alone and saves authorized Commission, Allowance, Special Commission and threshold versions', async () => {
  const configBodies: Record<string, unknown>[] = [];
  const thresholdBodies: Record<string, unknown>[] = [];
  mockApi(async request => {
    const path = new URL(request.url).pathname;
    if (request.method === 'PUT' && path.endsWith('/finance-config')) {
      configBodies.push(await request.json() as Record<string, unknown>);
      return json({changed: true, config});
    }
    if (request.method === 'PUT' && path === '/api/v1/finance/thresholds') {
      thresholdBodies.push(await request.json() as Record<string, unknown>);
      return json({changed: true, thresholds});
    }
  });
  await openFinance();
  expect((fetch as ReturnType<typeof vi.fn>).mock.calls.some(call => new URL((call[0] as Request).url).pathname === '/api/v1/profiles')).toBe(false);
  fireEvent.change(screen.getByLabelText('General Commission One (%)'), {target: {value: '12'}});
  fireEvent.change(screen.getByLabelText('General Allowance One (%)'), {target: {value: '6'}});
  fireEvent.change(screen.getByLabelText('Special Commission 1 (%)'), {target: {value: '3'}});
  fireEvent.click(screen.getByRole('button', {name: 'Save Finance Settings'}));
  await waitFor(() => expect(configBodies).toHaveLength(1));
  expect(configBodies[0]).toMatchObject({generalCommissionOne: '12', generalAllowanceOne: '6', specialCommissions: [{name: 'Festival', percent: '3'}]});
  expect(typeof configBodies[0].operationId).toBe('string');
  fireEvent.change(screen.getByLabelText('C1 Threshold (paise)'), {target: {value: '11000000'}});
  fireEvent.click(screen.getByRole('button', {name: 'Save Category Thresholds'}));
  await waitFor(() => expect(thresholdBodies).toHaveLength(1));
  expect(thresholdBodies[0]).toMatchObject({c1Paise: 11000000, c2Paise: 8000000});
});

it('calculates a late Field Bill with a manual zero and cash override, and reuses the operation ID after a failed confirmation', async () => {
  const calculations: Record<string, unknown>[] = [];
  const completions: Record<string, unknown>[] = [];
  mockApi(async request => {
    const path = new URL(request.url).pathname;
    if (path.endsWith('/calculate')) {
      calculations.push(await request.json() as Record<string, unknown>);
      return json({profile, billId, calculation, input: {}});
    }
    if (path.endsWith('/complete')) {
      completions.push(await request.json() as Record<string, unknown>);
      return completions.length === 1 ? json({code: 'TEMPORARY_FAILURE'}, 503) : json({financial, created: true}, 201);
    }
  });
  await openFinance();
  fireEvent.click(screen.getByRole('button', {name: 'Process Field Bill FB-1'}));
  await waitFor(() => expect(screen.getByLabelText('Collection for book 101')).toBeTruthy());
  await waitFor(() => expect((screen.getByLabelText('Collection for book 101') as HTMLInputElement).value).toBe('800'));
  expect(screen.getAllByText('Overdue').length).toBeGreaterThan(0);
  fireEvent.click(screen.getByLabelText('Manually zero G1 Allowance'));
  fireEvent.change(screen.getByLabelText('Zero G1 Allowance Reason'), {target: {value: 'Manual exception'}});
  fireEvent.change(screen.getByLabelText('Festival Collection'), {target: {value: '100'}});
  fireEvent.change(screen.getByLabelText('Manual Cash Receipt (optional)'), {target: {value: '500'}});
  fireEvent.click(screen.getByRole('button', {name: 'Recalculate Field Bill'}));
  expect(screen.queryByRole('alert')?.textContent ?? null).toBeNull();
  await waitFor(() => expect(calculations).toHaveLength(1));
  expect(calculations[0]).toMatchObject({billDate: '2026-03-02', manualCashReceiptPaise: 50000,
    lineAmounts: [{itemKey: 'BK-1', collectionPaise: 80000}], manualZero: {G1: {enabled: true, reason: 'Manual exception'}},
    specialCollections: [{specialId: 'S1', group: 'G1', collectionPaise: 10000}]});
  expect(screen.getByRole('heading', {name: 'Commission and Allowance'})).toBeTruthy();
  expect(screen.getByText('C3X')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Bank Amount'), {target: {value: '1'}});
  expect((screen.getByLabelText('Manual Cash Receipt (optional)') as HTMLInputElement).value).toBe('');
  fireEvent.change(screen.getByLabelText('Manual Cash Receipt (optional)'), {target: {value: '450'}});
  fireEvent.click(screen.getByRole('button', {name: 'Recalculate Field Bill'}));
  await waitFor(() => expect(calculations).toHaveLength(2));
  expect(calculations[1]).toMatchObject({manualCashReceiptPaise: 45000, bankPaise: 100, specialCollections: [{specialId: 'S1', group: 'G1', collectionPaise: 10000}]});
  fireEvent.click(screen.getByRole('button', {name: 'Confirm Bill'}));
  await waitFor(() => expect(completions).toHaveLength(1));
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', {name: 'Confirm Bill'}));
  await waitFor(() => expect(completions).toHaveLength(2));
  expect(completions[1].operationId).toBe(completions[0].operationId);
  expect(screen.getByText(/Field Bill completed and financial history preserved/)).toBeTruthy();
});

it('retains saved collection values during an authorized Bill Date revision and shows Finance Reports', async () => {
  let revision: Record<string, unknown> | null = null;
  const storedInput = {lines: [{itemKey: 'BK-1', collectionPaise: 12345}], specialCollections: [{specialId: 'S1', group: 'G1', collectionPaise: 2000}],
    manualCashReceiptPaise: 50000, bankPaise: 300, previousAdvancePaise: 1000, previousBalancePaise: 0,
    manualZero: {G1: {enabled: true, reason: 'Previously zeroed'}}};
  mockApi(async request => {
    const path = new URL(request.url).pathname;
    if (path.endsWith('/revise')) {
      revision = await request.json() as Record<string, unknown>;
      return json({financial: {...financial, billDate: '2026-03-03', currentVersion: 2}, changed: true});
    }
  }, {detail: {bill, lines: [line], config, thresholds, financial, storedInput, permissions: {process: true, reviseDate: true}}});
  await openFinance();
  fireEvent.click(screen.getByRole('button', {name: 'Process Field Bill FB-1'}));
  await waitFor(() => expect(screen.getByLabelText('Collection for book 101')).toBeTruthy());
  expect((screen.getByLabelText('Collection for book 101') as HTMLInputElement).value).toBe('123.45');
  expect((screen.getByLabelText('Manual Cash Receipt (optional)') as HTMLInputElement).value).toBe('500');
  fireEvent.change(screen.getByLabelText('Bill Date'), {target: {value: '2026-03-03'}});
  fireEvent.click(screen.getByRole('button', {name: 'Revise Bill Date'}));
  await waitFor(() => expect(revision).not.toBeNull());
  expect(revision).toMatchObject({billDate: '2026-03-03', lineAmounts: [{itemKey: 'BK-1', collectionPaise: 12345}],
    specialCollections: [{specialId: 'S1', group: 'G1', collectionPaise: 2000}], manualZero: {G1: {enabled: true, reason: 'Previously zeroed'}}});
  expect(revision).not.toHaveProperty('manualCashReceiptPaise');
  fireEvent.click(screen.getByRole('button', {name: 'Show Finance Reports'}));
  await waitFor(() => expect(screen.getByLabelText('Search Finance Reports')).toBeTruthy());
  expect(screen.getByText('approval.pdf')).toBeTruthy();
});

it('attaches a PDF Permission Letter to outstanding Debt, retrieves the attachment and confirms Done', async () => {
  let attachment: Record<string, unknown> | null = null;
  let doneCount = 0;
  const opened = vi.fn();
  vi.stubGlobal('open', opened);
  mockApi(async request => {
    const path = new URL(request.url).pathname;
    if (path.endsWith('/permission-letters') && request.method === 'POST') {
      attachment = await request.json() as Record<string, unknown>;
      return json({permissionLetter: letter, created: true}, 201);
    }
    if (path === `/api/v1/permission-letters/${letterId}/attachment`) return json({letter, contentBase64: 'JVBERi0xLjQ='});
    if (path === `/api/v1/permission-letters/${letterId}/done`) {doneCount++; return json({permissionLetter: {...letter, status: 'Done'}, changed: true});}
  });
  await openFinance();
  fireEvent.change(screen.getByLabelText('Permission Letter Attachment'), {target: {files: [new File(['%PDF-1.4'], 'approval2.pdf', {type: 'application/pdf'})]}});
  await waitFor(() => expect(screen.getByText(/Ready to attach: approval2.pdf/)).toBeTruthy());
  fireEvent.change(screen.getByLabelText('Permission Letter Note'), {target: {value: 'Debt approved'}});
  fireEvent.click(screen.getByRole('button', {name: 'Attach Permission Letter'}));
  await waitFor(() => expect(attachment).not.toBeNull());
  expect(attachment).toMatchObject({fileName: 'approval2.pdf', mimeType: 'application/pdf', note: 'Debt approved', contentBase64: 'JVBERi0xLjQ='});
  fireEvent.click(screen.getByRole('button', {name: 'View Permission Letter Attachment'}));
  await waitFor(() => expect(opened).toHaveBeenCalledWith('data:application/pdf;base64,JVBERi0xLjQ=', '_blank', 'noopener,noreferrer'));
  fireEvent.click(screen.getByRole('button', {name: 'Permission Letter Done'}));
  await waitFor(() => expect(doneCount).toBe(1));
});
