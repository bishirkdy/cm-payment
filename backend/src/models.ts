import mongoose, { Schema } from 'mongoose';

const userSchema = new Schema({
  username: {type: String, unique: true, sparse: true, trim: true},
  email: {type: String, unique: true, sparse: true, trim: true, lowercase: true},
  passwordHash: {type: String, required: true, select: false},
  role: {type: String, required: true, enum: ['admin', 'staff']},
  active: {type: Boolean, required: true, default: true},
  legacyId: {type: String, unique: true, sparse: true},
  profileId: {type: String},
  departmentIds: {type: [Schema.Types.ObjectId], default: []},
  activeDepartmentId: {type: Schema.Types.ObjectId, default: null},
  permissionsVersion: {type: Number, required: true, default: 0},
}, {timestamps: true, strict: 'throw'});
export const User = mongoose.model('User', userSchema);

const sessionSchema = new Schema({
  tokenHash: {type: String, required: true, unique: true},
  userId: {type: Schema.Types.ObjectId, ref: 'User', required: true, index: true},
  expiresAt: {type: Date, required: true},
}, {timestamps: true, strict: 'throw'});
sessionSchema.index({expiresAt: 1}, {expireAfterSeconds: 0});
export const Session = mongoose.model('Session', sessionSchema);

const profileSchema = new Schema({
  legacyId: {type: String, unique: true, sparse: true},
  name: {type: String, required: true, trim: true},
  mobile: {type: String, required: true, trim: true},
  status: {type: String, required: true, default: 'Active', enum: ['Active', 'Closed', 'Archive']},
  advancePaise: {type: Number, required: true, default: 0, min: 0},
  version: {type: Number, required: true, default: 0},
  // Exact JSON text retains unmigrated nested fields without coercion.
  legacyDataJson: {type: String},
  departmentId: {type: Schema.Types.ObjectId, ref: 'Department'},
  legacyDepartmentLabel: {type: String},
  periods: {type: [Number], default: []},
  period: {type: Number, default: null},
  salaryGroups: {type: [String], default: []},
  legacyNextCalendar: {type: Schema.Types.Mixed},
}, {timestamps: true, strict: 'throw'});
profileSchema.index({name: 1});
profileSchema.index({departmentId: 1});
export const Profile = mongoose.model('Profile', profileSchema);

