import {BoxCollection, BoxCustomer, BoxMove, BoxOrder, BoxType, BoxUnit, Department, Profile} from '../models.js';
import {boxStatus, matchesBoxSearch, stockSummary, type BoxUnitState} from '../domain/boxInventory.js';
import {profileRecord, profileSummary, resolveProfile, type LeanDoc} from '../part02/views.js';
import {localTime} from '../domain/dates.js';
import type {Capability} from '../permissions/policy.js';
import {policyFor} from '../permissions/service.js';

export const boxFail = (status: number, code: string, message: string) => Object.assign(Error(message), {status, code});
export type BoxPolicy = Awaited<ReturnType<typeof policyFor>>;

export async function boxProfile(value: string): Promise<LeanDoc> {
  const profile = await resolveProfile(value);
  if (!profile) throw boxFail(404, 'PROFILE_NOT_FOUND', 'Profile not found.');
  if (!profile.legacyId) throw boxFail(409, 'PROFILE_UNMAPPED', 'Profile needs a stable ID for Box operations.');
  return profile;
}

export function boxPermission(policy: BoxPolicy, node: Capability, operation: 'view' | 'operate', profile?: LeanDoc) {
  if (!policy.can(node, operation, profile ? profileRecord(profile) : undefined))
    throw boxFail(403, 'FORBIDDEN', 'Box access is not permitted for this Department/Profile.');
}

export async function profileMaps() {
  const [profiles, customers] = await Promise.all([
    Profile.find({}, {legacyId: 1, name: 1, departmentId: 1, status: 1}).lean(),
    BoxCustomer.find({}).lean(),
  ]);
  return {profiles: new Map(profiles.map(item => [item.legacyId ?? String(item._id), item as LeanDoc])),
    customers: new Map(customers.map(item => [item.legacyId, item as LeanDoc]))};
}

function unitRecord(unit: LeanDoc, profiles: Map<string, LeanDoc>, customers: Map<string, LeanDoc>) {
  if (unit.location === 'stock' || unit.location === 'archived') return null;
  const owner = profiles.get(unit.profileLegacyId);
  if (unit.location === 'customer') {
    const customer = customers.get(unit.customerLegacyId);
    return owner ?? (customer ? profiles.get(customer.profileLegacyId) : undefined) ?? null;
  }
  return owner ?? null;
}

export function unitView(unit: LeanDoc, profiles: Map<string, LeanDoc>, customers: Map<string, LeanDoc>, issueDates: Map<string, string>) {
  const customer = customers.get(unit.customerLegacyId);
  const profile = profiles.get(unit.profileLegacyId);
  return {id: String(unit._id), legacyId: unit.legacyId, type: unit.type, serial: unit.serial || '', boxNo: unit.boxNo || '', condition: unit.condition,
    status: boxStatus(unit as BoxUnitState), location: unit.location, profileLegacyId: unit.profileLegacyId || '', customerLegacyId: unit.customerLegacyId || '',
    holder: unit.location === 'stock' ? 'Administrative Stock' : unit.location === 'customer' ? customer?.name || unit.customerLegacyId
      : unit.location === 'lost' ? unit.lostReturned ? 'Lost — Closed' : 'Lost — Pending' : profile?.name || unit.profileLegacyId,
    profileName: profile?.name || '', customerName: customer?.name || '', customerMobile: customer?.mobile || '',
    issueDate: issueDates.get(unit.legacyId) || '', receivedDate: unit.receivedDate || '',
    lostDate: unit.lostDate || '', lostReturned: unit.lostReturned === true, lostReason: unit.lostReason || '', lostReturnDate: unit.lostReturnDate || '',
    unverified: unit.legacySynthetic === true && !unit.serial};
}

