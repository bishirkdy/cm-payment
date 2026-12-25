import {configureStore} from '@reduxjs/toolkit';
import {createApi, fetchBaseQuery} from '@reduxjs/toolkit/query/react';
import {notificationMiddleware, notificationsReducer} from './notifications';

export interface Profile {id: string; legacyId?: string | null; name: string; mobile: string; status: string; advancePaise: number; version: number; legacyDepartmentLabel?: string | null; departmentId?: string | null; periods?: number[]}
export interface Payment {id: string; date: string; name: string; amountPaise: number; totalAdvancePaise: number; note: string}
export interface User {id?: string; username: string; role: string; mode: 'legacy-readonly' | 'standard'; departmentIds?: string[]; activeDepartmentId?: string | null}
export interface ReceiveInput {operationId: string; profileId: string; date: string; cashAmount: string; voucherAmount: string; description: string; note: string}
export type LegacyRecordKind = 'people' | 'books' | 'boxes' | 'bills' | 'archivedBills' | 'payments' | 'paymentsProfileSheet' | 'bookIssues' | 'pressOrders' | 'handovers' | 'officeStocks220';
export interface LegacySummary {profiles: number; people: number; books: number; boxes: number; bills: number; archivedBills: number; payments: number; paymentsProfileSheet: number; bookIssues: number; pressOrders: number; handovers: number; officeStocks220: number}
export type LegacySearchKind = 'locations' | 'book' | 'leaf';
export interface Department {id: string; name: string; category: string | null; version: number; previousNames?: {name: string; changedAt: string}[]}
export interface LabelCount {name: string; count: number}
export interface DepartmentLabelMapping {label: string; departmentId: string; departmentName: string | null}
export interface AdminDepartments {departments: Department[]; mappings: DepartmentLabelMapping[]; labels: LabelCount[]; unmappedLabels: LabelCount[]}
export interface PermissionGrant {nodeId: string; level: 'none' | 'view' | 'full' | 'custom'; scope: 'ownProfile' | 'ownDepartment' | 'selectedDepartments' | 'allApplicable'; selectedDepartmentIds: string[]; functions: string[]}
export interface AdminUser {id: string; name: string; role: string; profileId: string | null; departmentIds: string[]; activeDepartmentId: string | null}
export interface AdminProfile {legacyId: string; name: string; mobile: string; departmentId: string | null}
export interface ProvisionUserInput {username: string; email?: string; password: string; departmentIds: string[];
  profile: {kind: 'existing'; legacyId: string} | {kind: 'new'; name: string; mobile: string; departmentId: string}}
export interface Permissions {activeDepartmentId: string | null; profileId: string | null; category?: string | null; restrictedProfileOnly: boolean; isAdmin?: boolean; visible: string[]; operable: string[]}
export interface ProfileSection {key: string; label: string; legacySection: string; capability: string; data: unknown}
export interface ProfileSectionsResponse {profile: Profile; sections: ProfileSection[]; visibleCapabilities: string[]}
export interface CalendarIssueRow {issueId: string; bookLegacyId: string; number: string; type: string; issueDate: string; group: string | null; period: number | null; periodSource: string; currentStatus: string | null; dueDate: string | null; warningDate: string | null; daysSinceIssue: number | null; status: string; returned: boolean}
export interface CalendarData {today: string; thresholds: Record<string, {warningDays: number; dueDays: number}>; issues: CalendarIssueRow[]}
export interface AttendancePending {kind: string; legacyId: string; number: string; issueDate: string | null; dueDate: string | null; leftDays: number | null; overdueDays: number | null; text: string}
export interface AttendancePeriod {period: number; attended: boolean; latest: {date: string; billNo: string; billId: string; otherBills: Array<{date: string; billNo: string; billId: string}>} | null; rows: Array<{date: string; billNo: string; billId: string; otherBills: Array<{date: string; billNo: string; billId: string}>}>; pending: AttendancePending[]; pendingSummary: string}
export interface AttendanceData {periods: AttendancePeriod[]}
export interface BoxHistoryRow {date: string; returned: string; customerIssued: string; customerReturned: string; lostReturn: string; boxIssued: string; balance: string}
export interface CollectionTrackingRow {id: string; date: string; time?: string; customerName: string; mobile: string; amountPaise: number; collectedByName: string; ownerProfileName?: string}
export interface CollectedByOthersRow {date: string; time?: string; collector: string; customerName: string; mobile: string; amountPaise: number; ownerProfileName?: string}
export interface CollectionResponse<T> {profile: Profile; rows: T[]; totalPaise: number; from: string | null; to: string | null}
export interface ExportPayload {format: string; title: string; filename: string; generatedAt: string; headers: string[]; rows: Array<Array<string | number>>}
export interface SlrProfile extends Profile {department: {id: string; name: string; category: string}; eligible: boolean; outstandingAgreements: number}
export interface SlrAgreement {id: string; legacyId: string; profileId: string; profileName: string | null; serial: number; date: string; principalPaise: number; remainingPaise: number; installmentPaise: number; n: number; t: string; start: string; next: string; partialPaise: number; cycle: number; duePaise: number; overdue: boolean; version: number; creationReceipt: Record<string, unknown>; history: Array<{receiptId: string; date: string; capturedAt: string; cashPaise: number; voucherPaise: number; transferPaise: number; totalPaise: number; appliedPaise: number; excessPaise: number; outstandingPaise: number; duePaiseBefore: number; installmentPaise: number; scheduleLabel: string; nextPayment: string; note: string}>}
export interface SlrAgreementsResponse {profile: Profile; eligibleForNewAgreement: boolean; categoryEligible: boolean; scheduleEligible: boolean; agreements: SlrAgreement[]}
export interface SlrPaymentResult {agreement: SlrAgreement; receipt: Record<string, string | number>}
export interface BookIssueProfileResult extends Profile {department: {id: string; name: string; category: string} | null; applicable: boolean; outstandingCount: number; periodsConfigured: boolean; periods: number[]}
export interface OutstandingBook {issueId: string; issueLegacyId: string; issueKind: string; issueDate: string; itemKey: string; bookLegacyId: string; number: string; type: string; serial: string; group: string | null; period: number | null; periodSource: string; deadlineDate: string | null; source: string}
export interface BookIssueOverdueFields {deadlineDate: string | null; returned: boolean; returnDate: string | null; overdueState: string; daysOverdue: number | null; overdue: boolean; timelyReturned: boolean; overdueReturned: boolean}
export interface BookIssueItem extends BookIssueOverdueFields {itemKey: string; bookLegacyId: string | null; number: string; type: string; serial: string; code: string; group: string | null; period: number | null; periodSource: string; deadlinePreserved: boolean; pendingReturn: boolean}
export interface BookIssueRecord {id: string; legacyId: string | null; operationId: string | null; issueDate: string; issueKind: string; urgentReason: string | null; totalBooks: number; returnedBooks: number; outstandingBooks: number; status: string; overdueCount: number; items: BookIssueItem[]}
export interface BookReturnRecord {id: string; operationId: string; status: 'Pending' | 'Completed'; date: string; completionDate: string | null; issueId: string | null; issueLegacyId: string | null; billId: string | null; billNo: string; billDate: string; billDateIso: string | null; billStatus: string; items: Array<{itemKey: string; bookLegacyId: string | null; number: string; type: string; serial: string; group: string | null; period: number | null; deadlineDate: string | null; overdueState: string}>}
export interface BookIssueAvailableBook {legacyId: string; bookNo: string; type: string; status: string; serial: string; code: string}
export interface BookIssueWorkbench {asOf: string; profile: Profile; department: {id: string; name: string; category: string} | null; applicable: boolean; periods: number[]; period: number | null;
  eligibility: {normalIssueAllowed: boolean; blocked: boolean; code: string | null; reason: string; outstandingCount: number; outstanding: OutstandingBook[]};
  urgent: {date: string; authorizedAt: string | null; usedAt: string | null; usedByIssueId: string | null; authorizationId: string | null};
  issues: BookIssueRecord[]; orphanOutstanding: OutstandingBook[]; returns: BookReturnRecord[]; pendingReturns: BookReturnRecord[]; pendingBills: number;
  availableBooks: BookIssueAvailableBook[];
  permissions?: {issue: boolean; urgent: boolean; return: boolean; configurePeriods: boolean}}