const paymentSchema = new Schema({
  operationId: {type: String, required: true, unique: true},
  legacyId: {type: String, unique: true, sparse: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', required: true, index: true},
  date: {type: String, required: true},
  name: {type: String, required: true},
  mobile: {type: String, required: true},
  cashPaise: {type: Number, required: true, min: 0},
  voucherPaise: {type: Number, required: true, min: 0},
  amountPaise: {type: Number, required: true, min: 1},
  previousAdvancePaise: {type: Number, required: true, min: 0},
  totalAdvancePaise: {type: Number, required: true, min: 0},
  receiptSnapshot: {
    date: {type: String, required: true},
    name: {type: String, required: true},
    receivedPaise: {type: Number, required: true},
    previousAdvancePaise: {type: Number, required: true},
    totalAdvancePaise: {type: Number, required: true},
  },
  note: {type: String, default: ''},
  description: {type: String, default: ''},
  actorId: {type: Schema.Types.ObjectId, ref: 'User', required: true},
}, {timestamps: true, strict: 'throw'});
paymentSchema.index({profileId: 1, createdAt: -1});
export const Payment = mongoose.model('Payment', paymentSchema);

const ledgerEntrySchema = new Schema({
  paymentId: {type: Schema.Types.ObjectId, ref: 'Payment', unique: true, sparse: true},
  kind: {type: String, required: true, default: 'payment', enum: ['payment', 'slrTransfer', 'slrExcess', 'fieldBill']},
  slrAgreementId: {type: Schema.Types.ObjectId, ref: 'SlrAgreement'},
  fieldBillId: {type: Schema.Types.ObjectId, ref: 'FieldBillFinancial'},
  billId: {type: Schema.Types.ObjectId, ref: 'Bill'},
  actorId: {type: Schema.Types.ObjectId, ref: 'User'},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', required: true, index: true},
  date: {type: String, required: true},
  advancePaise: {type: Number, required: true, min: 0},
  adjustmentPaise: {type: Number, default: 0, min: 0},
  balancePaise: {type: Number, required: true, default: 0},
  note: {type: String, default: ''},
}, {timestamps: true, strict: 'throw'});
ledgerEntrySchema.index({profileId: 1, createdAt: -1});
export const PartnerLedgerEntry = mongoose.model('PartnerLedgerEntry', ledgerEntrySchema);

const cashSchema = new Schema({
  _id: {type: String, default: 'primary'},
  cashPaise: {type: Number, required: true, default: 0},
  voucherPaise: {type: Number, required: true, default: 0},
}, {strict: 'throw'});
export const CashPosition = mongoose.model('CashPosition', cashSchema);

// The existing source Departments collection is NOT auto-filled. New category
// and rule fields are configured only by explicit Admin actions after cutover.
const departmentSchema = new Schema({
  name: {type: String, required: true, trim: true},
  normalizedName: {type: String, required: true, unique: true},
  category: {type: String, required: true, enum: ['field-executive', 'pro', 'office', 'management', 'cashier', 'other']},
  previousNames: {type: [{name: String, changedAt: Date, changedBy: Schema.Types.ObjectId}], default: []},
  version: {type: Number, required: true, default: 0},
}, {timestamps: true, strict: 'throw'});
departmentSchema.index({category: 1}, {unique: true, partialFilterExpression: {category: {$in: ['field-executive', 'pro', 'office', 'management', 'cashier']}}});
export const Department = mongoose.model('Department', departmentSchema);

const grantSchema = new Schema({
  nodeId: {type: String, required: true},
  level: {type: String, required: true, enum: ['none', 'view', 'full', 'custom']},
  scope: {type: String, required: true, enum: ['ownProfile', 'ownDepartment', 'selectedDepartments', 'allApplicable']},
  selectedDepartmentIds: {type: [Schema.Types.ObjectId], default: []},
  functions: {type: [String], default: []},
}, {_id: false, strict: 'throw'});
const userAccessSchema = new Schema({
  userId: {type: Schema.Types.ObjectId, ref: 'User', required: true},
  departmentId: {type: Schema.Types.ObjectId, ref: 'Department', required: true},
  grants: {type: [grantSchema], default: []},
}, {timestamps: true, strict: 'throw'});
userAccessSchema.index({userId: 1, departmentId: 1}, {unique: true});
export const UserAccessPermission = mongoose.model('UserAccessPermission', userAccessSchema);

const accessTemplateSchema = new Schema({
  category: {type: String, required: true, unique: true, enum: ['field-executive', 'office', 'cashier']},
  grants: {type: [grantSchema], default: []},
}, {timestamps: true, strict: 'throw'});
export const DepartmentAccessTemplate = mongoose.model('DepartmentAccessTemplate', accessTemplateSchema);

const applicabilitySchema = new Schema({
  departmentId: {type: Schema.Types.ObjectId, ref: 'Department', required: true},
  nodeId: {type: String, required: true},
  eligibleDepartmentIds: {type: [Schema.Types.ObjectId], default: []},
}, {timestamps: true, strict: 'throw'});
applicabilitySchema.index({departmentId: 1, nodeId: 1}, {unique: true});
export const DepartmentApplicability = mongoose.model('DepartmentApplicability', applicabilitySchema);

const businessRuleSchema = new Schema({
  departmentId: {type: Schema.Types.ObjectId, ref: 'Department', required: true},
  key: {type: String, required: true},
  configuration: {type: Schema.Types.Mixed, required: true},
}, {timestamps: true, strict: 'throw'});
businessRuleSchema.index({departmentId: 1, key: 1}, {unique: true});
export const DepartmentBusinessRule = mongoose.model('DepartmentBusinessRule', businessRuleSchema);

const adminHistorySchema = new Schema({
  actorId: {type: Schema.Types.ObjectId, ref: 'User', required: true},
  action: {type: String, required: true},
  targetId: {type: String, required: true},
  before: {type: Schema.Types.Mixed},
  after: {type: Schema.Types.Mixed},
}, {timestamps: true, strict: 'throw'});
adminHistorySchema.index({createdAt: -1});
export const AdminHistory = mongoose.model('AdminHistory', adminHistorySchema);

// Part 02: raw legacy Department labels remain distinct until Admin maps each
// exact label to a Department. Matching is never automatic.
const departmentLabelMappingSchema = new Schema({
  label: {type: String, required: true, unique: true},
  departmentId: {type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true},
  mappedBy: {type: Schema.Types.ObjectId, ref: 'User', required: true},
}, {timestamps: true, strict: 'throw'});
export const DepartmentLabelMapping = mongoose.model('DepartmentLabelMapping', departmentLabelMappingSchema);

const bookIssueBookSchema = new Schema({
  itemKey: {type: String, default: ''},
  bookLegacyId: {type: String},
  number: {type: String, default: ''},
  type: {type: String, default: ''},
  status: {type: String, default: ''},
  serial: {type: String, default: ''},
  code: {type: String, default: ''},
  group: {type: String, default: null},
  period: {type: Number, default: null},
  periodSource: {type: String, required: true, enum: ['saved', 'profile', 'unresolved']},
  deadlineDate: {type: String, default: null},
}, {_id: false, strict: 'throw'});
const bookIssueSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  operationId: {type: String, unique: true, sparse: true},
  profileLegacyId: {type: String, required: true, index: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', index: true},
  departmentId: {type: Schema.Types.ObjectId, ref: 'Department', index: true},
  issueDate: {type: String, required: true},
  issueKind: {type: String, enum: ['Normal', 'Urgent'], default: 'Normal'},
  urgentReason: {type: String, default: ''},
  operatorId: {type: Schema.Types.ObjectId, ref: 'User'},
  ruleVersion: {type: Number, default: 1},
  books: {type: [bookIssueBookSchema], default: []},
  rawJson: {type: String, required: true},
}, {timestamps: true, strict: 'throw'});
export const BookIssue = mongoose.model('BookIssue', bookIssueSchema);

