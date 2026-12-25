/** Part 01 foundation. Only features already present in the migrated app are grantable. */
export const navigation = {
  'overview': null,
  'contacts': null,
  'contacts.profile': 'contacts',
  'contacts.people': 'contacts',
  'inventory': null,
  'inventory.books': 'inventory',
  'inventory.boxes': 'inventory',
  'inventory.boxes.orders': 'inventory.boxes',
  'inventory.boxes.inventory': 'inventory.boxes',
  'inventory.boxes.profileIssue': 'inventory.boxes',
  'inventory.boxes.profileReturn': 'inventory.boxes',
  'inventory.boxes.customerIssue': 'inventory.boxes',
  'inventory.boxes.customerReturn': 'inventory.boxes',
  'inventory.boxes.addCollection': 'inventory.boxes',
  'inventory.boxes.issued': 'inventory.boxes',
  'inventory.boxes.customers': 'inventory.boxes',
  'inventory.bookIssues': 'inventory',
  'inventory.bookIssues.issue': 'inventory.bookIssues',
  'inventory.bookIssues.urgent': 'inventory.bookIssues',
  'inventory.bookIssues.return': 'inventory.bookIssues',
  'inventory.digitalBooks': 'inventory',
  'inventory.digitalBooks.create': 'inventory.digitalBooks',
  'inventory.digitalBooks.issue': 'inventory.digitalBooks',
  'inventory.digitalBooks.return': 'inventory.digitalBooks',
  'inventory.pressOrders': 'inventory',
  'transactions': null,
  'transactions.bills': 'transactions',
  'transactions.payments': 'transactions',
  'transactions.digitalPayment': 'transactions',
  'transactions.digitalPayment.payment': 'transactions.digitalPayment',
  'transactions.digitalPayment.customers': 'transactions.digitalPayment',
  'transactions.digitalPayment.collection': 'transactions.digitalPayment',
  'transactions.digitalPayment.purpose': 'transactions.digitalPayment',
  'transactions.digitalPayment.purpose.manage': 'transactions.digitalPayment.purpose',
  'transactions.digitalPayment.handover': 'transactions.digitalPayment',
  'accounts': null,
  'accounts.handovers': 'accounts',
  'accounts.handovers.digital': 'accounts.handovers',
  'accounts.handovers.digital.done': 'accounts.handovers.digital',
  'accounts.handovers.admin': 'accounts.handovers',
  'accounts.handovers.admin.done': 'accounts.handovers.admin',
  'management': null,
  'management.status': 'management',
  'resources': null,
  'search': null,
  'contacts.profile.create': 'contacts.profile',
  'contacts.profile.personal': 'contacts.profile',
  'contacts.profile.work': 'contacts.profile',
  'contacts.profile.department': 'contacts.profile',
  'contacts.profile.location': 'contacts.profile',
  'contacts.profile.salary': 'contacts.profile',
  'contacts.profile.period': 'contacts.profile',
  'contacts.profile.commission.general': 'contacts.profile',
  'contacts.profile.commission.special': 'contacts.profile',
  'contacts.profile.allowance': 'contacts.profile',
  'contacts.profile.partnerLedger': 'contacts.profile',
  'contacts.profile.books': 'contacts.profile',
  'contacts.profile.boxes': 'contacts.profile',
  'contacts.profile.collection': 'contacts.profile',
  'contacts.profile.referral': 'contacts.profile',
  'contacts.profile.relief': 'contacts.profile',
  'contacts.profile.assets': 'contacts.profile',
  'contacts.profile.bank': 'contacts.profile',
  'contacts.profile.oldBalance': 'contacts.profile',
  'contacts.profile.calendar': 'contacts.profile',
  'contacts.profile.attendance': 'contacts.profile',
  'contacts.profile.attendance.print': 'contacts.profile.attendance',
  'contacts.profile.attendance.download': 'contacts.profile.attendance',
  'contacts.profile.attendance.share': 'contacts.profile.attendance',
  'inventory.boxes.history': 'inventory.boxes',
  'inventory.boxes.history.print': 'inventory.boxes.history',
  'inventory.boxes.history.download': 'inventory.boxes.history',
  'inventory.boxes.history.share': 'inventory.boxes.history',
  'inventory.boxes.orders.print': 'inventory.boxes.orders',
  'inventory.boxes.orders.download': 'inventory.boxes.orders',
  'inventory.boxes.orders.share': 'inventory.boxes.orders',
  'inventory.boxes.inventory.print': 'inventory.boxes.inventory',
  'inventory.boxes.inventory.download': 'inventory.boxes.inventory',
  'inventory.boxes.inventory.share': 'inventory.boxes.inventory',
  'inventory.boxes.issued.print': 'inventory.boxes.issued',
  'inventory.boxes.issued.download': 'inventory.boxes.issued',
  'inventory.boxes.issued.share': 'inventory.boxes.issued',
  'inventory.boxes.customers.print': 'inventory.boxes.customers',
  'inventory.boxes.customers.download': 'inventory.boxes.customers',
  'inventory.boxes.customers.share': 'inventory.boxes.customers',
  'inventory.boxes.collectionTracking': 'inventory.boxes',
  'inventory.boxes.collectionTracking.print': 'inventory.boxes.collectionTracking',
  'inventory.boxes.collectionTracking.download': 'inventory.boxes.collectionTracking',
  'inventory.boxes.collectionTracking.share': 'inventory.boxes.collectionTracking',
  'inventory.boxes.collectedByOthers': 'inventory.boxes',
  'inventory.boxes.collectedByOthers.print': 'inventory.boxes.collectedByOthers',
  'inventory.boxes.collectedByOthers.download': 'inventory.boxes.collectedByOthers',
  'inventory.boxes.collectedByOthers.share': 'inventory.boxes.collectedByOthers',
  'transactions.slr': 'transactions',
  'transactions.slr.pay': 'transactions.slr',
  'transactions.payments.receive': 'transactions.payments',
  'admin.departments.view': null,
  'admin.departments.manage': 'admin.departments.view',
  'admin.users.assign': null,
  'admin.permissions.manage': null,
  'admin.history.view': null,
} as const;

