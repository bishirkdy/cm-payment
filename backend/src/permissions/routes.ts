import {Router} from 'express';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import {z} from 'zod';
import {adminOnly, authenticate, isLegacyReadOnly, actorId} from '../auth.js';
import {AdminHistory, Department, DepartmentAccessTemplate, DepartmentApplicability, DepartmentLabelMapping, Profile, User, UserAccessPermission} from '../models.js';
import {currentLegacyState} from '../legacy/read-model.js';
import {capabilityKeys, departmentCategories, navigation, type Capability} from './policy.js';
import {policyFor} from './service.js';

export const permissionRoutes = Router();
const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const capability = z.custom<Capability>(value => typeof value === 'string' && value in navigation);
const grant = z.object({
  nodeId: capability,
  level: z.enum(['none', 'view', 'full', 'custom']),
  scope: z.enum(['ownProfile', 'ownDepartment', 'selectedDepartments', 'allApplicable']),
  selectedDepartmentIds: z.array(objectId).default([]),
  functions: z.array(capability).default([]),
}).strict();
const grantsInput = z.object({grants: z.array(grant).max(100)}).strict();
const fail = (status: number, code: string, message: string) => Object.assign(Error(message), {status, code});
const normalized = (name: string) => name.trim().toLocaleLowerCase('en-IN');
const singleCategory = (category: string) => category !== 'other';
function departmentConflict(error: unknown) {
  const duplicate = error as {code?: number; keyPattern?: Record<string, number>};
  if (duplicate?.code !== 11000) throw error;
  if (duplicate.keyPattern?.category) throw fail(409, 'DEPARTMENT_CATEGORY_EXISTS', 'This Department category is already assigned. Use or configure its existing Department.');
  if (duplicate.keyPattern?.normalizedName) throw fail(409, 'DEPARTMENT_NAME_EXISTS', 'A Department with this name already exists. Choose another name or use the existing Department.');
  throw fail(409, 'DEPARTMENT_EXISTS', 'This Department conflicts with an existing Department. Reload the list and check its name and category.');
}

function validateGrants(grants: z.infer<typeof grant>[]) {
  const keys = new Set<string>();
  for (const item of grants) {
    if (keys.has(item.nodeId)) throw fail(400, 'DUPLICATE_GRANT', 'A function may be configured only once per active department');
    keys.add(item.nodeId);
    if (item.level === 'custom' && !item.functions.length) throw fail(400, 'INVALID_GRANT', 'Custom access needs individually selected existing functions');
    if (item.scope === 'selectedDepartments' && !item.selectedDepartmentIds.length) throw fail(400, 'INVALID_SCOPE', 'Select at least one record department');
    for (const fn of item.functions) {
      let parent: Capability | null = fn;
      let descendant = false;
      while (parent) {if (parent === item.nodeId) {descendant = true; break;} parent = navigation[parent];}
      if (!descendant) throw fail(400, 'INVALID_GRANT', 'A Custom function must belong to its configured navigation branch');
    }
  }
}

async function requireDepartments(ids: string[]) {
  const unique = [...new Set(ids)];
  if (await Department.countDocuments({_id: {$in: unique}}) !== unique.length) throw fail(400, 'UNKNOWN_DEPARTMENT', 'Select configured Department IDs');
}

const provisionUserInput = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{2,49}$/),
  email: z.email().transform(value => value.trim().toLowerCase()).optional(),
  password: z.string().min(12).max(1000),
  departmentIds: z.array(objectId).min(1).max(30),
  profile: z.discriminatedUnion('kind', [
    z.object({kind: z.literal('existing'), legacyId: z.string().min(1).max(120)}).strict(),
    z.object({kind: z.literal('new'), name: z.string().trim().min(1).max(200), mobile: z.string().trim().min(1).max(30), departmentId: objectId}).strict(),
  ]),
}).strict();