const bookReturnItemSchema = new Schema({
  itemKey: {type: String, required: true},
  bookLegacyId: {type: String, default: ''},
  number: {type: String, default: ''},
  type: {type: String, default: ''},
  serial: {type: String, default: ''},
  group: {type: String, default: null},
  period: {type: Number, default: null},
  issueDate: {type: String, default: ''},
  deadlineDate: {type: String, default: null},
}, {_id: false, strict: 'throw'});
const bookReturnSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  operationId: {type: String, unique: true, sparse: true},
  profileLegacyId: {type: String, required: true, index: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', required: true, index: true},
  issueId: {type: Schema.Types.ObjectId, ref: 'BookIssue', required: true, index: true},
  issueLegacyId: {type: String, required: true, index: true},
  billId: {type: Schema.Types.ObjectId, ref: 'Bill', index: true},
  billLegacyId: {type: String, default: ''},
  status: {type: String, enum: ['Pending', 'Completed'], default: 'Completed'},
  date: {type: String, required: true},
  completionDate: {type: String, default: null},
  items: {type: [bookReturnItemSchema], default: []},
  operatorId: {type: Schema.Types.ObjectId, ref: 'User'},
  rawJson: {type: String, required: true},
}, {timestamps: true, strict: 'throw'});
export const BookReturn = mongoose.model('BookReturn', bookReturnSchema);

const urgentIssueAuthorizationSchema = new Schema({
  profileLegacyId: {type: String, required: true, index: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', required: true},
  date: {type: String, required: true},
  authorizedAt: {type: Date, required: true, default: Date.now},
  authorizedBy: {type: Schema.Types.ObjectId, ref: 'User', required: true},
  usedAt: {type: Date, default: null},
  usedByIssueId: {type: Schema.Types.ObjectId, ref: 'BookIssue', default: null},
}, {timestamps: true, strict: 'throw'});
urgentIssueAuthorizationSchema.index({profileLegacyId: 1, date: 1}, {unique: true});
export const UrgentIssueAuthorization = mongoose.model('UrgentIssueAuthorization', urgentIssueAuthorizationSchema);

const profilePeriodConfigSchema = new Schema({
  profileLegacyId: {type: String, default: ''},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', required: true, index: true},
  periods: {type: [Number], default: []},
  period: {type: Number, default: null},
  previousPeriods: {type: [Number], default: []},
  changedBy: {type: Schema.Types.ObjectId, ref: 'User', required: true},
}, {timestamps: true, strict: 'throw'});
profilePeriodConfigSchema.index({profileId: 1, createdAt: -1});
export const ProfilePeriodConfig = mongoose.model('ProfilePeriodConfig', profilePeriodConfigSchema);

const billLineSchema = new Schema({
  bookLegacyId: {type: String, default: ''},
  number: {type: String, default: ''},
  type: {type: String, default: ''},
  group: {type: String, default: null},
  issueDate: {type: String, default: null},
  amountStored: {type: Number, default: 0},
  serial: {type: String, default: ''},
  status: {type: String, default: ''},
  leaves: {type: [Number], default: []},
  leafRanges: {type: [{start: {type: Number}, end: {type: Number}}], default: []},
  stockStatus: {type: String, default: ''},
  lostReason: {type: String, default: ''},
  lostDocument: {type: Schema.Types.Mixed, default: null},
}, {_id: false, strict: 'throw'});
const billSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  profileLegacyId: {type: String, required: true, index: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', index: true},
  billNo: {type: String, default: ''},
  date: {type: String, default: ''},
  dateIso: {type: String, default: null},
  billType: {type: String, default: ''},
  status: {type: String, default: ''},
  operationId: {type: String, unique: true, sparse: true},
  completionDate: {type: String, default: null},
  archived: {type: Boolean, default: false},
  periods: {type: [Number], default: []},
  period: {type: Number, default: null},
  lines: {type: [billLineSchema], default: []},
  summaryStored: {type: Schema.Types.Mixed},
  rawJson: {type: String, required: true},
}, {timestamps: true, strict: 'throw'});
export const Bill = mongoose.model('Bill', billSchema);

const billDraftLineSchema = new Schema({
  itemKey: {type: String, default: ''}, bookLegacyId: {type: String, default: ''}, number: {type: String, default: ''},
  type: {type: String, default: ''}, serial: {type: String, default: ''}, status: {type: String, default: ''},
  amountStored: {type: Number, default: 0}, leaves: {type: [Number], default: []}, leafRanges: {type: [{start: {type: Number}, end: {type: Number}}], default: []},
  lostReason: {type: String, default: ''}, lostDocument: {type: Schema.Types.Mixed, default: null}, issueDate: {type: String, default: null},
}, {_id: false, strict: 'throw'});
const billDraftSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  billType: {type: String, required: true, default: 'Non Field'},
  profileLegacyId: {type: String, required: true, index: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', index: true},
  departmentId: {type: Schema.Types.ObjectId, ref: 'Department', index: true},
  billNo: {type: String, default: ''},
  date: {type: String, default: ''},
  dateIso: {type: String, default: null},
  lines: {type: [billDraftLineSchema], default: []},
  excludedBookIds: {type: [String], default: []},
  note: {type: String, default: ''},
  summaryStored: {type: Schema.Types.Mixed},
  rawJson: {type: String, required: true},
  version: {type: Number, required: true, default: 0},
  operationId: {type: String, unique: true, sparse: true},
  operationIds: {type: [String], default: []},
  actorId: {type: Schema.Types.ObjectId, ref: 'User'},
}, {timestamps: true, strict: 'throw'});
billDraftSchema.index({operationIds: 1}, {unique: true, sparse: true});
export const BillDraft = mongoose.model('BillDraft', billDraftSchema);

