import {Types} from 'mongoose';
import {actorId as toActorId} from '../auth.js';
import {Department, DepartmentAccessTemplate, DepartmentApplicability, UserAccessPermission} from '../models.js';
import {authorize, capabilityKeys, isOwnProfileOnlyCategory, type Actor, type Applicability, type Capability, type DepartmentCategory, type Grant, type RecordTarget} from './policy.js';

export type UserIdentity = {_id: unknown; role: string; profileId?: string | null; departmentIds?: unknown[]; activeDepartmentId?: unknown};

export async function policyFor(user: UserIdentity) {
  const actor: Actor = {
    userId: String(user._id),
    systemRole: String(user.role).toLowerCase() === 'admin' ? 'admin' : 'user',
    profileId: user.profileId ?? undefined,
    departmentIds: (user.departmentIds ?? []).map(String),
    activeDepartmentId: user.activeDepartmentId ? String(user.activeDepartmentId) : undefined,
  };
  const active = actor.activeDepartmentId && actor.departmentIds.includes(actor.activeDepartmentId)
    ? await Department.findById(actor.activeDepartmentId).lean() : null;
  const category = active?.category as DepartmentCategory | undefined;
  const templateCategory = category === 'pro' ? 'field-executive' : category === 'other' || category === 'management' ? 'office' : category;
  const [access, applicability, template, cashierDepartments] = active ? await Promise.all([
    UserAccessPermission.findOne({userId: toActorId({ _id: actor.userId }), departmentId: active._id}).lean(),
    DepartmentApplicability.find({departmentId: active._id}).lean(),
    templateCategory ? DepartmentAccessTemplate.findOne({category: templateCategory as 'field-executive' | 'office' | 'cashier'}).lean() : Promise.resolve(null),
    Department.find({category: 'cashier'}, {_id: 1}).lean(),
  ]) : [null, [], null, []];
  const cashierIds = new Set(cashierDepartments.map(department => String(department._id)));
  const grants: Grant[] = (access?.grants ?? []).map(value => ({nodeId: value.nodeId as Capability, level: value.level as Grant['level'], scope: value.scope as Grant['scope'],
    selectedDepartmentIds: value.selectedDepartmentIds?.map(String), functions: value.functions as Capability[]}));
  const templateGrants: Grant[] = (template?.grants ?? []).map(value => ({nodeId: value.nodeId as Capability, level: value.level as Grant['level'], scope: value.scope as Grant['scope'],
    selectedDepartmentIds: value.selectedDepartmentIds?.map(String), functions: value.functions as Capability[]}));
  const eligible: Applicability[] = applicability.map(value => ({nodeId: value.nodeId as Capability, eligibleDepartmentIds: value.eligibleDepartmentIds.map(String)}));
  return {
    activeDepartmentId: actor.activeDepartmentId ?? null,
    category,
    restrictedProfileOnly: isOwnProfileOnlyCategory(category) && actor.systemRole !== 'admin',
    isAdmin: actor.systemRole === 'admin',
    can: (nodeId: Capability, operation: 'view' | 'operate' | 'handover.done', record?: RecordTarget) =>
      !(nodeId.startsWith('inventory.boxes') || nodeId === 'contacts.profile.boxes') || !record?.departmentId || !cashierIds.has(record.departmentId)
        ? authorize({actor, category, grants, templateGrants, applicability: eligible, nodeId, operation, record}) : false,
    visible: () => capabilityKeys.filter(nodeId => authorize({actor, category, grants, templateGrants, applicability: eligible, nodeId, operation: 'view'})),
  };
}