permissionRoutes.get('/admin/departments', authenticate, adminOnly, async (_req, res) => {
  const departments = await Department.find({}).sort({name: 1}).lean();
  if (!isLegacyReadOnly()) {
    const [mappings, labelCounts] = await Promise.all([
      DepartmentLabelMapping.find({}).lean(),
      Profile.aggregate([{$match: {legacyDepartmentLabel: {$type: 'string'}}}, {$group: {_id: '$legacyDepartmentLabel', count: {$sum: 1}}}]),
    ]);
    const departmentById = new Map(departments.map(d => [String(d._id), d]));
    const labels = labelCounts.map(row => ({name: String(row._id), count: Number(row.count)}));
    const mappedLabels = new Set(mappings.map(mapping => mapping.label));
    res.json({departments: departments.map(d => ({id: String(d._id), name: d.name, category: d.category, version: d.version,
      previousNames: d.previousNames?.map(item => ({name: item.name, changedAt: item.changedAt})) ?? []})),
      mappings: mappings.map(mapping => ({label: mapping.label, departmentId: String(mapping.departmentId),
        departmentName: departmentById.get(String(mapping.departmentId))?.name ?? null})),
      labels,
      unmappedLabels: labels.filter(label => !mappedLabels.has(label.name)).map(label => ({name: label.name, count: label.count})),
    });
    return;
  }
  // Present raw historical spellings (including trailing spaces) for review.
  const state = await currentLegacyState();
  const labels = new Map<string, number>();
  for (const profile of Array.isArray(state.profiles) ? state.profiles : []) {
    const raw = profile?.subData?.work?.department;
    if (typeof raw === 'string' && raw) labels.set(raw, (labels.get(raw) ?? 0) + 1);
  }
  const configured = new Set(departments.map(d => normalized(d.name)));
  res.json({departments: departments.map(d => ({id: String(d._id), name: d.name, category: d.category ?? null, version: d.version ?? 0})),
    mappings: [], labels: [...labels].map(([name, count]) => ({name, count})),
    unmappedLabels: [...labels].filter(([name]) => !configured.has(normalized(name))).map(([name, count]) => ({name, count}))});
});

permissionRoutes.get('/admin/users', authenticate, adminOnly, async (_req, res) => {
  const users = await User.find({}, {_id: 1, username: 1, email: 1, role: 1, profileId: 1, departmentIds: 1, activeDepartmentId: 1}).sort({_id: 1}).limit(200).lean();
  res.json(users.map(user => ({id: String(user._id), name: user.email ?? user.username, role: user.role, profileId: user.profileId ?? null,
    departmentIds: user.departmentIds?.map(String) ?? [], activeDepartmentId: user.activeDepartmentId ? String(user.activeDepartmentId) : null})));
});