const sequenceSchema = new Schema({
  key: {type: String, required: true, unique: true},
  value: {type: Number, required: true, default: 0},
}, {strict: 'throw'});
export const Sequence = mongoose.model('Sequence', sequenceSchema);

const digitalBookSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  profileLegacyId: {type: String, default: null, index: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', index: true},
  departmentId: {type: Schema.Types.ObjectId, ref: 'Department', index: true},
  type: {type: String, default: ''},
  bookAccount: {type: String, default: ''},
  bookNo: {type: String, default: ''},
  firstLeaf: {type: Number, default: null},
  lastLeaf: {type: Number, default: null},
  usedLeaves: {type: Number, default: 0, min: 0},
  status: {type: String, default: ''},
  normalizedType: {type: String, default: '', index: true},
  normalizedBookNo: {type: String, default: '', index: true},
  rawJson: {type: String, required: true},
}, {timestamps: true, strict: 'throw'});
digitalBookSchema.index({normalizedType: 1, normalizedBookNo: 1}, {unique: true,
  partialFilterExpression: {normalizedType: {$gt: ''}, normalizedBookNo: {$gt: ''}}});
export const DigitalBook = mongoose.model('DigitalBook', digitalBookSchema);

const digitalBookMovementSchema = new Schema({
  operationId: {type: String, required: true, unique: true},
  kind: {type: String, required: true, enum: ['Issue', 'Return']},
  bookIds: {type: [Schema.Types.ObjectId], required: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', required: true, index: true},
  profileLegacyId: {type: String, required: true, index: true},
  departmentId: {type: Schema.Types.ObjectId, ref: 'Department', required: true},
  actorId: {type: Schema.Types.ObjectId, ref: 'User', required: true},
  date: {type: String, required: true},
  fingerprint: {type: String, required: true},
  beforeJson: {type: String, required: true},
  afterJson: {type: String, required: true},
  rawJson: {type: String, default: '{}'},
}, {timestamps: true, strict: 'throw'});
export const DigitalBookMovement = mongoose.model('DigitalBookMovement', digitalBookMovementSchema);

const digitalOperationSchema = new Schema({
  operationId: {type: String, required: true, unique: true},
  kind: {type: String, required: true},
  fingerprint: {type: String, required: true},
  responseJson: {type: String, required: true},
  actorId: {type: Schema.Types.ObjectId, ref: 'User', required: true},
  departmentId: {type: Schema.Types.ObjectId, ref: 'Department', required: true},
}, {timestamps: true, strict: 'throw'});
export const DigitalOperation = mongoose.model('DigitalOperation', digitalOperationSchema);

const digitalCustomerSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  identityKey: {type: String, unique: true, sparse: true},
  name: {type: String, required: true},
  mobile: {type: String, required: true},
  place: {type: String, default: ''},
  ownerProfileLegacyId: {type: String, required: true, index: true},
  ownerProfileId: {type: Schema.Types.ObjectId, ref: 'Profile', index: true},
  createdByUserId: {type: Schema.Types.ObjectId, ref: 'User'},
  rawJson: {type: String, required: true},
}, {timestamps: true, strict: 'throw'});
export const DigitalCustomer = mongoose.model('DigitalCustomer', digitalCustomerSchema);

const digitalPurposeSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  name: {type: String, required: true},
  normalizedName: {type: String, required: true},
  ownerProfileLegacyId: {type: String, default: null, index: true},
  active: {type: Boolean, default: true},
  actorId: {type: Schema.Types.ObjectId, ref: 'User'},
  rawJson: {type: String, required: true},
}, {timestamps: true, strict: 'throw'});
digitalPurposeSchema.index({normalizedName: 1, ownerProfileLegacyId: 1}, {unique: true});
export const DigitalPurpose = mongoose.model('DigitalPurpose', digitalPurposeSchema);

const digitalReceiptPurposeSchema = new Schema({
  purposeId: {type: Schema.Types.ObjectId, ref: 'DigitalPurpose', required: true},
  legacyId: {type: String, required: true}, name: {type: String, required: true},
  amountPaise: {type: Number, required: true, min: 0},
}, {_id: false, strict: 'throw'});
const digitalReceiptSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  operationId: {type: String, required: true, unique: true},
  fingerprint: {type: String, required: true},
  bookId: {type: Schema.Types.ObjectId, ref: 'DigitalBook', required: true, index: true},
  bookLegacyId: {type: String, required: true},
  bookNo: {type: String, required: true},
  bookType: {type: String, required: true},
  leaf: {type: Number, required: true},
  receiptNumber: {type: String, required: true},
  customerId: {type: Schema.Types.ObjectId, ref: 'DigitalCustomer', required: true, index: true},
  customerLegacyId: {type: String, required: true},
  customerName: {type: String, required: true},
  customerMobile: {type: String, required: true},
  customerPlace: {type: String, default: ''},
  ownerProfileLegacyId: {type: String, required: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', required: true, index: true},
  profileLegacyId: {type: String, required: true, index: true},
  actorId: {type: Schema.Types.ObjectId, ref: 'User', required: true},
  departmentId: {type: Schema.Types.ObjectId, ref: 'Department', required: true},
  date: {type: String, required: true},
  occurredAt: {type: Date, required: true},
  cashPaise: {type: Number, required: true, min: 0},
  bankPaise: {type: Number, required: true, min: 0},
  totalPaise: {type: Number, required: true, min: 1},
  purposes: {type: [digitalReceiptPurposeSchema], default: []},
  description: {type: String, default: ''},
  receiverName: {type: String, default: ''},
  rawJson: {type: String, required: true},
}, {timestamps: true, strict: 'throw'});
digitalReceiptSchema.index({bookId: 1, leaf: 1}, {unique: true});
export const DigitalReceipt = mongoose.model('DigitalReceipt', digitalReceiptSchema);

const digitalHandoverSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  operationId: {type: String},
  profileLegacyId: {type: String, required: true, index: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', index: true},
  date: {type: String, required: true},
  cashPaise: {type: Number, required: true}, bankPaise: {type: Number, required: true},
  status: {type: String, default: 'Completed'},
  cashierName: {type: String, default: ''},
  cashierUserId: {type: Schema.Types.ObjectId, ref: 'User'},
  cashierProfileLegacyId: {type: String, default: ''},
  departmentId: {type: Schema.Types.ObjectId, ref: 'Department'},
  reference: {type: String, default: ''},
  totalPaise: {type: Number, default: 0},
  occurredAt: {type: Date},
  rawJson: {type: String, required: true},
}, {timestamps: true, strict: 'throw'});
digitalHandoverSchema.index({operationId: 1}, {unique: true, partialFilterExpression: {operationId: {$type: 'string', $gt: ''}}});
export const DigitalHandover = mongoose.model('DigitalHandover', digitalHandoverSchema);

const adminHandoverSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  operationId: {type: String},
  profileLegacyId: {type: String, required: true, index: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', index: true},
  date: {type: String, required: true},
  cashPaise: {type: Number, required: true}, bankPaise: {type: Number, required: true}, totalPaise: {type: Number, default: 0},
  status: {type: String, default: 'Completed'},
  cashierName: {type: String, default: ''},
  cashierUserId: {type: Schema.Types.ObjectId, ref: 'User'},
  cashierProfileLegacyId: {type: String, default: ''},
  departmentId: {type: Schema.Types.ObjectId, ref: 'Department'},
  reference: {type: String, default: ''},
  occurredAt: {type: Date},
  rawJson: {type: String, required: true},
}, {timestamps: true, strict: 'throw'});
adminHandoverSchema.index({operationId: 1}, {unique: true, partialFilterExpression: {operationId: {$type: 'string', $gt: ''}}});
export const AdminHandover = mongoose.model('AdminHandover', adminHandoverSchema);

const bookTypeIssueBalanceSchema = new Schema({
  profileLegacyId: {type: String, required: true, index: true},
  bookType: {type: String, required: true},
  normalizedBookType: {type: String, required: true},
  initialIssued: {type: Boolean, default: false},
  initialIssueQty: {type: Number, default: 0},
  initialIssueDate: {type: String, default: null},
  issuedCount: {type: Number, default: 0},
  returnedCount: {type: Number, default: 0},
  replacementBalance: {type: Number, default: 0},
  version: {type: Number, default: 0},
}, {timestamps: true, strict: 'throw'});
bookTypeIssueBalanceSchema.index({profileLegacyId: 1, normalizedBookType: 1}, {unique: true});
export const BookTypeIssueBalance = mongoose.model('BookTypeIssueBalance', bookTypeIssueBalanceSchema);

const bookSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  profileLegacyId: {type: String, index: true},
  bookNo: {type: String, default: ''},
  type: {type: String, default: ''},
  status: {type: String, default: ''},
  issuedToLegacyId: {type: String, default: null, index: true},
  issueDate: {type: String, default: null},
  group: {type: String, default: null},
  rawJson: {type: String, required: true},
}, {timestamps: true, strict: 'throw'});
export const Book = mongoose.model('Book', bookSchema);

const boxSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  profileLegacyId: {type: String, index: true},
  boxNo: {type: String, default: ''},
  type: {type: String, default: ''},
  status: {type: String, default: ''},
  issuedToLegacyId: {type: String, default: null, index: true},
  issueDate: {type: String, default: null},
  group: {type: String, default: null},
  rawJson: {type: String, required: true},
}, {timestamps: true, strict: 'throw'});
export const Box = mongoose.model('Box', boxSchema);

const boxCustomerSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  profileLegacyId: {type: String, default: null, index: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', index: true},
  originalOwnerLegacyId: {type: String, default: null},
  createdByProfileLegacyId: {type: String, default: null},
  createdByUserId: {type: Schema.Types.ObjectId, ref: 'User'},
  identityKey: {type: String, unique: true, sparse: true},
  name: {type: String, default: ''},
  mobile: {type: String, default: ''},
  address: {type: String, default: ''},
  landmark: {type: String, default: ''},
  date: {type: String, default: ''},
  stockStored: {type: Schema.Types.Mixed},
  rawJson: {type: String, required: true},
}, {timestamps: true, strict: 'throw'});
export const BoxCustomer = mongoose.model('BoxCustomer', boxCustomerSchema);

const boxCollectionSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  operationId: {type: String, unique: true, sparse: true},
  profileLegacyId: {type: String, default: null, index: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', index: true},
  sheetLegacyId: {type: String, default: null},
  customerLegacyId: {type: String, default: null, index: true},
  customerId: {type: Schema.Types.ObjectId, ref: 'BoxCustomer'},
  date: {type: String, default: ''},
  amountStored: {type: Number, default: 0},
  amountPaise: {type: Number, default: null, min: 0},
  collectedByLegacyId: {type: String, default: null, index: true},
  collectedByName: {type: String, default: ''},
  collectedByProfileId: {type: Schema.Types.ObjectId, ref: 'Profile'},
  actorId: {type: Schema.Types.ObjectId, ref: 'User'},
  departmentId: {type: Schema.Types.ObjectId, ref: 'Department'},
  occurredAt: {type: Date},
  rawJson: {type: String, required: true},
}, {timestamps: true, strict: 'throw'});
export const BoxCollection = mongoose.model('BoxCollection', boxCollectionSchema);

const boxMoveChangeSchema = new Schema({
  type: {type: String, default: ''},
  condition: {type: String, default: ''},
  count: {type: Number, default: 0, min: 0},
  from: {type: Schema.Types.Mixed, default: null},
}, {_id: false, strict: 'throw'});
const boxMoveSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  operationId: {type: String, unique: true, sparse: true},
  profileLegacyId: {type: String, default: null, index: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', index: true},
  customerLegacyId: {type: String, default: null},
  customerOwnerLegacyId: {type: String, default: null},
  customerName: {type: String, default: ''},
  date: {type: String, default: ''},
  action: {type: String, default: ''},
  changes: {type: [boxMoveChangeSchema], default: []},
  hasUnitChanges: {type: Boolean, default: false},
  unitChanges: {type: [Schema.Types.Mixed], default: []},
  reason: {type: String, default: ''},
  actorId: {type: Schema.Types.ObjectId, ref: 'User'},
  departmentId: {type: Schema.Types.ObjectId, ref: 'Department'},
  occurredAt: {type: Date},
  rawJson: {type: String, required: true},
}, {timestamps: true, strict: 'throw'});
export const BoxMove = mongoose.model('BoxMove', boxMoveSchema);

const boxHoldingSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  profileLegacyId: {type: String, default: null, index: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', index: true},
  type: {type: String, default: ''},
  condition: {type: String, default: ''},
  count: {type: Number, default: 0, min: 0},
}, {timestamps: true, strict: 'throw'});
export const BoxHolding = mongoose.model('BoxHolding', boxHoldingSchema);

const boxUnitSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  type: {type: String, required: true, index: true},
  serial: {type: String, unique: true, sparse: true},
  serialWidth: {type: Number, default: 1},
  boxNo: {type: String, default: ''},
  condition: {type: String, required: true, enum: ['Fresh', 'Used', 'Damaged']},
  location: {type: String, required: true, enum: ['stock', 'profile', 'customer', 'lost', 'archived'], index: true},
  profileLegacyId: {type: String, default: '', index: true},
  customerLegacyId: {type: String, default: '', index: true},
  receivedDate: {type: String, default: ''},
  orderLegacyId: {type: String, default: ''},
  lostDate: {type: String, default: ''},
  lostReturned: {type: Boolean, default: false},
  lostReason: {type: String, default: ''},
  lostReturnDate: {type: String, default: ''},
  legacySynthetic: {type: Boolean, default: false},
  version: {type: Number, required: true, default: 0},
  rawJson: {type: String, required: true},
}, {timestamps: true, strict: 'throw'});
boxUnitSchema.index({location: 1, profileLegacyId: 1, type: 1, condition: 1});
boxUnitSchema.index({location: 1, customerLegacyId: 1});
export const BoxUnit = mongoose.model('BoxUnit', boxUnitSchema);

const boxOrderItemSchema = new Schema({
  type: {type: String, required: true},
  count: {type: Number, required: true, min: 1},
  ratePaise: {type: Number, required: true, min: 0},
  serialPrefix: {type: String, default: ''},
  serialStart: {type: Number, default: null},
  serialEnd: {type: Number, default: null},
  serialWidth: {type: Number, default: 1},
}, {_id: false, strict: 'throw'});
const boxOrderSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  date: {type: String, required: true},
  vendor: {type: String, required: true},
  items: {type: [boxOrderItemSchema], default: []},
  originalOrderDate: {type: String, default: ''},
  receivedDate: {type: String, default: null},
  receivedAt: {type: Date, default: null},
  cancelledAt: {type: Date, default: null},
  cancelledBy: {type: Schema.Types.ObjectId, ref: 'User', default: null},
  editHistory: {type: [Schema.Types.Mixed], default: []},
  version: {type: Number, required: true, default: 0},
  rawJson: {type: String, required: true},
}, {timestamps: true, strict: 'throw'});
export const BoxOrder = mongoose.model('BoxOrder', boxOrderSchema);