export async function unitRows(policy: BoxPolicy, capability: Capability, filters: {
  profile?: LeanDoc; customerId?: string; query?: string; condition?: string; status?: string; type?: string; location?: string;
}) {
  boxPermission(policy, capability, 'view', filters.profile);
  const {profiles, customers} = await profileMaps();
  const find: Record<string, unknown> = {};
  if (filters.type) find.type = filters.type;
  if (filters.condition && filters.condition !== 'All') find.condition = filters.condition;
  if (filters.location) find.location = filters.location;
  const [all, moves] = await Promise.all([
    BoxUnit.find(find).sort({type: 1, serial: 1, legacyId: 1}).lean(),
    BoxMove.find({action: 'Issue', hasUnitChanges: true}, {date: 1, profileLegacyId: 1, unitChanges: 1}).sort({date: 1, occurredAt: 1, _id: 1}).lean(),
  ]);
  const issueDates = new Map<string, string>();
  const latestIssuers = new Map<string, string>();
  for (const move of moves) for (const change of move.unitChanges ?? []) {
    const after = change && typeof change === 'object' ? (change as {after?: {uid?: string}}).after : null;
    if (after?.uid) {issueDates.set(String(after.uid), move.date); latestIssuers.set(String(after.uid), move.profileLegacyId || '');}
  }
  const eligible = all.filter(unit => {
    if (filters.customerId && unit.customerLegacyId !== filters.customerId) return false;
    if (filters.profile && !filters.customerId && unit.profileLegacyId !== filters.profile.legacyId
      && !(capability === 'inventory.boxes.issued' && unit.location === 'customer' && latestIssuers.get(unit.legacyId) === filters.profile.legacyId)) return false;
    if (filters.query && !matchesBoxSearch(unit as BoxUnitState, filters.query)) return false;
    const status = boxStatus(unit as BoxUnitState);
    if (filters.status && filters.status !== 'All' && filters.status !== status &&
      !(filters.status === 'Issued' && ['Profile Issued', 'Customer Issued'].includes(status))) return false;
    const owner = unitRecord(unit as LeanDoc, profiles, customers);
    // Administrative stock is never exposed to an ordinary Profile-level view.
    if (!owner) return (policy.category === 'management' || policy.category !== 'cashier' && policy.can('inventory.boxes.profileIssue', 'operate'))
      && policy.can(capability, 'view');
    return policy.can(capability, 'view', profileRecord(owner));
  });
  const byProfile = new Map<string, BoxUnitState[]>();
  for (const unit of eligible) if (unit.location === 'profile') {
    const held = byProfile.get(unit.profileLegacyId) ?? [];
    held.push(unit as BoxUnitState); byProfile.set(unit.profileLegacyId, held);
  }
  return {units: eligible.map(unit => unitView(unit as LeanDoc, profiles, customers, issueDates)),
    summary: stockSummary(eligible.filter(unit => unit.location === 'stock' || unit.location === 'profile') as BoxUnitState[]),
    administrativeStock: stockSummary(eligible.filter(unit => unit.location === 'stock') as BoxUnitState[]),
    profileStock: Object.fromEntries([...byProfile].map(([profileId, held]) => [profileId, {name: profiles.get(profileId)?.name || profileId, stock: stockSummary(held)}])),
    total: eligible.length};
}

function fullAddress(customer: LeanDoc): string {
  if (customer.address) return String(customer.address);
  let raw: LeanDoc = {};
  try {raw = JSON.parse(customer.rawJson || '{}') as LeanDoc;} catch { /* Preserve an empty address. */ }
  const personal = raw.personal && typeof raw.personal === 'object' ? raw.personal as LeanDoc : raw;
  return ['houseName', 'place', 'localBodyType', 'localBodyName', 'ward', 'division', 'landmark', 'pincode', 'district', 'state', 'country']
    .map(key => personal[key]).filter(Boolean).join(', ');
}

export async function customerRows(policy: BoxPolicy, filters: {profile?: LeanDoc; query?: string; status?: string; purpose?: Capability}) {
  const capability = filters.purpose ?? 'inventory.boxes.customers';
  boxPermission(policy, capability, filters.purpose ? 'operate' : 'view', filters.profile);
  const [{profiles, customers}, units] = await Promise.all([profileMaps(), BoxUnit.find({location: 'customer'}).lean()]);
  const byCustomer = new Map<string, LeanDoc[]>();
  for (const unit of units) {
    const list = byCustomer.get(unit.customerLegacyId) ?? [];
    list.push(unit as LeanDoc); byCustomer.set(unit.customerLegacyId, list);
  }
  const needle = filters.query?.trim().toLocaleLowerCase() ?? '';
  const rows = [...customers.values()].filter(customer => {
    if (filters.profile && customer.profileLegacyId !== filters.profile.legacyId) return false;
    const owner = profiles.get(customer.profileLegacyId);
    if (!owner || !policy.can(capability, filters.purpose ? 'operate' : 'view', profileRecord(owner))) return false;
    const held = byCustomer.get(customer.legacyId) ?? [];
    const status = held.length ? 'Active' : 'Non-Active';
    if (filters.status && filters.status !== 'All' && status !== filters.status) return false;
    return !needle || [customer.name, customer.mobile, fullAddress(customer), ...held.flatMap(unit => [unit.serial, unit.boxNo])]
      .some(value => String(value || '').toLocaleLowerCase().includes(needle));
  }).sort((a, b) => String(a.name).localeCompare(String(b.name)) || String(a.legacyId).localeCompare(String(b.legacyId)));
  return {customers: rows.map(customer => {
    const held = byCustomer.get(customer.legacyId) ?? [];
    const owner = profiles.get(customer.profileLegacyId);
    return {id: String(customer._id), legacyId: customer.legacyId, ownerProfileLegacyId: customer.profileLegacyId,
      ownerProfileName: owner?.name || '', originalOwnerLegacyId: customer.originalOwnerLegacyId || customer.profileLegacyId,
      createdByProfileLegacyId: customer.createdByProfileLegacyId || customer.profileLegacyId,
      name: customer.name, mobile: customer.mobile, address: fullAddress(customer), landmark: customer.landmark || '',
      status: held.length ? 'Active' : 'Non-Active', boxCount: held.length,
      boxAccount: held.map(unit => ({id: unit.legacyId, serial: unit.serial || '', boxNo: unit.boxNo || '', type: unit.type, condition: unit.condition})),
      date: customer.date || ''};
  }), total: rows.length};
}