export interface BookIssueSelection {bookLegacyId: string; requestedGroup?: string | null}
export interface BookReturnInput {operationId: string; profileId: string; issueId: string; itemKeys: string[]; date: string; billDate?: string; billNo?: string; pending: boolean}
export interface FinanceSpecialCommission {specialId: string; name: string; group: string; percentBps: number; percent?: string; collectionPaise?: number; commissionPaise?: number; netPaise?: number}
export interface FinanceConfigResponse {profileId: string; profileLegacyId: string | null; periods: number[]; activeGroups: string[]; persisted: boolean; version: number; updatedAt: string | null;
  config: {generalCommissionOneBps: number; generalCommissionTwoBps: number; generalAllowanceOneBps: number; generalAllowanceTwoBps: number; specialCommissions: FinanceSpecialCommission[]};
  percentages: {generalCommissionOne: string; generalCommissionTwo: string; generalAllowanceOne: string; generalAllowanceTwo: string};
  enabled: Record<string, boolean>; history: Array<{version: number | null; operationId: string | null; changedBy: string | null; changedAt: string | null; config: unknown}>;
  permissions: {view: boolean; editGeneralCommission: boolean; editSpecialCommission: boolean; editAllowance: boolean}}
export interface FinanceThresholdsResponse {key: string; persisted: boolean; version: number; updatedAt: string | null;
  thresholds: {c1Paise: number; c2Paise: number; c3Paise: number; c4Paise: number; c5Paise: number};
  display: Record<string, string>; history: Array<{version: number | null; operationId: string | null; changedAt: string | null; thresholds: unknown; previousThresholds: unknown}>}
export interface FinanceCategoryResult {group: string; period: number; active: boolean; baseCategory: string; category: string; xClassification: boolean; reason: string; timelyCumulativePaise: number; lateCollectionPaise: number; chains: Array<{issueId: string; period: number; timelyPaise: number; baseCategory: string}>}
export interface FinanceGroupResult {group: string; period: number; active: boolean; collectionPaise: number; specialCollectionPaise: number; generalCollectionPaise: number; generalCommissionPercentBps: number; generalCommissionPaise: number;
  specialCommissions: FinanceSpecialCommission[]; commissionPaise: number; netAfterCommissionPaise: number; generalAllowancePercentBps: number; calculatedAllowancePaise: number; overdueWithheldPaise: number;
  manualZeroWithheldPaise: number; debtWithheldPaise: number; allowancePaise: number; netAfterAllowancePaise: number; lateCollectionPaise: number; category: FinanceCategoryResult;
  deductionReasons: Array<{code: string; group: string; reason: string; amountPaise: number}>}
export interface FinanceCalculation {ruleVersion: number; billDate: string; periods: number[]; groups: FinanceGroupResult[]; totalCollectionPaise: number; commissionPaise: number;
  calculatedAllowancePaise: number; allowancePaise: number; netAmountPaise: number; bankAmountPaise: number; advanceDuePaise: number; balanceDuePaise: number; expectedCashReceiptPaise: number;
  cashReceiptPaise: number; advancePaidPaise: number; balancePaidPaise: number; previousBalancePaidPaise: number; debtPaidComponentPaise: number; newDebtPaise: number; closingAdvancePaise: number;
  closingBalancePaise: number; manualCashOverrideApplied: boolean; autoDebtDeductionApplied: boolean; deductions: Array<{code: string; group: string; reason: string; amountPaise: number}>;
  totalOverdueWithheldPaise: number; totalDebtWithheldPaise: number; totalManualZeroWithheldPaise: number; configSnapshot: Record<string, unknown>; thresholdSnapshot: Record<string, number>; lineCount: number}
export interface FinanceFinancialRecord {id: string; billId: string | null; billLegacyId: string | null; profileId: string; profileLegacyId: string | null; operationId: string; status: string; billDate: string;
  currentVersion: number; completedAt: string | null; completedBy: string | null; createdAt: string | null; updatedAt: string | null; versionCount: number; calculation: FinanceCalculation | null;
  input: Record<string, unknown> | null; versions: Array<{version: number; kind: string | null; billDate: string; calculatedAt: string | null; calculatedBy: string | null; netAmountPaise: number | null; cashReceiptPaise: number | null}>}
export interface FinanceBillSummary {id: string; legacyId: string | null; billNo: string; date: string; dateIso: string | null; billType: string; status: string; completionDate: string | null; periods: number[];
  lines: Array<{bookLegacyId: string; number: string; type: string; group: string; issueDate: string; itemKey: string; period: number; deadlineDate: string | null}>; financial: FinanceFinancialRecord | null}