const boxTypeSchema = new Schema({
  name: {type: String, required: true, unique: true},
  serialPrefix: {type: String, default: ''},
  serialStart: {type: Number, default: null},
  serialWidth: {type: Number, default: 1},
  nextSerial: {type: Number, default: null},
  rawJson: {type: String, required: true},
}, {timestamps: true, strict: 'throw'});
boxTypeSchema.index({serialPrefix: 1}, {unique: true, partialFilterExpression: {serialPrefix: {$gt: ''}}});
export const BoxType = mongoose.model('BoxType', boxTypeSchema);

const boxInventoryConfigSchema = new Schema({
  _id: {type: String, default: 'primary'},
  vendors: {type: [String], default: []},
  unverifiedSerialRanges: {type: [Schema.Types.Mixed], default: []},
  serialFreshStartVersion: {type: Number, default: 1},
  unitVersion: {type: Number, default: 1},
}, {strict: 'throw'});
export const BoxInventoryConfig = mongoose.model('BoxInventoryConfig', boxInventoryConfigSchema);

const boxOperationSchema = new Schema({
  operationId: {type: String, required: true, unique: true},
  kind: {type: String, required: true},
  fingerprint: {type: String, required: true},
  responseJson: {type: String, required: true},
  actorId: {type: Schema.Types.ObjectId, ref: 'User', required: true},
  departmentId: {type: Schema.Types.ObjectId, ref: 'Department', required: true},
}, {timestamps: true, strict: 'throw'});
export const BoxOperation = mongoose.model('BoxOperation', boxOperationSchema);

const oldBalanceEntrySchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  profileLegacyId: {type: String, required: true, index: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', index: true},
  date: {type: String, default: ''},
  kind: {type: String, default: 'Old Balance'},
  amountPaise: {type: Number, default: 0},
  balancePaise: {type: Number, default: 0},
  note: {type: String, default: ''},
  rawJson: {type: String, required: true},
}, {timestamps: true, strict: 'throw'});
export const OldBalanceEntry = mongoose.model('OldBalanceEntry', oldBalanceEntrySchema);