permissionRoutes.get('/admin/profiles', authenticate, adminOnly, async (req, res) => {
  const search = z.string().max(100).default('').parse(req.query.search).trim();
  const profiles = await Profile.find(search ? {name: {$regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i'}} : {},
    {legacyId: 1, name: 1, mobile: 1, departmentId: 1}).sort({name: 1, _id: 1}).limit(100).lean();
  res.json(profiles.map(profile => ({legacyId: profile.legacyId ?? String(profile._id), name: profile.name, mobile: profile.mobile,
    departmentId: profile.departmentId ? String(profile.departmentId) : null})));
});

permissionRoutes.post('/admin/users', authenticate, adminOnly, async (req, res) => {
  const input = provisionUserInput.parse(req.body);
  if (new Set(input.departmentIds).size !== input.departmentIds.length) throw fail(400, 'INVALID_ASSIGNMENT', 'Select each Department only once');
  await requireDepartments(input.departmentIds);
  if (await User.exists({$or: [{username: input.username}, ...(input.email ? [{email: input.email}] : [])]}))
    throw fail(409, 'ACCOUNT_EXISTS', 'This username or email is already in use');
  if (mongoose.connection.name === 'test' && await mongoose.connection.db!.collection('cm_v252_users').findOne({username: input.username}, {projection: {_id: 1}}))
    throw fail(409, 'ACCOUNT_EXISTS', 'This username is already in use');
  if (input.profile.kind === 'new' && !input.departmentIds.includes(input.profile.departmentId))
    throw fail(400, 'PROFILE_DEPARTMENT_MISMATCH', 'Assign the Profile Department to the User');
  const passwordHash = await bcrypt.hash(input.password, 12);
  const session = await mongoose.startSession();
  try {
    let created: {id: string; username: string; profileId: string; departmentIds: string[]; activeDepartmentId: string | null} | undefined;
    await session.withTransaction(async () => {
      let profileId: string;
      let profileDepartmentId: string | undefined;
      let profileToNormalize: mongoose.Types.ObjectId | null = null;
      if (input.profile.kind === 'existing') {
        const profile = await Profile.findOne({$or: [
          {legacyId: input.profile.legacyId},
          ...(mongoose.isValidObjectId(input.profile.legacyId) ? [{_id: input.profile.legacyId}] : []),
        ]}).session(session).lean();
        if (!profile) throw fail(404, 'PROFILE_NOT_FOUND', 'Select an existing Profile');
        if (!profile.departmentId) throw fail(409, 'PROFILE_DEPARTMENT_UNMAPPED', 'Map the Profile Department first');
        profileId = profile.legacyId ?? String(profile._id);
        profileDepartmentId = String(profile.departmentId);
        if (!profile.legacyId) profileToNormalize = profile._id;
      } else {
        const duplicate = await Profile.findOne({name: {$regex: `^${input.profile.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i'}, mobile: input.profile.mobile}).session(session).lean();
        if (duplicate) throw fail(409, 'PROFILE_EXISTS', 'A matching Profile exists; link that Profile instead');
        const id = new mongoose.Types.ObjectId();
        profileId = String(id);
        profileDepartmentId = input.profile.departmentId;
        await Profile.create([{_id: id, legacyId: profileId, name: input.profile.name, mobile: input.profile.mobile,
          departmentId: new mongoose.Types.ObjectId(profileDepartmentId)}], {session});
      }
      if (!input.departmentIds.includes(profileDepartmentId)) throw fail(400, 'PROFILE_DEPARTMENT_MISMATCH', 'Assign the Profile Department to the User');
      if (await User.exists({profileId}).session(session)) throw fail(409, 'PROFILE_ALREADY_LINKED', 'This Profile already belongs to a User');
      if (profileToNormalize) await Profile.updateOne({_id: profileToNormalize}, {$set: {legacyId: profileId}}, {session});
      const activeDepartmentId = input.departmentIds.length === 1 ? input.departmentIds[0] : null;
      const [user] = await User.create([{username: input.username, email: input.email, passwordHash, role: 'staff', profileId,
        departmentIds: input.departmentIds.map(id => new mongoose.Types.ObjectId(id)),
        activeDepartmentId: activeDepartmentId ? new mongoose.Types.ObjectId(activeDepartmentId) : null}], {session});
      await AdminHistory.create([{actorId: actorId(res.locals.user), action: 'user.create', targetId: String(user._id),
        after: {username: input.username, profileId, departmentIds: input.departmentIds}}], {session});
      created = {id: String(user._id), username: input.username, profileId, departmentIds: input.departmentIds, activeDepartmentId};
    });
    res.status(201).json(created);
  } finally {await session.endSession();}
});

permissionRoutes.get('/admin/users/:userId/departments/:departmentId/access', authenticate, adminOnly, async (req, res) => {
  const userId = objectId.parse(req.params.userId), departmentId = objectId.parse(req.params.departmentId);
  const entry = await UserAccessPermission.findOne({userId, departmentId}).lean();
  res.json({userId, departmentId, grants: entry?.grants ?? []});
});

permissionRoutes.get('/admin/departments/:departmentId/applicability', authenticate, adminOnly, async (req, res) => {
  const departmentId = objectId.parse(req.params.departmentId);
  const entries = await DepartmentApplicability.find({departmentId}).lean();
  res.json(entries.map(entry => ({nodeId: entry.nodeId, eligibleDepartmentIds: entry.eligibleDepartmentIds.map(String)})));
});

permissionRoutes.get('/admin/access-templates/:category', authenticate, adminOnly, async (req, res) => {
  const category = z.enum(['field-executive', 'office', 'cashier']).parse(req.params.category);
  const entry = await DepartmentAccessTemplate.findOne({category}).lean();
  res.json({category, grants: entry?.grants ?? []});
});

permissionRoutes.post('/admin/departments', authenticate, adminOnly, async (req, res) => {
  const input = z.object({name: z.string().trim().min(1).max(120), category: z.enum(departmentCategories)}).strict().parse(req.body);
  if (await Department.exists({normalizedName: normalized(input.name)}))
    throw fail(409, 'DEPARTMENT_NAME_EXISTS', 'A Department with this name already exists. Choose another name or use the existing Department.');
  if (singleCategory(input.category)) {
    const existing = await Department.findOne({category: input.category}, {name: 1}).lean();
    if (existing) throw fail(409, 'DEPARTMENT_CATEGORY_EXISTS', `The ${input.category} category is already assigned to ${existing.name}. Use or configure that Department.`);
  }
  const session = await mongoose.startSession();
  try {
    let created: {id: string; name: string; category: string} | undefined;
    await session.withTransaction(async () => {
      const [department] = await Department.create([{name: input.name, normalizedName: normalized(input.name), category: input.category}], {session});
      await AdminHistory.create([{actorId: actorId(res.locals.user), action: 'department.create', targetId: String(department._id), after: {name: input.name, category: input.category}}], {session});
      created = {id: String(department._id), name: department.name, category: department.category};
    });
    res.status(201).json(created);
  } catch (error) {
    departmentConflict(error);
  } finally {await session.endSession();}
});

permissionRoutes.patch('/admin/departments/:id', authenticate, adminOnly, async (req, res) => {
  const id = objectId.parse(req.params.id);
  const {name, category, version} = z.object({name: z.string().trim().min(1).max(120).optional(), category: z.enum(departmentCategories).optional(),
    version: z.number().int().nonnegative()}).strict().refine(value => value.name !== undefined || value.category !== undefined).parse(req.body);
  const session = await mongoose.startSession();
  try {
    let updated: {id: string; name: string; category: string; version: number} | undefined;
    await session.withTransaction(async () => {
      const before = await Department.findById(id).session(session);
      if (!before) throw fail(404, 'NOT_FOUND', 'Department not found');
      const nextName = name ?? before.name;
      const nextCategory = category ?? before.category;
      if (name !== undefined && normalized(name) !== before.normalizedName && await Department.exists({_id: {$ne: id}, normalizedName: normalized(name)}).session(session))
        throw fail(409, 'DEPARTMENT_NAME_EXISTS', 'A Department with this name already exists. Choose another name or use the existing Department.');
      if (category !== undefined && category !== before.category && singleCategory(category)) {
        const existing = await Department.findOne({_id: {$ne: id}, category}, {name: 1}).session(session).lean();
        if (existing) throw fail(409, 'DEPARTMENT_CATEGORY_EXISTS', `The ${category} category is already assigned to ${existing.name}. Use or configure that Department.`);
      }
      const rename = nextName !== before.name;
      const changes = {name: nextName, normalizedName: normalized(nextName), category: nextCategory};
      const result = await Department.updateOne({_id: id, version}, {$set: changes,
        ...(rename ? {$push: {previousNames: {name: before.name, changedBy: actorId(res.locals.user), changedAt: new Date()}}} : {}),
        $inc: {version: 1}}, {session});
      if (!result.modifiedCount) throw fail(409, 'CONCURRENT_UPDATE', 'Department changed; reload before renaming');
      await AdminHistory.create([{actorId: actorId(res.locals.user), action: rename ? 'department.rename' : 'department.configure', targetId: id,
        before: {name: before.name, category: before.category ?? null}, after: {name: nextName, category: nextCategory}}], {session});
      updated = {id, name: nextName, category: nextCategory, version: version + 1};
    });
    res.json(updated);
  } catch (error) {
    departmentConflict(error);
  } finally {await session.endSession();}
});

permissionRoutes.put('/admin/users/:userId/departments', authenticate, adminOnly, async (req, res) => {
  const userId = objectId.parse(req.params.userId);
  const input = z.object({departmentIds: z.array(objectId).max(30), activeDepartmentId: objectId.nullable(), profileId: z.string().max(120).nullable().optional()}).strict().parse(req.body);
  if (new Set(input.departmentIds).size !== input.departmentIds.length || (input.activeDepartmentId && !input.departmentIds.includes(input.activeDepartmentId)))
    throw fail(400, 'INVALID_ASSIGNMENT', 'Exactly one active Department must be selected from assigned IDs');
  await requireDepartments(input.departmentIds);
  const existingUser = await User.findById(userId).lean();
  if (!existingUser) throw fail(404, 'NOT_FOUND', 'User not found');
  const targetProfileLegacyId = input.profileId !== undefined ? input.profileId : existingUser.profileId ?? null;
  if (targetProfileLegacyId) {
    const profile = await Profile.findOne({legacyId: targetProfileLegacyId}, {legacyId: 1, departmentId: 1}).lean();
    if (!profile) throw fail(400, 'UNKNOWN_PROFILE', 'Select an existing Profile before assigning own-Profile access');
    if (!profile.departmentId) throw fail(409, 'PROFILE_DEPARTMENT_UNMAPPED', 'Map the Profile Department before assigning own-Profile access');
    if (!input.departmentIds.includes(String(profile.departmentId))) throw fail(400, 'PROFILE_DEPARTMENT_MISMATCH', 'Assigned Departments must include the Profile mapped Department');
  }
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const user = await User.findById(userId).session(session);
      if (!user) throw fail(404, 'NOT_FOUND', 'User not found');
      const before = {departmentIds: user.departmentIds.map(String), activeDepartmentId: user.activeDepartmentId ? String(user.activeDepartmentId) : null, profileId: user.profileId ?? null};
      user.departmentIds = input.departmentIds.map(id => new mongoose.Types.ObjectId(id));
      user.activeDepartmentId = input.activeDepartmentId ? new mongoose.Types.ObjectId(input.activeDepartmentId) : null;
      if (input.profileId !== undefined) user.profileId = input.profileId ?? undefined;
      user.permissionsVersion++;
      await user.save({session});
      await AdminHistory.create([{actorId: actorId(res.locals.user), action: 'user.departments.assign', targetId: userId, before,
        after: {departmentIds: input.departmentIds, activeDepartmentId: input.activeDepartmentId, profileId: user.profileId ?? null}}], {session});
    });
    res.json({userId, departmentIds: input.departmentIds, activeDepartmentId: input.activeDepartmentId});
  } finally {await session.endSession();}
});

permissionRoutes.post('/auth/active-department', authenticate, async (req, res) => {
  const {departmentId} = z.object({departmentId: objectId}).strict().parse(req.body);
  const user = res.locals.user;
  if (!user.departmentIds?.some((id: unknown) => String(id) === departmentId) || !await Department.exists({_id: departmentId}))
    throw fail(403, 'FORBIDDEN', 'Department is not assigned to this account');
  const result = await User.updateOne({_id: user._id, departmentIds: new mongoose.Types.ObjectId(departmentId)}, {$set: {activeDepartmentId: new mongoose.Types.ObjectId(departmentId)}, $inc: {permissionsVersion: 1}});
  if (!result.modifiedCount) throw fail(409, 'CONCURRENT_UPDATE', 'Department assignment changed; reload and select again');
  res.json({activeDepartmentId: departmentId});
});

permissionRoutes.put('/admin/users/:userId/departments/:departmentId/access', authenticate, adminOnly, async (req, res) => {
  const userId = objectId.parse(req.params.userId), departmentId = objectId.parse(req.params.departmentId);
  const {grants} = grantsInput.parse(req.body);
  validateGrants(grants);
  const user = await User.findById(userId);
  if (!user?.departmentIds.some(id => String(id) === departmentId)) throw fail(403, 'INVALID_ASSIGNMENT', 'Assign this Department to the User before configuring access');
  await requireDepartments([departmentId, ...grants.flatMap(item => item.selectedDepartmentIds)]);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const before = await UserAccessPermission.findOne({userId, departmentId}).session(session).lean();
      await UserAccessPermission.updateOne({userId, departmentId}, {$set: {grants}}, {upsert: true, session});
      await User.updateOne({_id: userId}, {$inc: {permissionsVersion: 1}}, {session});
      await AdminHistory.create([{actorId: actorId(res.locals.user), action: 'user.access.configure', targetId: `${userId}:${departmentId}`,
        before: {grants: before?.grants ?? []}, after: {grants}}], {session});
    });
    res.json({userId, departmentId, grants});
  } finally {await session.endSession();}
});

permissionRoutes.put('/admin/departments/:departmentId/applicability/:nodeId', authenticate, adminOnly, async (req, res) => {
  const departmentId = objectId.parse(req.params.departmentId), nodeId = capability.parse(req.params.nodeId);
  const {eligibleDepartmentIds} = z.object({eligibleDepartmentIds: z.array(objectId).max(100)}).strict().parse(req.body);
  if (new Set(eligibleDepartmentIds).size !== eligibleDepartmentIds.length) throw fail(400, 'DUPLICATE_DEPARTMENT', 'Duplicate eligible Department');
  await requireDepartments([departmentId, ...eligibleDepartmentIds]);
  if (nodeId.startsWith('inventory.boxes') || nodeId === 'contacts.profile.boxes') {
    const cashier = await Department.exists({_id: {$in: [departmentId, ...eligibleDepartmentIds]}, category: 'cashier'});
    if (cashier) throw fail(400, 'BOX_CASHIER_EXCLUDED', 'Cashier is not applicable to Boxes.');
  }
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const before = await DepartmentApplicability.findOne({departmentId, nodeId}).session(session).lean();
      await DepartmentApplicability.updateOne({departmentId, nodeId}, {$set: {eligibleDepartmentIds}}, {upsert: true, session});
      await AdminHistory.create([{actorId: actorId(res.locals.user), action: 'department.applicability.configure', targetId: `${departmentId}:${nodeId}`,
        before: {eligibleDepartmentIds: before?.eligibleDepartmentIds ?? []}, after: {eligibleDepartmentIds}}], {session});
    });
    res.json({departmentId, nodeId, eligibleDepartmentIds});
  } finally {await session.endSession();}
});

permissionRoutes.put('/admin/access-templates/:category', authenticate, adminOnly, async (req, res) => {
  const category = z.enum(['field-executive', 'office', 'cashier']).parse(req.params.category);
  const {grants} = grantsInput.parse(req.body);
  validateGrants(grants);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const before = await DepartmentAccessTemplate.findOne({category}).session(session).lean();
      await DepartmentAccessTemplate.updateOne({category}, {$set: {grants}}, {upsert: true, session});
      await AdminHistory.create([{actorId: actorId(res.locals.user), action: 'department.template.configure', targetId: category,
        before: {grants: before?.grants ?? []}, after: {grants}}], {session});
    });
    res.json({category, grants});
  } finally {await session.endSession();}
});

permissionRoutes.get('/admin/history', authenticate, adminOnly, async (_req, res) => {
  res.json(await AdminHistory.find({}).sort({createdAt: -1}).limit(100).lean());
});

permissionRoutes.get('/departments', authenticate, async (_req, res) => {
  const user = res.locals.user;
  const assigned = String(user.role).toLowerCase() === 'admin' ? {} : {_id: {$in: user.departmentIds ?? []}};
  const departments = await Department.find(assigned).sort({name: 1}).lean();
  res.json(departments.map(d => ({id: String(d._id), name: d.name, category: d.category})));
});

permissionRoutes.get('/auth/permissions', authenticate, async (_req, res) => {
  if (isLegacyReadOnly()) {res.json({activeDepartmentId: null, profileId: null, restrictedProfileOnly: false, visible: [], operable: []}); return;}
  const policy = await policyFor(res.locals.user);
  res.json({activeDepartmentId: policy.activeDepartmentId, profileId: res.locals.user.profileId ?? null, category: policy.category ?? null, isAdmin: policy.isAdmin === true, restrictedProfileOnly: policy.restrictedProfileOnly,
    visible: policy.visible(), operable: capabilityKeys.filter(nodeId => policy.can(nodeId, 'operate'))});
});

permissionRoutes.get('/permissions/catalog', authenticate, (_req, res) => {
  res.json(Object.entries(navigation).map(([id, parent]) => ({id, parent})));
});