export interface PermissionLetterRecord {id: string; operationId: string; profileId: string; profileLegacyId: string | null; billId: string | null; financialId: string | null; note: string; status: string;
  attachedBy: string | null; doneBy: string | null; doneAt: string | null; usedAt: string | null; usedByIssueId: string | null; events: Array<Record<string, unknown>>; createdAt: string | null; updatedAt: string | null;
  attachment: {fileName: string; mimeType: string; sizeBytes: number; sha256: string}}
export interface FinanceCategoryHistory {id: string; profileId: string; profileLegacyId: string | null; group: string; period: number; billId: string; financialId: string; billDate: string; baseCategory: string; category: string; xClassification: boolean; reason: string; revision: number; createdAt: string | null}
export interface FinanceWorkbench {profile: Profile; department: {id: string; name: string; category: string} | null; config: FinanceConfigResponse; thresholds: FinanceThresholdsResponse;
  financeSummary: {periods: number[]; generalCommission: Array<{group: string; period: number; bps: number; percent: string}>; generalAllowance: Array<{group: string; period: number; bps: number; percent: string}>; specialCommissions: FinanceSpecialCommission[]};
  bills: FinanceBillSummary[]; financials: FinanceFinancialRecord[]; permissionLetters: PermissionLetterRecord[]; categories: FinanceCategoryHistory[]; latestCategories: FinanceCategoryHistory[];
  outstandingOverdueCount: number; report: {completedBills: number; totalCashReceiptPaise: number; totalCommissionPaise: number; totalAllowancePaise: number; permissionLetters: number; usedPermissionLetters: number; outstandingDebtPaise: number};
  permissions: {view: boolean; process: boolean; reviseDate: boolean; manualOverrides: boolean; configureGeneralCommission: boolean; configureSpecialCommission: boolean; configureAllowance: boolean;
    configureThresholds: boolean; permissionLetterAttach: boolean; permissionLetterDone: boolean}}
export interface FinanceBillLine {issueId: string; itemKey: string; bookLegacyId: string; number: string; group: string; period: number; issueDate: string; deadlineDate: string | null; returnDate: string | null; collectionPaise: number; status?: string}
export interface FinanceBillDetail {bill: {id: string; legacyId: string | null; billNo: string; date: string; dateIso: string | null; status: string; completionDate: string | null; billType: string; periods: number[]};
  lines: FinanceBillLine[]; config: FinanceConfigResponse; thresholds: FinanceThresholdsResponse; financial: FinanceFinancialRecord | null; storedInput: Record<string, unknown> | null;
  permissions: {process: boolean; reviseDate: boolean}}
export interface FinanceCalculationOptions {billDate?: string; lineAmounts?: Array<{itemKey: string; collectionPaise: number}>; specialCollections?: Array<{specialId: string; group: string; collectionPaise: number}>;
  manualCashReceiptPaise?: number | null; manualZero?: {G1?: {enabled: boolean; reason?: string}; G2?: {enabled: boolean; reason?: string}}; bankPaise?: number; previousAdvancePaise?: number; previousBalancePaise?: number}
export interface FinanceReportResponse {generatedAt: string; profiles: Profile[]; financials: Array<FinanceFinancialRecord & {profileName: string}>; permissionLetters: PermissionLetterRecord[]; categories: FinanceCategoryHistory[]}
export interface BoxUnitRecord {id: string; legacyId: string; type: string; serial: string; boxNo: string; condition: string; status: string; location: string;
  profileLegacyId: string; customerLegacyId: string; holder: string; profileName: string; customerName: string; customerMobile: string;
  issueDate: string; receivedDate: string; lostDate: string; lostReturned: boolean; lostReason: string; lostReturnDate: string; unverified: boolean}
export interface BoxCustomerRecord {id: string; legacyId: string; ownerProfileLegacyId: string; ownerProfileName: string; originalOwnerLegacyId: string;
  createdByProfileLegacyId: string; name: string; mobile: string; address: string; landmark: string; status: string; boxCount: number;
  boxAccount: Array<{id: string; serial: string; boxNo: string; type: string; condition: string}>; date: string}
export interface BoxOrderRecord {id: string; legacyId: string; date: string; vendor: string; status: string; receivedDate: string | null; version: number;
  items: Array<{type: string; count: number; ratePaise: number; serialPrefix: string; serialStart: number | null; serialEnd: number | null; serialWidth: number}>;
  totalPaise: number; editHistory: Array<Record<string, unknown>>}
export interface BoxCollectionRecord {id: string; date: string; time: string; occurredAt: string | null; customerId: string; customerName: string;
  mobile: string; customerAddress?: string; ownerProfileLegacyId: string; ownerProfileName: string; collectedByLegacyId: string; collectedByName: string; amountPaise: number}
export interface BoxUnitFilters {profileId?: string; customerId?: string; purpose?: 'profileIssue' | 'profileReturn' | 'customerIssue' | 'customerReturn';
  query?: string; type?: string; status?: string; condition?: string; location?: string}
export interface BoxCustomerFilters {profileId?: string; query?: string; status?: string; purpose?: 'customerIssue' | 'customerReturn' | 'addCollection'}
export interface BoxCollectionFilters {kind: 'tracking' | 'byOthers'; profileId?: string; from?: string; to?: string; query?: string}
export interface BoxMovementInput {operationId: string; profileId: string; unitIds: string[]; customerId?: string; date?: string;
  condition?: 'Fresh' | 'Used' | 'Damaged' | 'Lost'; reason?: string}
export interface BoxOrderInput {operationId: string; date: string; vendor: string; version?: number;
  items: Array<{type: string; count: number; rate: string}>}

function params(input: object): string {
  const result = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) if (typeof value === 'string' && value !== '') result.set(key, value);
  return result.toString();
}