export type Capability = keyof typeof navigation;
export const capabilityKeys = Object.keys(navigation) as Capability[];
export type DepartmentCategory = 'field-executive' | 'pro' | 'office' | 'management' | 'cashier' | 'other';
export const departmentCategories: DepartmentCategory[] = ['field-executive', 'pro', 'office', 'management', 'cashier', 'other'];
export function isRestrictedCategory(category: DepartmentCategory | undefined): boolean {
  return category === 'field-executive' || category === 'pro';
}
export function isOwnProfileOnlyCategory(category: DepartmentCategory | undefined): boolean {
  return category === 'field-executive' || category === 'pro' || category === 'office' || category === 'other';
}
export type AccessLevel = 'none' | 'view' | 'full' | 'custom';
export type RecordScope = 'ownProfile' | 'ownDepartment' | 'selectedDepartments' | 'allApplicable';

export interface Grant {
  nodeId: Capability;
  level: AccessLevel;
  scope: RecordScope;
  selectedDepartmentIds?: string[];
  functions?: Capability[];
}
export interface Applicability {nodeId: Capability; eligibleDepartmentIds: string[]}
export interface Actor {
  userId: string;
  systemRole: 'admin' | 'user';
  profileId?: string;
  departmentIds: string[];
  activeDepartmentId?: string;
}
export interface RecordTarget {profileId?: string; departmentId?: string}
export interface PolicyInput {
  actor: Actor;
  category?: DepartmentCategory;
  grants: Grant[];
  templateGrants?: Grant[];
  applicability: Applicability[];
  nodeId: Capability;
  operation: 'view' | 'operate' | 'handover.done';
  record?: RecordTarget;
}

const adminSettings = new Set<Capability>(['admin.departments.view', 'admin.departments.manage', 'admin.users.assign', 'admin.permissions.manage', 'admin.history.view']);
const inheritance: Partial<Record<DepartmentCategory, DepartmentCategory>> = {pro: 'field-executive', other: 'office', management: 'office'};

function lineage(nodeId: Capability): Capability[] {
  const path: Capability[] = [];
  let current: Capability | null = nodeId;
  while (current) {path.push(current); current = navigation[current];}
  return path;
}