const slrHistorySchema = new Schema({
  receiptId: {type: String, required: true},
  date: {type: String, required: true},
  capturedAt: {type: String, required: true},
  cashPaise: {type: Number, required: true, min: 0},
  voucherPaise: {type: Number, required: true, min: 0},
  transferPaise: {type: Number, required: true, min: 0},
  totalPaise: {type: Number, required: true, min: 1},
  appliedPaise: {type: Number, required: true, min: 0},
  excessPaise: {type: Number, required: true, min: 0},
  principalPaise: {type: Number, required: true, min: 0},
  outstandingPaise: {type: Number, required: true, min: 0},
  duePaiseBefore: {type: Number, required: true, min: 0},
  installmentPaise: {type: Number, required: true, min: 0},
  scheduleLabel: {type: String, required: true},
  nextPayment: {type: String, required: true},
  note: {type: String, default: ''},
  actorId: {type: Schema.Types.ObjectId, ref: 'User'},
  rawJson: {type: String},
}, {_id: false, strict: 'throw'});
const slrAgreementSchema = new Schema({
  legacyId: {type: String, required: true, unique: true},
  profileLegacyId: {type: String, required: true, index: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', required: true, index: true},
  serial: {type: Number, required: true, min: 1},
  date: {type: String, required: true},
  principalPaise: {type: Number, required: true, min: 1},
  remainingPaise: {type: Number, required: true, min: 0},
  installmentPaise: {type: Number, required: true, min: 1},
  n: {type: Number, required: true, min: 1},
  t: {type: String, required: true, enum: ['Day', 'Week', 'Month', 'Year']},
  start: {type: String, required: true},
  next: {type: String, required: true},
  partialPaise: {type: Number, required: true, min: 0, default: 0},
  cycle: {type: Number, required: true, min: 1, default: 1},
  history: {type: [slrHistorySchema], default: []},
  creationReceiptId: {type: String, required: true},
  rawJson: {type: String},
  version: {type: Number, required: true, default: 0},
}, {timestamps: true, strict: 'throw'});
slrAgreementSchema.index({serial: 1}, {unique: true});
export const SlrAgreement = mongoose.model('SlrAgreement', slrAgreementSchema);

const slrPaymentSchema = new Schema({
  legacyId: {type: String, unique: true, sparse: true},
  operationId: {type: String, unique: true, sparse: true},
  agreementId: {type: Schema.Types.ObjectId, ref: 'SlrAgreement', required: true, index: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', required: true, index: true},
  receiptId: {type: String, required: true},
  date: {type: String, required: true},
  capturedAt: {type: String, required: true},
  cashPaise: {type: Number, required: true, min: 0},
  voucherPaise: {type: Number, required: true, min: 0},
  transferPaise: {type: Number, required: true, min: 0},
  totalPaise: {type: Number, required: true, min: 1},
  appliedPaise: {type: Number, required: true, min: 0},
  excessPaise: {type: Number, required: true, min: 0},
  duePaiseBefore: {type: Number, required: true, min: 0},
  outstandingAfterPaise: {type: Number, required: true, min: 0},
  actorId: {type: Schema.Types.ObjectId, ref: 'User'},
  rawJson: {type: String},
}, {timestamps: true, strict: 'throw'});
export const SlrPayment = mongoose.model('SlrPayment', slrPaymentSchema);

const specialCommissionSchema = new Schema({
  specialId: {type: String, required: true},
  name: {type: String, required: true, trim: true},
  group: {type: String, required: true, enum: ['G1', 'G2']},
  percentBps: {type: Number, required: true, min: 0, max: 10000},
}, {_id: false, strict: 'throw'});

const profileFinanceConfigSchema = new Schema({
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', required: true, unique: true, index: true},
  profileLegacyId: {type: String, required: true, index: true},
  generalCommissionOneBps: {type: Number, required: true, min: 0, max: 10000, default: 0},
  generalCommissionTwoBps: {type: Number, required: true, min: 0, max: 10000, default: 0},
  generalAllowanceOneBps: {type: Number, required: true, min: 0, max: 10000, default: 0},
  generalAllowanceTwoBps: {type: Number, required: true, min: 0, max: 10000, default: 0},
  specialCommissions: {type: [specialCommissionSchema], default: []},
  version: {type: Number, required: true, default: 0},
  history: {type: [Schema.Types.Mixed], default: []},
}, {timestamps: true, strict: 'throw'});
export const ProfileFinanceConfig = mongoose.model('ProfileFinanceConfig', profileFinanceConfigSchema);

const categoryThresholdSchema = new Schema({
  c1Paise: {type: Number, required: true, min: 1},
  c2Paise: {type: Number, required: true, min: 1},
  c3Paise: {type: Number, required: true, min: 1},
  c4Paise: {type: Number, required: true, min: 1},
  c5Paise: {type: Number, required: true, min: 1},
}, {_id: false, strict: 'throw'});
const categoryThresholdConfigSchema = new Schema({
  key: {type: String, required: true, unique: true, default: 'default'},
  thresholds: {type: categoryThresholdSchema, required: true},
  version: {type: Number, required: true, default: 0},
  history: {type: [Schema.Types.Mixed], default: []},
}, {timestamps: true, strict: 'throw'});
export const CategoryThresholdConfig = mongoose.model('CategoryThresholdConfig', categoryThresholdConfigSchema);

const fieldBillFinancialSchema = new Schema({
  billId: {type: Schema.Types.ObjectId, ref: 'Bill', required: true, unique: true, index: true},
  billLegacyId: {type: String, required: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', required: true, index: true},
  profileLegacyId: {type: String, required: true, index: true},
  operationId: {type: String, required: true, unique: true},
  status: {type: String, required: true, enum: ['Draft', 'Completed'], default: 'Draft'},
  billDate: {type: String, required: true},
  completedAt: {type: Date, default: null},
  completedBy: {type: Schema.Types.ObjectId, ref: 'User', default: null},
  currentVersion: {type: Number, required: true, default: 1},
  versions: {type: [Schema.Types.Mixed], default: []},
}, {timestamps: true, strict: 'throw'});
export const FieldBillFinancial = mongoose.model('FieldBillFinancial', fieldBillFinancialSchema);

const categoryHistorySchema = new Schema({
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', required: true, index: true},
  profileLegacyId: {type: String, required: true, index: true},
  group: {type: String, required: true, enum: ['G1', 'G2']},
  period: {type: Number, required: true, min: 1, max: 2},
  billId: {type: Schema.Types.ObjectId, ref: 'Bill', required: true},
  financialId: {type: Schema.Types.ObjectId, ref: 'FieldBillFinancial', required: true},
  billDate: {type: String, required: true},
  baseCategory: {type: String, required: true},
  category: {type: String, required: true},
  xClassification: {type: Boolean, required: true, default: false},
  reason: {type: String, default: ''},
  actorId: {type: Schema.Types.ObjectId, ref: 'User'},
  revision: {type: Number, required: true, default: 1},
}, {timestamps: true, strict: 'throw'});
categoryHistorySchema.index({profileId: 1, createdAt: -1});
export const CategoryHistory = mongoose.model('CategoryHistory', categoryHistorySchema);

const permissionLetterSchema = new Schema({
  operationId: {type: String, required: true, unique: true},
  profileId: {type: Schema.Types.ObjectId, ref: 'Profile', required: true, index: true},
  profileLegacyId: {type: String, required: true, index: true},
  billId: {type: Schema.Types.ObjectId, ref: 'Bill', required: true, index: true},
  financialId: {type: Schema.Types.ObjectId, ref: 'FieldBillFinancial', required: true, index: true},
  attachment: {
    fileName: {type: String, required: true},
    mimeType: {type: String, required: true},
    sizeBytes: {type: Number, required: true, min: 1},
    sha256: {type: String, required: true},
    contentBase64: {type: String, required: true},
  },
  note: {type: String, default: ''},
  status: {type: String, required: true, enum: ['Attached', 'Done', 'Used'], default: 'Attached'},
  attachedBy: {type: Schema.Types.ObjectId, ref: 'User', required: true},
  doneBy: {type: Schema.Types.ObjectId, ref: 'User', default: null},
  doneAt: {type: Date, default: null},
  usedAt: {type: Date, default: null},
  usedByIssueId: {type: Schema.Types.ObjectId, ref: 'BookIssue', default: null},
  events: {type: [Schema.Types.Mixed], default: []},
}, {timestamps: true, strict: 'throw'});
permissionLetterSchema.index({profileId: 1, status: 1, createdAt: -1});
export const PermissionLetter = mongoose.model('PermissionLetter', permissionLetterSchema);
