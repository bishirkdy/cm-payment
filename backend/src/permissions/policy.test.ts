import {describe, expect, it} from 'vitest';
import {authorize, inheritedCategory, type Actor, type PolicyInput} from './policy.js';

const actor: Actor = {userId: 'U-1', systemRole: 'user', profileId: 'P-1', departmentIds: ['D-1', 'D-2'], activeDepartmentId: 'D-1'};
const base: PolicyInput = {actor, category: 'field-executive', nodeId: 'contacts.profile', operation: 'view',
  grants: [{nodeId: 'contacts.profile', level: 'view', scope: 'ownDepartment'}],
  applicability: [{nodeId: 'contacts.profile', eligibleDepartmentIds: ['D-1', 'D-2']}], record: {profileId: 'P-1', departmentId: 'D-1'}};

describe('Part 01 authorization boundaries', () => {
  it('applies only the active assignment and never combines department permissions', () => {
    expect(authorize(base)).toBe(true);
    expect(authorize({...base, actor: {...actor, activeDepartmentId: 'D-3'}})).toBe(false);
    expect(authorize({...base, record: {profileId: 'P-1', departmentId: 'D-2'}})).toBe(false);
    expect(authorize({...base, operation: 'operate'})).toBe(false);
  });
  it('keeps applicability independent from access, enforces profile scope and Part 02 view-only Profile', () => {
    expect(authorize({...base, applicability: []})).toBe(false);
    expect(authorize({...base, grants: [{nodeId: 'contacts.profile', level: 'full', scope: 'ownProfile'}], record: {profileId: 'P-2', departmentId: 'D-1'}})).toBe(false);
    expect(authorize({...base, grants: [{nodeId: 'contacts.profile', level: 'full', scope: 'ownProfile'}], operation: 'operate'})).toBe(false);
    expect(authorize({...base, category: 'office', grants: [{nodeId: 'contacts.profile', level: 'full', scope: 'ownProfile'}]})).toBe(true);
  });
  it('enforces Office own-Profile access and hides unrelated admin/issue modules', () => {
    const officeBase: PolicyInput = {...base, category: 'office', grants: [{nodeId: 'contacts', level: 'full', scope: 'allApplicable'}, {nodeId: 'transactions', level: 'full', scope: 'allApplicable'}, {nodeId: 'inventory', level: 'full', scope: 'allApplicable'}, {nodeId: 'search', level: 'view', scope: 'allApplicable'}], applicability: [{nodeId: 'contacts.profile', eligibleDepartmentIds: ['D-1']}, {nodeId: 'search', eligibleDepartmentIds: ['D-1']}, {nodeId: 'transactions.digitalPayment', eligibleDepartmentIds: ['D-1']}, {nodeId: 'inventory.boxes', eligibleDepartmentIds: ['D-1']}]};
    expect(authorize({...officeBase, nodeId: 'contacts.profile', operation: 'view', record: {profileId: 'P-1', departmentId: 'D-1'}})).toBe(true);
    expect(authorize({...officeBase, nodeId: 'contacts.profile', operation: 'view', record: {profileId: 'P-2', departmentId: 'D-1'}})).toBe(false);
    expect(authorize({...officeBase, nodeId: 'contacts.people', operation: 'view'})).toBe(false);
    expect(authorize({...officeBase, nodeId: 'inventory.bookIssues', operation: 'view'})).toBe(false);
    expect(authorize({...officeBase, nodeId: 'transactions.payments', operation: 'view'})).toBe(false);
    expect(authorize({...officeBase, nodeId: 'transactions.bills', operation: 'view'})).toBe(false);
    expect(authorize({...officeBase, nodeId: 'accounts.handovers', operation: 'view'})).toBe(false);
    expect(authorize({...officeBase, nodeId: 'search', operation: 'view'})).toBe(true);
    expect(authorize({...officeBase, nodeId: 'transactions.digitalPayment', operation: 'view'})).toBe(true);
    expect(authorize({...officeBase, nodeId: 'transactions.digitalPayment', operation: 'operate'})).toBe(false);
    expect(authorize({...officeBase, nodeId: 'inventory.boxes.history', operation: 'view', record: {profileId: 'P-1', departmentId: 'D-1'}})).toBe(true);
    expect(authorize({...officeBase, actor: {...actor, profileId: undefined}, nodeId: 'contacts.profile', operation: 'view', record: undefined})).toBe(false);
  });
  it('keeps explicit No Access above a category template', () => {
    expect(authorize({...base, nodeId: 'contacts.profile.create', operation: 'operate',
      grants: [{nodeId: 'contacts', level: 'none', scope: 'allApplicable'}],
      templateGrants: [{nodeId: 'contacts.profile.create', level: 'full', scope: 'allApplicable'}]})).toBe(false);
  });
  it('grants Management view but not operations and limits Cashier to Handover', () => {
    expect(authorize({...base, category: 'management', grants: [], operation: 'view'})).toBe(true);
    expect(authorize({...base, category: 'management', grants: [], operation: 'operate'})).toBe(false);
    expect(authorize({...base, category: 'cashier', nodeId: 'contacts.profile'})).toBe(false);
    expect(authorize({...base, category: 'cashier', nodeId: 'accounts.handovers', record: undefined})).toBe(false);
  });
  it('allows restricted own-Profile Box/Collection reads but not unrelated Inventory', () => {
    const boxes: PolicyInput = {...base, nodeId: 'inventory.boxes.history', record: {profileId: 'P-1', departmentId: 'D-1'},
      grants: [{nodeId: 'inventory.boxes', level: 'view', scope: 'ownProfile'}],
      applicability: [{nodeId: 'inventory', eligibleDepartmentIds: ['D-1']}]};
    expect(authorize(boxes)).toBe(true);
    expect(authorize({...boxes, record: {profileId: 'P-2', departmentId: 'D-1'}})).toBe(false);
    expect(authorize({...boxes, nodeId: 'inventory.books', templateGrants: [{nodeId: 'inventory', level: 'full', scope: 'allApplicable'}],
      grants: [{nodeId: 'inventory.books', level: 'full', scope: 'allApplicable'}]})).toBe(false);
  });
  it('allows configured cross-Profile Customer operations while keeping Cashier out and Management view-only by default', () => {
    const boxes: PolicyInput = {...base, nodeId: 'inventory.boxes.customerReturn', operation: 'operate',
      grants: [{nodeId: 'inventory.boxes', level: 'full', scope: 'allApplicable'}],
      applicability: [{nodeId: 'inventory.boxes', eligibleDepartmentIds: ['D-1', 'D-2']}], record: {profileId: 'P-2', departmentId: 'D-2'}};
    expect(authorize(boxes)).toBe(true);
    for (const category of ['field-executive', 'pro', 'office', 'other'] as const)
      expect(authorize({...boxes, category})).toBe(true);
    expect(authorize({...boxes, grants: [{nodeId: 'inventory.boxes', level: 'full', scope: 'ownProfile'}]})).toBe(false);
    expect(authorize({...boxes, category: 'cashier'})).toBe(false);
    expect(authorize({...boxes, category: 'management', operation: 'view', grants: [], templateGrants: []})).toBe(true);
    expect(authorize({...boxes, category: 'management', grants: [], templateGrants: boxes.grants})).toBe(false);
    expect(authorize({...boxes, category: 'management', grants: boxes.grants, templateGrants: []})).toBe(true);
  });
  it('never allows Admin to perform the reserved Cashier-only Handover Done', () => {
    expect(authorize({...base, actor: {...actor, systemRole: 'admin'}, operation: 'handover.done'})).toBe(false);
    expect(authorize({...base, category: 'cashier', operation: 'handover.done'})).toBe(false);
    expect(authorize({...base, nodeId: 'admin.departments.manage', actor: {...actor, systemRole: 'admin'}, operation: 'operate', record: undefined})).toBe(true);
    expect(inheritedCategory('pro')).toBe('field-executive');
    expect(inheritedCategory('management')).toBe('office');
  });
  it('scopes Part 07 Payment, Purpose and Handover independently of inherited navigation', () => {
    const grants: PolicyInput['grants'] = [{nodeId: 'transactions.digitalPayment', level: 'full', scope: 'allApplicable'}];
    const office: PolicyInput = {...base, category: 'office', nodeId: 'transactions.digitalPayment.payment',
      operation: 'operate', grants, applicability: [{nodeId: 'transactions.digitalPayment', eligibleDepartmentIds: ['D-1']}],
      record: {profileId: 'P-1', departmentId: 'D-1'}};
    expect(authorize(office)).toBe(true);
    expect(authorize({...office, nodeId: 'transactions.digitalPayment.purpose.manage'})).toBe(false);
    expect(authorize({...office, category: 'field-executive'})).toBe(false);
    expect(authorize({...office, category: 'pro'})).toBe(false);
    expect(authorize({...office, category: 'other'})).toBe(false);
    expect(authorize({...office, category: 'cashier'})).toBe(false);
    const cashier = {...office, category: 'cashier' as const, nodeId: 'transactions.digitalPayment.handover' as const,
      operation: 'view' as const};
    expect(authorize(cashier)).toBe(true);
    expect(authorize({...cashier, operation: 'handover.done'})).toBe(true);
    expect(authorize({...cashier, actor: {...actor, systemRole: 'admin'}, operation: 'handover.done'})).toBe(false);
    expect(authorize({...office, actor: {...actor, systemRole: 'admin'}, nodeId: 'transactions.digitalPayment.purpose.manage'})).toBe(true);
  });
});