/** Separate eligibility, user authority and business rules. Deny when unconfigured. */
export function authorize(input: PolicyInput): boolean {
  const {actor, nodeId, operation, record} = input;
  if (!(nodeId in navigation)) return false;
  // Part 09: Handover Done is reserved exclusively to an active authorized Cashier.
  if (operation === 'handover.done') {
    if (actor.systemRole === 'admin') return false;
    const active = actor.activeDepartmentId;
    if (!active || !actor.departmentIds.includes(active) || input.category !== 'cashier') return false;
    if (nodeId !== 'accounts.handovers.digital.done' && nodeId !== 'accounts.handovers.admin.done'
      && nodeId !== 'transactions.digitalPayment.handover') return false;
    const paths = lineage(nodeId);
    const grant = paths.map(key => input.grants.find(item => item.nodeId === key)).find(Boolean)
      ?? paths.map(key => input.templateGrants?.find(item => item.nodeId === key)).find(Boolean);
    if (!grant || grant.level === 'none' || grant.level === 'view') return false;
    if (grant.level === 'custom' && !grant.functions?.includes(nodeId)) return false;
    if (record) {
      if (!record.departmentId) return false;
      const rule = paths.map(key => input.applicability.find(item => item.nodeId === key)).find(Boolean);
      if (!rule || !rule.eligibleDepartmentIds.includes(record.departmentId)) return false;
      const scope = grant.scope ?? 'allApplicable';
      if (scope === 'ownProfile' && (!actor.profileId || record.profileId !== actor.profileId)) return false;
      if (scope === 'ownDepartment' && record.departmentId !== active) return false;
      if (scope === 'selectedDepartments' && (!record.departmentId || !grant.selectedDepartmentIds?.includes(record.departmentId))) return false;
    }
    return true;
  }
  if (adminSettings.has(nodeId)) {
    if (actor.systemRole === 'admin') return true;
    // Part 08: Management has applicable administration view access, no credential exposure, no manage authority.
    if (input.category === 'management' && operation === 'view' && (nodeId === 'admin.departments.view' || nodeId === 'admin.history.view')) return true;
    return false;
  }
  if (nodeId === 'inventory.bookIssues.urgent') {
    if (actor.systemRole !== 'admin') return false;
    if (isRestrictedCategory(input.category)) return false;
  }
  if (nodeId.startsWith('inventory.digitalBooks') && operation === 'operate' && actor.systemRole !== 'admin') return false;
  if (nodeId === 'transactions.digitalPayment.purpose.manage' && operation === 'operate' && actor.systemRole !== 'admin') return false;
  const active = actor.activeDepartmentId;
  if (!active || !actor.departmentIds.includes(active) || !input.category) return false;
  if (input.category === 'cashier' && !lineage(nodeId).includes('accounts.handovers') && nodeId !== 'accounts'
    && nodeId !== 'transactions.digitalPayment.handover') return false;
  // Part 10 Other Departments: Office-equivalent default except Digital Payment.
  if (input.category === 'other' && nodeId.startsWith('transactions.digitalPayment')) return false;
  // Management: complete view access, but no inherited Office/Other operational
  // expansion for Bills/Payments/SLR/Admin functions except Box/Digital Payment
  // operations explicitly granted in Parts 05/07.
  if (input.category === 'management' && operation === 'operate') {
    if (nodeId.startsWith('transactions.bills') || nodeId.startsWith('transactions.payments') || nodeId.startsWith('transactions.slr')) return false;
    if (nodeId.startsWith('admin.')) return false;
  }
  const restricted = isRestrictedCategory(input.category);
  const office = input.category === 'office';
  // Office: own Profile only, no People list, no unrelated admin modules or
  // physical Book Issue authority. Digital Payment is visible only as a
  // navigation placeholder until Part 07.
  const ownProfileOnly = office || input.category === 'other';
  if (ownProfileOnly) {
    if (nodeId === 'contacts.people') return false;
    if (nodeId.startsWith('contacts.profile')) {
      if (nodeId === 'contacts.profile.create') return false;
      if (actor.systemRole !== 'admin') {
        if (!actor.profileId) return false;
        if (record && record.profileId !== actor.profileId) return false;
        if (operation !== 'view') return false;
        if (input.category === 'other') {
          const hidden = ['contacts.profile.location','contacts.profile.salary','contacts.profile.period','contacts.profile.commission.general','contacts.profile.commission.special','contacts.profile.allowance','contacts.profile.partnerLedger','contacts.profile.oldBalance','contacts.profile.calendar','contacts.profile.attendance'];
          if (hidden.some(h => nodeId === h || nodeId.startsWith(h + '.'))) return false;
        }
      } else {
        // Admin: no own-profile list without mapped own profile; cross-profile admin actions require an explicit record.
        if (!record && !actor.profileId) return false;
      }
    }
    if (actor.systemRole !== 'admin') {
      if (nodeId.startsWith('inventory.bookIssues') || nodeId === 'transactions.payments' || nodeId.startsWith('transactions.payments.')
        || nodeId === 'transactions.bills' || nodeId.startsWith('transactions.slr') || nodeId.startsWith('accounts.handovers')
        || nodeId.startsWith('admin.')) return false;
      if (nodeId.startsWith('inventory.') && !nodeId.startsWith('inventory.boxes')) return false;
      if (input.category === 'other' && nodeId.startsWith('transactions.digitalPayment')) return false;
    } else {
      if (input.category === 'other' && nodeId.startsWith('transactions.digitalPayment') && operation === 'operate') return false;
    }
  }
  if (restricted) {
    // Field Executive/PRO: no general People list, no general Profile list,
    // and only their own assigned Profile can be viewed. No Profile writes.
    if (nodeId === 'contacts.profile.create') return false;
    if (nodeId === 'contacts.people') return false;
    if (nodeId.startsWith('contacts.profile')) {
      if (!actor.profileId) return false;
      if (operation !== 'view') return false;
      if (record && record.profileId !== actor.profileId) return false;
    }
    // SLR operations are hidden/denied for FE/PRO; Admin with a normal
    // administrative Department assignment keeps access through grants.
    if (nodeId.startsWith('transactions.slr') && actor.systemRole !== 'admin') return false;
    // Part 02 only authorizes own-Profile Box/Collection reads; unrelated
    // inventory remains unavailable to restricted departments.
    if (nodeId.startsWith('inventory.') && !nodeId.startsWith('inventory.boxes')) return false;
  }
  // Management has complete viewing access, but this does not authorize writes.
  const managementView = input.category === 'management' && operation === 'view';
  const paths = lineage(nodeId);
  if (input.category === 'management' && operation === 'operate' && paths.includes('transactions.slr')) return false;
  // Management inherits Office's navigation template for visibility; Box
  // operations require an explicit User/Department grant, never view expansion.
  if (input.category === 'management' && operation === 'operate' && paths.includes('inventory.boxes')
    && !paths.some(key => input.grants.some(item => item.nodeId === key && (item.level === 'full' || item.level === 'custom')))) return false;
  // An explicit User Access choice overrides category templates, even when
  // the template is configured at a more specific child function.
  const grant = paths.map(key => input.grants.find(item => item.nodeId === key)).find(Boolean)
    ?? paths.map(key => input.templateGrants?.find(item => item.nodeId === key)).find(Boolean);
  // Part 09: Admin/Management may view both Handover sections but never complete Done.
  if (operation === 'view' && (nodeId === 'accounts.handovers' || nodeId.startsWith('accounts.handovers.') || nodeId === 'transactions.digitalPayment.handover')) {
    if (actor.systemRole === 'admin' || input.category === 'management') return true;
  }
  if (nodeId.startsWith('transactions.digitalPayment')) {
    if (['other', 'field-executive', 'pro'].includes(input.category)) return false;
    if (input.category === 'cashier' && nodeId !== 'transactions.digitalPayment.handover') return false;
    if (office && nodeId === 'transactions.digitalPayment.purpose.manage' && actor.systemRole !== 'admin') return false;
  }
  if (grant?.level === 'none') return false;
  if (!grant && !managementView) return false;
  if (operation === 'operate' && (!grant || grant.level === 'view')) return false;
  if (grant?.level === 'custom' && (!grant.functions?.includes(nodeId))) return false;
  // Department Applicability is independent of User Access: an allowed
  // operation may still have no eligible target records. SLR applicability is
  // deliberately independent of the operator's Department Applicability.
  // Restricted FE/PRO viewing their own unmapped Profile keeps the preserved
  // legacy Department label visible without inventing a Department mapping.
  if (nodeId === 'transactions.digitalPayment' && operation === 'operate') return false;
  if (record) {
    const slrOperation = paths.includes('transactions.slr');
    const ownUnmappedProfileView = restricted && nodeId.startsWith('contacts.profile') && operation === 'view'
      && !!actor.profileId && record.profileId === actor.profileId && !record.departmentId;
    if (!slrOperation && !ownUnmappedProfileView) {
      if (!record.departmentId) return false;
      const rule = paths.map(key => input.applicability.find(item => item.nodeId === key)).find(Boolean);
      if (!rule || !rule.eligibleDepartmentIds.includes(record.departmentId)) return false;
    }
    const scope = grant?.scope ?? 'allApplicable';
    if (scope === 'ownProfile' && (!actor.profileId || record.profileId !== actor.profileId)) return false;
    if (!ownUnmappedProfileView) {
      if (scope === 'ownDepartment' && record.departmentId !== active) return false;
      if (scope === 'selectedDepartments' && (!record.departmentId || !grant?.selectedDepartmentIds?.includes(record.departmentId))) return false;
    }
  }
  return true;
}

export function inheritedCategory(category: DepartmentCategory): DepartmentCategory | undefined {
  return inheritance[category];
}