export const api = createApi({
  reducerPath: 'api',
  baseQuery: fetchBaseQuery({baseUrl: import.meta.env.MODE === 'test' ? 'http://localhost/api/v1' : '/api/v1', credentials: 'include'}),
  tagTypes: ['Session', 'Profiles', 'Payments', 'Legacy', 'Departments', 'Access', 'History', 'ProfileSections', 'Slr', 'BookIssues', 'Finance', 'Boxes', 'BoxCustomers', 'BoxOrders', 'BoxCollections', 'NonFieldBills', 'Search', 'Digital'],
  endpoints: builder => ({
    digitalHome: builder.query<any, void>({query: () => '/digital-payments', providesTags: ['Digital']}),
    digitalBooks: builder.query<any, string>({query: profileId => `/digital-payments/books?profileId=${encodeURIComponent(profileId)}`, providesTags: ['Digital']}),
    digitalInventory: builder.query<any, string>({query: status => `/digital-payments/inventory?status=${encodeURIComponent(status)}`, providesTags: ['Digital']}),
    digitalCustomers: builder.query<any, string>({query: search => `/digital-payments/customers?search=${encodeURIComponent(search)}`, providesTags: ['Digital']}),
    digitalPurposes: builder.query<any, string>({query: profileId => `/digital-payments/purposes?profileId=${encodeURIComponent(profileId)}`, providesTags: ['Digital']}),
    digitalPurposeConfig: builder.query<any, void>({query: () => '/digital-payments/purpose-config', providesTags: ['Digital']}),
    digitalReceipts: builder.query<any, string>({query: profileId => `/digital-payments/receipts?profileId=${encodeURIComponent(profileId)}`, providesTags: ['Digital']}),
    digitalCollections: builder.query<any, {search: string; from: string; to: string}>({query: ({search, from, to}) => `/digital-payments/collections?${params({search, from, to})}`, providesTags: ['Digital']}),
    digitalHandover: builder.query<any, string>({query: profileId => `/digital-payments/handover?profileId=${encodeURIComponent(profileId)}`, providesTags: ['Digital']}),
    handoverProfiles: builder.query<any, {kind:'digital'|'admin'; search:string}>({query: ({kind,search}) => `/handovers/profiles?kind=${kind}&search=${encodeURIComponent(search)}`, providesTags: ['Access']}),
    digitalHandoverView: builder.query<any, string>({query: profileId => `/handovers/digital?profileId=${encodeURIComponent(profileId)}`, providesTags: ['Digital','Access']}),
    adminHandoverView: builder.query<any, string>({query: profileId => `/handovers/admin?profileId=${encodeURIComponent(profileId)}`, providesTags: ['Access']}),
    completeDigitalHandover: builder.mutation<any, {operationId:string; profileId:string; date:string}>({query: body => ({url:'/handovers/digital/done', method:'POST', body}), invalidatesTags: ['Digital','Access']}),
    completeAdminHandover: builder.mutation<any, {operationId:string; profileId:string; date:string; cashPaise?:number; bankPaise?:number; reference?:string}>({query: body => ({url:'/handovers/admin/done', method:'POST', body}), invalidatesTags: ['Access']}),
    generateDigitalBooks: builder.mutation<any, any>({query: body => ({url: '/digital-payments/books', method: 'POST', body}), invalidatesTags: ['Digital']}),
    moveDigitalBooks: builder.mutation<any, {kind: 'issue' | 'return'; operationId: string; profileId: string; bookIds: string[]; date: string}>({query: ({kind, ...body}) => ({url: `/digital-payments/books/${kind}`, method: 'POST', body}), invalidatesTags: ['Digital']}),
    createDigitalCustomer: builder.mutation<any, any>({query: body => ({url: '/digital-payments/customers', method: 'POST', body}), invalidatesTags: ['Digital']}),
    createDigitalPurpose: builder.mutation<any, any>({query: body => ({url: '/digital-payments/purposes', method: 'POST', body}), invalidatesTags: ['Digital']}),
    createDigitalReceipt: builder.mutation<any, any>({query: body => ({url: '/digital-payments/receipts', method: 'POST', body}), invalidatesTags: ['Digital']}),
    me: builder.query<User, void>({query: () => '/auth/me', providesTags: ['Session']}),
    search: builder.query<{kind:string; query:string; results:any[]}, {kind:string; q:string}>({query: ({kind,q}) => `/search?kind=${encodeURIComponent(kind)}&q=${encodeURIComponent(q)}`, providesTags: ['Search']}),
    nonFieldProfiles: builder.query<{profiles:any[]}, string>({query: (search='') => `/non-field-bills/profiles?search=${encodeURIComponent(search)}`, providesTags: ['NonFieldBills']}),
    nonFieldWorkbench: builder.query<any, string>({query: (profileId) => `/non-field-bills/profiles/${encodeURIComponent(profileId)}/workbench`, providesTags: (_r,_e,id) => [{type:'NonFieldBills', id}]}),
    saveNonFieldDraft: builder.mutation<any, any>({query: (body) => ({url: '/non-field-bills/drafts', method: 'POST', body}), invalidatesTags: (_r,_e,arg) => [{type:'NonFieldBills', id: arg.profileId}]}),
    deleteNonFieldDraft: builder.mutation<any, {draftId:string; profileId:string}>({query: ({draftId}) => ({url: `/non-field-bills/drafts/${draftId}`, method: 'DELETE'}), invalidatesTags: (_r,_e,arg) => [{type:'NonFieldBills', id: arg.profileId}]}),
    createNonFieldBill: builder.mutation<any, any>({query: (body) => ({url: '/non-field-bills', method: 'POST', body}), invalidatesTags: (_r,_e,arg) => [{type:'NonFieldBills', id: arg.profileId}, {type:'BookIssues', id: arg.profileId}]}),
    returnNonCollectedBooks: builder.mutation<any, any>({query: (body) => ({url: '/non-field-bills/return-non-collected', method: 'POST', body}), invalidatesTags: (_r,_e,arg) => [{type:'NonFieldBills', id: arg.profileId}, {type:'BookIssues', id: arg.profileId}]}),
    login: builder.mutation<User, {username: string; password: string}>({query: body => ({url: '/auth/login', method: 'POST', body}), invalidatesTags: ['Session']}),
    logout: builder.mutation<void, void>({query: () => ({url: '/auth/logout', method: 'POST'}), invalidatesTags: ['Session', 'Profiles', 'Payments', 'Legacy']}),
    profiles: builder.query<Profile[], string>({query: search => `/profiles?search=${encodeURIComponent(search)}`, providesTags: ['Profiles']}),
    profileCount: builder.query<{count: number}, void>({query: () => '/profiles/count', providesTags: ['Profiles']}),
    createProfile: builder.mutation<Profile, {name: string; mobile: string; departmentId: string}>({query: body => ({url: '/profiles', method: 'POST', body}), invalidatesTags: ['Profiles']}),
    payments: builder.query<Payment[], string>({query: profileId => `/payments?profileId=${encodeURIComponent(profileId)}`, providesTags: ['Payments']}),
    receive: builder.mutation<{id: string; totalAdvancePaise: number}, ReceiveInput>({query: body => ({url: '/payments/receive', method: 'POST', body}), invalidatesTags: ['Payments', 'Profiles', 'ProfileSections']}),
    legacySummary: builder.query<LegacySummary, void>({query: () => '/legacy/summary', providesTags: ['Legacy']}),
    legacyRecords: builder.query<Record<string, string>[], {kind: LegacyRecordKind; q: string}>({query: ({kind, q}) => `/legacy/records/${kind}?q=${encodeURIComponent(q)}`, providesTags: ['Legacy']}),
    legacySearch: builder.query<Array<{name?: string; mobile?: string; place?: string; number?: string; type?: string; status?: string}>, {kind: LegacySearchKind; q: string}>({query: ({kind, q}) => `/legacy/search?kind=${kind}&q=${encodeURIComponent(q)}`, providesTags: ['Legacy']}),
    departments: builder.query<Department[], void>({query: () => '/departments', providesTags: ['Departments']}),
    adminDepartments: builder.query<AdminDepartments, void>({query: () => '/admin/departments', providesTags: ['Departments']}),
    adminUsers: builder.query<AdminUser[], void>({query: () => '/admin/users', providesTags: ['Access']}),
    adminProfiles: builder.query<AdminProfile[], string>({query: search => `/admin/profiles?search=${encodeURIComponent(search)}`, providesTags: ['Profiles']}),
    provisionUser: builder.mutation<{id: string; username: string; profileId: string}, ProvisionUserInput>({
      query: body => ({url: '/admin/users', method: 'POST', body}), invalidatesTags: ['Access', 'Profiles', 'History']}),
    createDepartment: builder.mutation<Department, {name: string; category: string}>({query: body => ({url: '/admin/departments', method: 'POST', body}), invalidatesTags: ['Departments', 'History']}),
    renameDepartment: builder.mutation<Department, {id: string; name: string; category?: string; version: number}>({query: ({id, ...body}) => ({url: `/admin/departments/${id}`, method: 'PATCH', body}), invalidatesTags: ['Departments', 'History']}),
    assignDepartments: builder.mutation<void, {userId: string; departmentIds: string[]; activeDepartmentId: string | null; profileId?: string | null}>({query: ({userId, ...body}) => ({url: `/admin/users/${userId}/departments`, method: 'PUT', body}), invalidatesTags: ['Access', 'History', 'Session']}),
    switchDepartment: builder.mutation<void, string>({query: departmentId => ({url: '/auth/active-department', method: 'POST', body: {departmentId}}), invalidatesTags: ['Session', 'Access', 'Departments', 'Profiles', 'Payments', 'ProfileSections', 'Slr', 'Boxes', 'BoxCustomers', 'BoxOrders', 'BoxCollections']}),
    permissions: builder.query<Permissions, void>({query: () => '/auth/permissions', providesTags: ['Access']}),
    capabilityCatalog: builder.query<{id: string; parent: string | null}[], void>({query: () => '/permissions/catalog', providesTags: ['Access']}),
    userAccess: builder.query<{grants: PermissionGrant[]}, {userId: string; departmentId: string}>({query: ({userId, departmentId}) => `/admin/users/${userId}/departments/${departmentId}/access`, providesTags: ['Access']}),
    saveUserAccess: builder.mutation<void, {userId: string; departmentId: string; grants: PermissionGrant[]}>({query: ({userId, departmentId, grants}) => ({url: `/admin/users/${userId}/departments/${departmentId}/access`, method: 'PUT', body: {grants}}), invalidatesTags: ['Access', 'History']}),
    applicability: builder.query<{nodeId: string; eligibleDepartmentIds: string[]}[], string>({query: departmentId => `/admin/departments/${departmentId}/applicability`, providesTags: ['Access']}),
    saveApplicability: builder.mutation<void, {departmentId: string; nodeId: string; eligibleDepartmentIds: string[]}>({query: ({departmentId, nodeId, eligibleDepartmentIds}) => ({url: `/admin/departments/${departmentId}/applicability/${nodeId}`, method: 'PUT', body: {eligibleDepartmentIds}}), invalidatesTags: ['Access', 'History']}),
    accessTemplate: builder.query<{grants: PermissionGrant[]}, string>({query: category => `/admin/access-templates/${category}`, providesTags: ['Access']}),
    saveAccessTemplate: builder.mutation<void, {category: string; grants: PermissionGrant[]}>({query: ({category, grants}) => ({url: `/admin/access-templates/${category}`, method: 'PUT', body: {grants}}), invalidatesTags: ['Access', 'History']}),
    adminHistory: builder.query<{_id: string; action: string; targetId: string; createdAt: string}[], void>({query: () => '/admin/history', providesTags: ['History']}),
    mapDepartmentLabel: builder.mutation<{label: string; updatedProfiles: number}, {label: string; departmentId: string}>({query: body => ({url: '/admin/department-label-mappings', method: 'PUT', body}), invalidatesTags: ['Departments', 'Profiles', 'ProfileSections', 'History']}),
    unmapDepartmentLabel: builder.mutation<{label: string; mapped: boolean}, {label: string}>({query: body => ({url: '/admin/department-label-mappings', method: 'DELETE', body}), invalidatesTags: ['Departments', 'Profiles', 'ProfileSections', 'History']}),

    profileSections: builder.query<ProfileSectionsResponse, string>({query: profileId => `/profiles/${encodeURIComponent(profileId)}/sections`, providesTags: ['ProfileSections']}),
    attendanceExport: builder.mutation<ExportPayload, {profileId: string; format: 'print' | 'download' | 'share'}>({query: ({profileId, format}) => `/profiles/${encodeURIComponent(profileId)}/attendance/export?format=${format}`}),
    boxHistory: builder.query<{profile: Profile; boxes: BoxHistoryRow[]}, string>({query: profileId => `/boxes/history?profileId=${encodeURIComponent(profileId)}`, providesTags: ['ProfileSections']}),
    boxHistoryExport: builder.mutation<ExportPayload, {profileId: string; format: 'print' | 'download' | 'share'}>({query: ({profileId, format}) => `/boxes/history/export?format=${format}&profileId=${encodeURIComponent(profileId)}`}),
    collections: builder.query<CollectionResponse<CollectionTrackingRow | CollectedByOthersRow>, {kind: 'tracking' | 'byOthers'; profileId: string; from?: string; to?: string}>({
      query: ({kind, profileId, from, to}) => {
        const query = new URLSearchParams({profileId});
        if (from) query.set('from', from);
        if (to) query.set('to', to);
        return `/collections/${kind === 'tracking' ? 'tracking' : 'by-others'}?${query.toString()}`;
      }, providesTags: ['ProfileSections']}),
    collectionExport: builder.mutation<ExportPayload, {kind: 'tracking' | 'byOthers'; profileId: string; format: 'print' | 'download' | 'share'; from?: string; to?: string}>({
      query: ({kind, profileId, format, from, to}) => {
        const query = new URLSearchParams({profileId, format});
        if (from) query.set('from', from);
        if (to) query.set('to', to);
        return `/collections/${kind === 'tracking' ? 'tracking' : 'by-others'}/export?${query.toString()}`;
      }}),

    boxUnits: builder.query<{units: BoxUnitRecord[]; total: number; summary: Record<string, Record<string, number>>;
      administrativeStock: Record<string, Record<string, number>>; profileStock: Record<string, {name: string; stock: Record<string, Record<string, number>>}>}, BoxUnitFilters>({
      query: filters => `/boxes/units?${params(filters)}`, providesTags: ['Boxes']}),
    boxProfiles: builder.query<Array<{id: string; legacyId: string; name: string; status: string}>, string>({
      query: purpose => `/boxes/profiles?purpose=${encodeURIComponent(purpose)}`, providesTags: ['Profiles', 'Access']}),
    issuedBoxes: builder.query<{units: BoxUnitRecord[]; total: number}, {profileId?: string; query?: string; status?: string; type?: string; condition?: string}>({
      query: filters => `/boxes/issued?${params(filters)}`, providesTags: ['Boxes']}),
    boxCustomers: builder.query<{customers: BoxCustomerRecord[]; total: number}, BoxCustomerFilters>({
      query: filters => `/boxes/customers?${params(filters)}`, providesTags: ['BoxCustomers', 'Boxes']}),
    boxCustomerCollections: builder.query<{customerId: string; rows: BoxCollectionRecord[]}, string>({
      query: customerId => `/boxes/customers/${encodeURIComponent(customerId)}/collections`, providesTags: ['BoxCollections']}),
    boxOrders: builder.query<{orders: BoxOrderRecord[]; types: Array<{name: string; serialPrefix: string; serialStart: number | null; nextSerial: number | null}>;
      vendors: string[]; permissions: {manage: boolean}}, void>({query: () => '/boxes/orders', providesTags: ['BoxOrders', 'Boxes']}),
    boxCollectionsList: builder.query<{rows: BoxCollectionRecord[]; totalPaise: number}, BoxCollectionFilters>({
      query: ({kind, ...filters}) => `/boxes/collections/${kind === 'tracking' ? 'tracking' : 'by-others'}?${params(filters)}`, providesTags: ['BoxCollections']}),
    boxExport: builder.mutation<ExportPayload, {view: 'inventory' | 'issued' | 'customers' | 'orders'; format: 'print' | 'download' | 'share';
      profileId?: string; customerId?: string; from?: string; to?: string; orderTab?: 'Status' | 'History';
      query?: string; type?: string; status?: string; condition?: string; location?: string}>({
      query: filters => `/boxes/export?${params(filters)}`}),
    boxCollectionsExport: builder.mutation<ExportPayload, BoxCollectionFilters & {format: 'print' | 'download' | 'share'}>({
      query: ({kind, ...filters}) => `/boxes/collections/export?${params({...filters, view: kind})}`}),
    createBoxType: builder.mutation<{id: string; name: string}, {operationId: string; name: string; startingSerial?: string}>({
      query: body => ({url: '/boxes/types', method: 'POST', body}), invalidatesTags: ['BoxOrders']}),
    configureBoxSerial: builder.mutation<{name: string; serialPrefix: string}, {operationId: string; name: string; startingSerial: string}>({
      query: ({name, ...body}) => ({url: `/boxes/types/${encodeURIComponent(name)}/serial`, method: 'PATCH', body}), invalidatesTags: ['BoxOrders']}),
    createBoxOrder: builder.mutation<{id: string; version: number}, BoxOrderInput>({
      query: body => ({url: '/boxes/orders', method: 'POST', body}), invalidatesTags: ['BoxOrders']}),
    editBoxOrder: builder.mutation<{id: string; version: number}, {orderId: string} & BoxOrderInput>({
      query: ({orderId, ...body}) => ({url: `/boxes/orders/${orderId}`, method: 'PATCH', body}), invalidatesTags: ['BoxOrders']}),
    receiveBoxOrder: builder.mutation<{orderId: string; unitsCreated: number}, {orderId: string; operationId: string; date: string}>({
      query: ({orderId, ...body}) => ({url: `/boxes/orders/${orderId}/receive`, method: 'POST', body}), invalidatesTags: ['BoxOrders', 'Boxes', 'ProfileSections']}),
    cancelBoxOrder: builder.mutation<{orderId: string; status: string}, {orderId: string; operationId: string; version: number}>({
      query: ({orderId, ...body}) => ({url: `/boxes/orders/${orderId}`, method: 'DELETE', body}), invalidatesTags: ['BoxOrders']}),
    createBoxCustomer: builder.mutation<{customerId: string; legacyId: string}, {operationId: string; profileId: string; name: string; mobile: string; address: string; landmark: string}>({
      query: body => ({url: '/boxes/customers', method: 'POST', body}), invalidatesTags: ['BoxCustomers']}),
    moveBox: builder.mutation<{moveId: string; action: string; units: BoxUnitRecord[]}, BoxMovementInput & {mode: 'profileIssue' | 'profileReturn' | 'customerIssue' | 'customerReturn'}>({
      query: ({mode, ...body}) => ({url: `/boxes/${mode.replace(/([A-Z])/g, '-$1').toLowerCase()}`, method: 'POST', body}),
      invalidatesTags: ['Boxes', 'BoxCustomers', 'ProfileSections']}),
    addBoxCollection: builder.mutation<BoxCollectionRecord, {operationId: string; profileId: string; customerId: string; amount: string}>({
      query: body => ({url: '/boxes/collections', method: 'POST', body}), invalidatesTags: ['BoxCollections', 'ProfileSections']}),

    slrProfiles: builder.query<{today: string; profiles: SlrProfile[]}, string>({query: search => `/slr/profiles?search=${encodeURIComponent(search)}`, providesTags: ['Slr']}),
    slrAgreements: builder.query<SlrAgreementsResponse, string>({query: profileId => `/slr/agreements?profileId=${encodeURIComponent(profileId)}`, providesTags: ['Slr']}),
    createSlrAgreement: builder.mutation<{agreement: SlrAgreement}, {profileId: string; principalAmount: string; installmentAmount: string; n: number; t: string; start: string}>({
      query: body => ({url: '/slr/agreements', method: 'POST', body}), invalidatesTags: ['Slr', 'Profiles', 'ProfileSections']}),
    paySlrAgreement: builder.mutation<SlrPaymentResult, {agreementId: string; operationId: string; cashAmount: string; voucherAmount: string; transferAmount: string}>({
      query: ({agreementId, ...body}) => ({url: `/slr/agreements/${agreementId}/payments`, method: 'POST', body}), invalidatesTags: ['Slr', 'Profiles', 'ProfileSections', 'Payments']}),

    bookIssueProfiles: builder.query<{profiles: BookIssueProfileResult[]}, string>({query: search => `/book-issues/profiles?search=${encodeURIComponent(search)}`, providesTags: ['BookIssues']}),
    bookIssueWorkbench: builder.query<BookIssueWorkbench, string>({query: profileId => `/book-issues/profiles/${encodeURIComponent(profileId)}`, providesTags: ['BookIssues', 'ProfileSections']}),
    createBookIssue: builder.mutation<{issue: BookIssueRecord}, {operationId: string; profileId: string; issueDate: string; books: BookIssueSelection[]}>({
      query: body => ({url: '/book-issues', method: 'POST', body}), invalidatesTags: ['BookIssues', 'ProfileSections']}),
    authorizeUrgentIssue: builder.mutation<{authorization: {id: string; date: string; authorizedAt: string; usedAt: string | null}; existing: boolean}, {profileId: string}>({
      query: body => ({url: '/book-issues/urgent/authorize', method: 'POST', body}), invalidatesTags: ['BookIssues']}),
    createUrgentIssue: builder.mutation<{issue: BookIssueRecord}, {operationId: string; profileId: string; issueDate: string; books: BookIssueSelection[]; urgentReason: string}>({
      query: body => ({url: '/book-issues/urgent', method: 'POST', body}), invalidatesTags: ['BookIssues', 'ProfileSections']}),
    createBookReturn: builder.mutation<{bookReturn: BookReturnRecord; billId: string | null}, BookReturnInput>({
      query: body => ({url: '/book-returns', method: 'POST', body}), invalidatesTags: ['BookIssues', 'ProfileSections']}),
    completeBookReturn: builder.mutation<{bookReturn: BookReturnRecord; billId: string | null; completed: boolean}, {returnId: string; operationId: string; completionDate: string}>({
      query: ({returnId, ...body}) => ({url: `/book-returns/${encodeURIComponent(returnId)}/complete`, method: 'POST', body}), invalidatesTags: ['BookIssues', 'ProfileSections']}),
    pendingBookReturns: builder.query<{profile: Profile; pendingBills: BookReturnRecord[]}, string>({query: profileId => `/book-returns/pending?profileId=${encodeURIComponent(profileId)}`, providesTags: ['BookIssues']}),
    updateProfilePeriods: builder.mutation<{changed: boolean; profile: Profile; periods: number[]; period: number; previousPeriods: number[]}, {profileId: string; periods: number[]}>({
      query: ({profileId, ...body}) => ({url: `/profiles/${encodeURIComponent(profileId)}/periods`, method: 'PUT', body}), invalidatesTags: ['ProfileSections', 'Profiles', 'BookIssues']}),

    financeConfig: builder.query<FinanceConfigResponse, string>({query: profileId => `/profiles/${encodeURIComponent(profileId)}/finance-config`, providesTags: ['Finance']}),
    updateFinanceConfig: builder.mutation<{changed: boolean; config: FinanceConfigResponse}, {profileId: string; operationId: string; generalCommissionOne?: string; generalCommissionTwo?: string; generalAllowanceOne?: string; generalAllowanceTwo?: string;
      specialCommissions?: Array<{specialId?: string; name: string; group?: string; percent: string}>}>({
      query: ({profileId, ...body}) => ({url: `/profiles/${encodeURIComponent(profileId)}/finance-config`, method: 'PUT', body}), invalidatesTags: ['Finance', 'ProfileSections']}),
    financeThresholds: builder.query<FinanceThresholdsResponse, void>({query: () => '/finance/thresholds', providesTags: ['Finance']}),
    updateFinanceThresholds: builder.mutation<{changed: boolean; thresholds: FinanceThresholdsResponse}, {operationId: string; c1Paise: number; c2Paise: number; c3Paise: number; c4Paise: number; c5Paise: number}>({
      query: body => ({url: '/finance/thresholds', method: 'PUT', body}), invalidatesTags: ['Finance']}),
    financeWorkbench: builder.query<FinanceWorkbench, string>({query: profileId => `/profiles/${encodeURIComponent(profileId)}/finance-workbench`, providesTags: ['Finance']}),
    fieldBillDetail: builder.query<FinanceBillDetail, {profileId: string; billId: string}>({query: ({profileId, billId}) => `/field-bills/${encodeURIComponent(billId)}?profileId=${encodeURIComponent(profileId)}`, providesTags: ['Finance']}),
    calculateFieldBill: builder.mutation<{profile: Profile; billId: string; calculation: FinanceCalculation; input: Record<string, unknown>}, {profileId: string; billId: string} & FinanceCalculationOptions>({
      query: ({profileId, billId, ...body}) => ({url: `/field-bills/${encodeURIComponent(billId)}/calculate?profileId=${encodeURIComponent(profileId)}`, method: 'POST', body})}),
    saveFieldBillDraft: builder.mutation<{financial: FinanceFinancialRecord}, {profileId: string; billId: string; operationId: string} & FinanceCalculationOptions>({
      query: ({profileId, billId, ...body}) => ({url: `/field-bills/${encodeURIComponent(billId)}/draft?profileId=${encodeURIComponent(profileId)}`, method: 'PUT', body}), invalidatesTags: ['Finance']}),
    completeFieldBill: builder.mutation<{financial: FinanceFinancialRecord; created: boolean}, {profileId: string; billId: string; operationId: string} & FinanceCalculationOptions>({
      query: ({profileId, billId, ...body}) => ({url: `/field-bills/${encodeURIComponent(billId)}/complete?profileId=${encodeURIComponent(profileId)}`, method: 'POST', body}), invalidatesTags: ['Finance', 'Profiles', 'ProfileSections', 'BookIssues']}),
    reviseFieldBillDate: builder.mutation<{financial: FinanceFinancialRecord; changed: boolean}, {profileId: string; billId: string; operationId: string; billDate: string} & FinanceCalculationOptions>({
      query: ({profileId, billId, ...body}) => ({url: `/field-bills/${encodeURIComponent(billId)}/revise?profileId=${encodeURIComponent(profileId)}`, method: 'POST', body}), invalidatesTags: ['Finance', 'BookIssues']}),
    permissionLetters: builder.query<{profile: Profile; permissionLetters: PermissionLetterRecord[]}, string>({query: profileId => `/profiles/${encodeURIComponent(profileId)}/permission-letters`, providesTags: ['Finance']}),
    attachPermissionLetter: builder.mutation<{permissionLetter: PermissionLetterRecord; created: boolean}, {profileId: string; operationId: string; billId?: string; financialId?: string; fileName: string; mimeType: string; contentBase64: string; note?: string}>({
      query: ({profileId, ...body}) => ({url: `/profiles/${encodeURIComponent(profileId)}/permission-letters`, method: 'POST', body}), invalidatesTags: ['Finance', 'BookIssues']}),
    permissionLetterAttachment: builder.query<{letter: PermissionLetterRecord; contentBase64: string}, string>({query: letterId => `/permission-letters/${encodeURIComponent(letterId)}/attachment`}),
    donePermissionLetter: builder.mutation<{permissionLetter: PermissionLetterRecord; changed: boolean}, string>({query: letterId => ({url: `/permission-letters/${encodeURIComponent(letterId)}/done`, method: 'POST', body: {}}), invalidatesTags: ['Finance']}),
    financeReports: builder.query<FinanceReportResponse, string>({query: search => `/finance/reports?search=${encodeURIComponent(search)}`, providesTags: ['Finance']}),
  }),
});
export const {useMeQuery, useLoginMutation, useLogoutMutation, useProfilesQuery, useProfileCountQuery, useCreateProfileMutation, usePaymentsQuery, useReceiveMutation, useLegacySummaryQuery, useLegacyRecordsQuery, useLegacySearchQuery,
  useDepartmentsQuery, useAdminDepartmentsQuery, useAdminUsersQuery, useAdminProfilesQuery, useProvisionUserMutation, useCreateDepartmentMutation, useRenameDepartmentMutation, useAssignDepartmentsMutation, useSwitchDepartmentMutation,
  usePermissionsQuery, useCapabilityCatalogQuery, useUserAccessQuery, useSaveUserAccessMutation, useApplicabilityQuery, useSaveApplicabilityMutation, useAccessTemplateQuery, useSaveAccessTemplateMutation, useAdminHistoryQuery,
  useMapDepartmentLabelMutation, useUnmapDepartmentLabelMutation, useProfileSectionsQuery, useAttendanceExportMutation, useBoxHistoryQuery, useBoxHistoryExportMutation,
  useCollectionsQuery, useCollectionExportMutation, useBoxUnitsQuery, useBoxProfilesQuery, useIssuedBoxesQuery, useBoxCustomersQuery, useBoxCustomerCollectionsQuery,
  useBoxOrdersQuery, useBoxCollectionsListQuery, useBoxExportMutation, useBoxCollectionsExportMutation, useCreateBoxTypeMutation, useConfigureBoxSerialMutation,
  useCreateBoxOrderMutation, useEditBoxOrderMutation, useReceiveBoxOrderMutation, useCancelBoxOrderMutation,
  useCreateBoxCustomerMutation, useMoveBoxMutation, useAddBoxCollectionMutation,
  useSlrProfilesQuery, useSlrAgreementsQuery, useCreateSlrAgreementMutation, usePaySlrAgreementMutation,
  useBookIssueProfilesQuery, useBookIssueWorkbenchQuery, useCreateBookIssueMutation, useAuthorizeUrgentIssueMutation, useCreateUrgentIssueMutation,
  useCreateBookReturnMutation, useCompleteBookReturnMutation, usePendingBookReturnsQuery, useUpdateProfilePeriodsMutation,
  useFinanceConfigQuery, useUpdateFinanceConfigMutation, useFinanceThresholdsQuery, useUpdateFinanceThresholdsMutation, useFinanceWorkbenchQuery, useFieldBillDetailQuery,
  useCalculateFieldBillMutation, useSaveFieldBillDraftMutation, useCompleteFieldBillMutation, useReviseFieldBillDateMutation, usePermissionLettersQuery, useAttachPermissionLetterMutation,
  usePermissionLetterAttachmentQuery, useLazyPermissionLetterAttachmentQuery, useDonePermissionLetterMutation, useFinanceReportsQuery,
   useSearchQuery, useLazySearchQuery, useNonFieldProfilesQuery, useNonFieldWorkbenchQuery, useSaveNonFieldDraftMutation, useDeleteNonFieldDraftMutation, useCreateNonFieldBillMutation, useReturnNonCollectedBooksMutation,
   useDigitalHomeQuery, useDigitalBooksQuery, useDigitalInventoryQuery, useDigitalCustomersQuery, useDigitalPurposesQuery, useDigitalPurposeConfigQuery, useDigitalReceiptsQuery,
   useDigitalCollectionsQuery, useDigitalHandoverQuery, useHandoverProfilesQuery, useDigitalHandoverViewQuery, useAdminHandoverViewQuery, useCompleteDigitalHandoverMutation, useCompleteAdminHandoverMutation, useGenerateDigitalBooksMutation, useMoveDigitalBooksMutation,
   useCreateDigitalCustomerMutation, useCreateDigitalPurposeMutation, useCreateDigitalReceiptMutation} = api;
export const store = configureStore({reducer: {[api.reducerPath]: api.reducer, notifications: notificationsReducer},
  middleware: getDefault => getDefault().concat(api.middleware, notificationMiddleware)});