export async function orderRows(policy: BoxPolicy) {
  boxPermission(policy, 'inventory.boxes.orders', 'view');
  const [orders, types] = await Promise.all([BoxOrder.find({}).sort({date: -1, _id: -1}).lean(), BoxType.find({}).sort({name: 1}).lean()]);
  return {orders: orders.map(order => ({id: String(order._id), legacyId: order.legacyId, date: order.date, vendor: order.vendor,
    status: order.cancelledAt ? 'Cancelled' : order.receivedDate ? 'Received' : 'Pending', receivedDate: order.receivedDate, items: order.items,
    totalPaise: order.items.reduce((total, item) => total + item.count * item.ratePaise, 0), editHistory: order.editHistory ?? [], version: order.version})),
    types: types.map(type => ({name: type.name, serialPrefix: type.serialPrefix || '', serialStart: type.serialStart, nextSerial: type.nextSerial})),
    permissions: {manage: policy.can('inventory.boxes.orders', 'operate')}};
}

export async function collectionDetails(customerId: string) {
  const rows = await BoxCollection.find({customerLegacyId: customerId, amountPaise: {$ne: null}}).sort({date: -1, occurredAt: -1}).lean();
  const profiles = await Profile.find({legacyId: {$in: [...new Set(rows.map(row => row.collectedByLegacyId).filter((value): value is string => !!value))]}}, {legacyId: 1, name: 1}).lean();
  const names = new Map(profiles.map(p => [p.legacyId, p.name]));
  return rows.map(row => ({id: String(row._id), date: row.date, time: localTime(row.occurredAt ?? row.createdAt),
    occurredAt: row.occurredAt ?? row.createdAt ?? null,
    amountPaise: row.amountPaise ?? 0, collectedByLegacyId: row.collectedByLegacyId,
    collectedByName: names.get(row.collectedByLegacyId ?? '') || row.collectedByName || '', ownerProfileLegacyId: row.profileLegacyId}));
}

export async function collectionRows(policy: BoxPolicy, kind: 'tracking' | 'byOthers', filters: {
  profile?: LeanDoc; from?: string; to?: string; query?: string;
}) {
  const capability: Capability = kind === 'tracking' ? 'inventory.boxes.collectionTracking' : 'inventory.boxes.collectedByOthers';
  boxPermission(policy, capability, 'view', filters.profile);
  const {profiles, customers} = await profileMaps();
  const collections = await BoxCollection.find({amountPaise: {$ne: null}}).sort({date: -1, occurredAt: -1, _id: -1}).lean();
  const needle = filters.query?.trim().toLocaleLowerCase() ?? '';
  const rows = collections.filter(collection => {
    const owner = profiles.get(collection.profileLegacyId ?? '');
    if (!owner || !policy.can(capability, 'view', profileRecord(owner))) return false;
    if (filters.profile && collection.profileLegacyId !== filters.profile.legacyId) return false;
    if (kind === 'byOthers' && (!collection.collectedByLegacyId || collection.collectedByLegacyId === collection.profileLegacyId || !collection.amountPaise)) return false;
    if (filters.from && collection.date < filters.from || filters.to && collection.date > filters.to) return false;
    const customer = customers.get(collection.customerLegacyId ?? '');
    return !needle || [customer?.name, customer?.mobile, customer ? fullAddress(customer) : '', owner.name,
      profiles.get(collection.collectedByLegacyId ?? '')?.name]
      .some(value => String(value || '').toLocaleLowerCase().includes(needle));
  }).map(collection => {
    const customer = customers.get(collection.customerLegacyId ?? '');
    const owner = profiles.get(collection.profileLegacyId ?? '');
    const collector = profiles.get(collection.collectedByLegacyId ?? '');
    let raw: LeanDoc = {};
    try {raw = JSON.parse(collection.rawJson || '{}') as LeanDoc;} catch { /* Preserve imported fallback names. */ }
    const occurredAt = collection.occurredAt instanceof Date ? collection.occurredAt.toISOString() : raw.occurredAt || raw.time || null;
    return {id: String(collection._id), date: collection.date, time: localTime(occurredAt),
      occurredAt, customerId: collection.customerLegacyId, customerName: customer?.name || raw.name || '',
      mobile: customer?.mobile || raw.mobile || '', customerAddress: customer ? fullAddress(customer) : '', ownerProfileLegacyId: collection.profileLegacyId,
      ownerProfileName: owner?.name || '', collectedByLegacyId: collection.collectedByLegacyId,
      collectedByName: collector?.name || collection.collectedByName || '', amountPaise: collection.amountPaise ?? 0};
  });
  return {rows, totalPaise: rows.reduce((total, row) => total + row.amountPaise, 0), from: filters.from ?? null, to: filters.to ?? null};
}

export function boxProfileView(profile: LeanDoc) {return profileSummary(profile);}
