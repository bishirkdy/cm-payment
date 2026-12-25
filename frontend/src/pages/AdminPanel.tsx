import {useEffect, useState, type FormEvent} from 'react';
import {errorMessage} from '../utils/errors';
import {useAdminDepartmentsQuery, useAdminHistoryQuery, useAdminUsersQuery, useAssignDepartmentsMutation, useCapabilityCatalogQuery, useCreateDepartmentMutation,
  useAdminProfilesQuery, useProvisionUserMutation,
  useRenameDepartmentMutation, useUserAccessQuery, useSaveUserAccessMutation, useApplicabilityQuery, useSaveApplicabilityMutation,
  useAccessTemplateQuery, useSaveAccessTemplateMutation, useMapDepartmentLabelMutation, useUnmapDepartmentLabelMutation, type Department, type PermissionGrant} from '../store';

const emptyApplicability: {nodeId: string; eligibleDepartmentIds: string[]}[] = [];
const emptyIds: string[] = [];

function IdPicker({departments, selected, onChange, label}: {departments: Department[]; selected: string[]; onChange: (ids: string[]) => void; label: string}) {
  return <label className="prof-field">{label}<select multiple size={Math.min(5, Math.max(2, departments.length))} value={selected} onChange={event => onChange([...event.target.selectedOptions].map(option => option.value))}>
    {departments.map(department => <option key={department.id} value={department.id}>{department.name}</option>)}</select></label>;
}

function DataLabelTable({labels, mappings, readOnly, onUnmap}: {labels: {name: string; count: number}[]; mappings: {label: string; departmentId: string; departmentName: string | null}[];
  readOnly: boolean; onUnmap: (label: string) => void}) {
  return <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Exact label</th><th>Profiles</th><th>Department</th>{!readOnly && <th>Action</th>}</tr></thead>
    <tbody>{labels.map(label => {
      const mapping = mappings.find(item => item.label === label.name);
      return <tr key={label.name}><td><code>{JSON.stringify(label.name)}</code></td><td>{label.count}</td><td>{mapping ? mapping.departmentName ?? mapping.departmentId : 'Unmapped'}</td>
        {!readOnly && <td>{mapping && <button type="button" onClick={() => onUnmap(label.name)}>Unmap</button>}</td>}</tr>;
    })}</tbody></table></div>;
}

function GrantEditor({existing, capabilities, departments, onSave}: {existing: PermissionGrant[]; capabilities: {id: string; parent: string | null}[]; departments: Department[]; onSave: (grants: PermissionGrant[]) => Promise<void>}) {
  const [grants, setGrants] = useState<PermissionGrant[]>(existing);
  const [nodeId, setNodeId] = useState('');
  const [level, setLevel] = useState<PermissionGrant['level']>('view');
  const [scope, setScope] = useState<PermissionGrant['scope']>('ownDepartment');
  const [selectedDepartmentIds, setSelectedDepartmentIds] = useState<string[]>([]);
  const [functions, setFunctions] = useState<string[]>([]);
  const [error, setError] = useState('');
  useEffect(() => setGrants(existing), [existing]);
  function add() {
    if (!nodeId) return setError('Select an existing function or navigation item.');
    const next: PermissionGrant = {nodeId, level, scope, selectedDepartmentIds: scope === 'selectedDepartments' ? selectedDepartmentIds : [], functions: level === 'custom' ? functions : []};
    setGrants(current => [...current.filter(item => item.nodeId !== nodeId), next]); setError('');
  }
  async function save() {try {await onSave(grants); setError('');} catch (reason) {setError(errorMessage(reason));}}
  return <div className="prof-subcontent-box"><div className="prof-form-grid">
    <label className="prof-field">Navigation / function<select value={nodeId} onChange={e => setNodeId(e.target.value)}><option value="">Select</option>{capabilities.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}</select></label>
    <label className="prof-field">Access<select value={level} onChange={e => setLevel(e.target.value as PermissionGrant['level'])}>{['none', 'view', 'full', 'custom'].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
    <label className="prof-field">Record scope<select value={scope} onChange={e => setScope(e.target.value as PermissionGrant['scope'])}>{['ownProfile', 'ownDepartment', 'selectedDepartments', 'allApplicable'].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
    {scope === 'selectedDepartments' && <IdPicker label="Selected record Departments" departments={departments} selected={selectedDepartmentIds} onChange={setSelectedDepartmentIds}/>}
    {level === 'custom' && <label className="prof-field">Individual functions<select multiple size={5} value={functions} onChange={e => setFunctions([...e.target.selectedOptions].map(option => option.value))}>{capabilities.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}</select></label>}
  </div><button type="button" className="prof-new-btn" onClick={add}>Add / replace grant</button>
    <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Function</th><th>Access</th><th>Scope</th><th>Remove</th></tr></thead><tbody>{grants.map(item => <tr key={item.nodeId}><td>{item.nodeId}</td><td>{item.level}</td><td>{item.scope}</td><td><button type="button" onClick={() => setGrants(current => current.filter(row => row.nodeId !== item.nodeId))}>Remove</button></td></tr>)}</tbody></table></div>
    <button type="button" className="prof-save-btn" onClick={() => void save()}>Save access configuration</button>{error && <p role="alert">{error}</p>}</div>;
}

export function AdminPanel({readOnly}: {readOnly: boolean}) {
  const {data: departmentsData, error: loadError} = useAdminDepartmentsQuery();
  const departments = departmentsData?.departments ?? [];
  const {data: users = []} = useAdminUsersQuery(undefined, {skip: readOnly});
  const {data: catalog = []} = useCapabilityCatalogQuery(undefined, {skip: readOnly});
  const {data: history = []} = useAdminHistoryQuery(undefined, {skip: readOnly});
  const [createDepartment] = useCreateDepartmentMutation();
  const [provisionUser, {isLoading: creatingUser}] = useProvisionUserMutation();
  const [profileSearch, setProfileSearch] = useState('');
  const {data: availableProfiles = []} = useAdminProfilesQuery(profileSearch, {skip: readOnly});
  const [profileMode, setProfileMode] = useState<'existing' | 'new'>('existing');
  const [newUserDepartmentIds, setNewUserDepartmentIds] = useState<string[]>([]);
  const [createdUserMessage, setCreatedUserMessage] = useState('');
  const [renameDepartment] = useRenameDepartmentMutation();
  const [assignDepartments] = useAssignDepartmentsMutation();
  const [saveAccess] = useSaveUserAccessMutation();
  const [saveApplicability] = useSaveApplicabilityMutation();
  const [saveTemplate] = useSaveAccessTemplateMutation();
  const [mapLabel, {isLoading: mappingLabel}] = useMapDepartmentLabelMutation();
  const [unmapLabel] = useUnmapDepartmentLabelMutation();
  const [labelToMap, setLabelToMap] = useState('');
  const [labelDepartmentId, setLabelDepartmentId] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [renameId, setRenameId] = useState('');
  const [renameValue, setRenameValue] = useState('');
  const [renameCategory, setRenameCategory] = useState('');
  const [userId, setUserId] = useState('');
  const [assignedIds, setAssignedIds] = useState<string[]>([]);
  const [activeId, setActiveId] = useState('');
  const [profileId, setProfileId] = useState('');
  const [accessDeptId, setAccessDeptId] = useState('');
  const [appDeptId, setAppDeptId] = useState('');
  const [appNode, setAppNode] = useState('');
  const [eligibleIds, setEligibleIds] = useState<string[]>([]);
  const [templateCategory, setTemplateCategory] = useState('field-executive');
  const [error, setError] = useState('');
  const [createError, setCreateError] = useState('');
  const {data: userAccess} = useUserAccessQuery({userId, departmentId: accessDeptId}, {skip: !userId || !accessDeptId || readOnly});
  const {data: applicability = emptyApplicability} = useApplicabilityQuery(appDeptId, {skip: !appDeptId || readOnly});
  const {data: template} = useAccessTemplateQuery(templateCategory, {skip: readOnly});
  useEffect(() => setEligibleIds(applicability.find(item => item.nodeId === appNode)?.eligibleDepartmentIds ?? emptyIds), [applicability, appNode]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (createConflict) {setCreateError(createConflict); return;}
    try {await createDepartment({name, category}).unwrap(); setName(''); setCategory(''); setCreateError('');}
    catch (reason) {setCreateError(errorMessage(reason));}
  }
  async function rename() {
    const department = departments.find(item => item.id === renameId);
    if (!department) return;
    try {await renameDepartment({id: renameId, name: renameValue, category: renameCategory || undefined, version: department.version}).unwrap(); setRenameId(''); setRenameValue(''); setRenameCategory(''); setError('');}
    catch (reason) {setError(errorMessage(reason));}
  }
  const selected = users.find(user => user.id === userId);
  const sameName = departments.find(department => department.name.trim().toLocaleLowerCase('en-IN') === name.trim().toLocaleLowerCase('en-IN'));
  const sameCategory = category !== 'other' && departments.find(department => department.category === category);
  const createConflict = name.trim() && sameName ? `Department ${sameName.name} already exists. Use it or enter a different name.`
    : category && sameCategory ? `The ${category} category is already assigned to ${sameCategory.name}. Use or configure that Department.` : '';
  const mappings = departmentsData?.mappings ?? [];
  const labels = departmentsData?.labels ?? departmentsData?.unmappedLabels ?? [];
  const mappedNames = new Set(mappings.map(mapping => mapping.label));
  async function mapDepartmentLabel() {
    try {await mapLabel({label: labelToMap, departmentId: labelDepartmentId}).unwrap(); setLabelToMap(''); setLabelDepartmentId(''); setError('');}
    catch (reason) {setError(errorMessage(reason));}
  }
  async function unmapDepartmentLabel(label: string) {
    try {await unmapLabel({label}).unwrap(); setError('');}
    catch (reason) {setError(errorMessage(reason));}
  }
  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    try {
      const profile = profileMode === 'existing'
        ? {kind: 'existing' as const, legacyId: String(fields.get('existingProfile'))}
        : {kind: 'new' as const, name: String(fields.get('profileName')), mobile: String(fields.get('profileMobile')),
          departmentId: String(fields.get('profileDepartment'))};
      const result = await provisionUser({username: String(fields.get('accountUsername')), email: String(fields.get('accountEmail')) || undefined,
        password: String(fields.get('accountPassword')), departmentIds: newUserDepartmentIds, profile}).unwrap();
      setUserId(result.id);
      setAssignedIds(newUserDepartmentIds);
      setActiveId(newUserDepartmentIds.length === 1 ? newUserDepartmentIds[0] : '');
      setProfileId(result.profileId);
      setAccessDeptId('');
      setNewUserDepartmentIds([]);
      setCreatedUserMessage(`Account ${result.username} created. Configure its Department access below.`);
      setError('');
      form.reset();
    } catch (reason) {setCreatedUserMessage(''); setError(errorMessage(reason));}
  }
  return <section className="prof-panel"><div className="prof-top-bar"><h2>Administration · Departments & Access</h2></div>
    {loadError && <p role="alert">Unable to load Departments.</p>}
    <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Department</th><th>Category</th><th>Historical names</th></tr></thead><tbody>{departments.map(item => <tr key={item.id}><td>{item.name}</td><td>{item.category ?? 'Mapping required'}</td><td>{item.previousNames?.map(value => value.name).join(', ') || '—'}</td></tr>)}</tbody></table></div>
    {!!labels.length && <div className="prof-subcontent-box"><strong>Historical Department labels</strong>
      <DataLabelTable labels={labels} mappings={mappings} readOnly={readOnly} onUnmap={label => void unmapDepartmentLabel(label)}/>
      {!readOnly && <div className="prof-form-grid"><label className="prof-field">Exact historical label<select value={labelToMap} onChange={e => setLabelToMap(e.target.value)}>
        <option value="">Select label</option>{labels.filter(label => !mappedNames.has(label.name)).map(label => <option key={label.name} value={label.name}>{JSON.stringify(label.name)} ({label.count})</option>)}</select></label>
        <label className="prof-field">Configured Department<select value={labelDepartmentId} onChange={e => setLabelDepartmentId(e.target.value)}>
          <option value="">Select Department</option>{departments.map(department => <option key={department.id} value={department.id}>{department.name} ({department.category ?? 'unmapped'})</option>)}</select></label></div>}
      {!readOnly && <button type="button" className="prof-save-btn" disabled={!labelToMap || !labelDepartmentId || mappingLabel} onClick={() => void mapDepartmentLabel()}>Map exact label</button>}</div>}
    {!!departmentsData?.unmappedLabels.length && <p role="status">{departmentsData.unmappedLabels.length} historical label(s) still require mapping; exact spellings and spaces are preserved.</p>}
    {!readOnly && <>
      <form className="prof-subcontent-box" onSubmit={e => void submit(e)}><h3>Create Department</h3><div className="prof-form-grid"><label className="prof-field">Name<input value={name} onChange={e => {setName(e.target.value); setCreateError('');}} required/></label>
        <label className="prof-field">Category<select value={category} onChange={e => {setCategory(e.target.value); setCreateError('');}} required><option value="">Select explicitly</option>{['field-executive', 'pro', 'office', 'management', 'cashier', 'other'].map(value => <option key={value} value={value}>{value}</option>)}</select></label></div>
        {(createConflict || createError) && <p role="alert">{createConflict || createError}</p>}
        <button className="prof-save-btn" disabled={!!createConflict}>Create Department</button></form>
      <div className="prof-subcontent-box"><h3>Configure Department</h3><div className="prof-form-grid"><label className="prof-field">Department<select value={renameId} onChange={e => {const department = departments.find(d => d.id === e.target.value); setRenameId(e.target.value); setRenameValue(department?.name ?? ''); setRenameCategory(department?.category ?? '');}}><option value="">Select</option>{departments.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="prof-field">New name<input value={renameValue} onChange={e => setRenameValue(e.target.value)}/></label>
        <label className="prof-field">Department category<select value={renameCategory} onChange={e => setRenameCategory(e.target.value)}><option value="">Select category</option>
          {['field-executive', 'pro', 'office', 'management', 'cashier', 'other'].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
      </div><button type="button" className="prof-save-btn" disabled={!renameId || !renameValue || !renameCategory} onClick={() => void rename()}>Save Department configuration</button></div>
      <form className="prof-subcontent-box" onSubmit={e => void createUser(e)}><h3>Create Staff Account & Link Profile</h3>
        <p>One login and one personal Profile. Select an existing Profile to avoid duplicates, or create a new one.</p>
        <div className="prof-form-grid">
          <label className="prof-field">Username<input name="accountUsername" required minLength={3} maxLength={50} autoComplete="off"/></label>
          <label className="prof-field">Email (optional)<input name="accountEmail" type="email" autoComplete="off"/></label>
          <label className="prof-field">New password<input name="accountPassword" type="password" minLength={12} required autoComplete="new-password"/></label>
        </div>
        <IdPicker label="Assigned Departments" departments={departments} selected={newUserDepartmentIds} onChange={setNewUserDepartmentIds}/>
        <label className="prof-field">Personal Profile<select value={profileMode} onChange={e => setProfileMode(e.target.value as 'existing' | 'new')}>
          <option value="existing">Link existing Profile</option><option value="new">Create new Profile</option></select></label>
        {profileMode === 'existing' ? <>
          <label className="prof-field">Search existing Profiles<input value={profileSearch} onChange={e => setProfileSearch(e.target.value)} placeholder="Search by name"/></label>
          <label className="prof-field">Existing Profile<select name="existingProfile" required defaultValue="" key={profileSearch}>
            <option value="">Select a Profile</option>{availableProfiles.map(profile => <option value={profile.legacyId} key={profile.legacyId}>
              {profile.name} · {profile.mobile} · {departments.find(dept => dept.id === profile.departmentId)?.name ?? 'Department mapping required'}
            </option>)}</select></label>
        </> : <div className="prof-form-grid">
          <label className="prof-field">Profile name<input name="profileName" required/></label>
          <label className="prof-field">Mobile<input name="profileMobile" required/></label>
          <label className="prof-field">Profile Department<select name="profileDepartment" required defaultValue=""><option value="">Select</option>
            {departments.filter(dept => newUserDepartmentIds.includes(dept.id)).map(dept => <option key={dept.id} value={dept.id}>{dept.name}</option>)}</select></label>
        </div>}
        <button className="prof-save-btn" disabled={creatingUser || !newUserDepartmentIds.length}>Create staff account</button>
        {createdUserMessage && <p role="status">{createdUserMessage}</p>}
      </form>
      <div className="prof-subcontent-box"><h3>User Department assignments</h3><label className="prof-field">User<select value={userId} onChange={e => {const user = users.find(item => item.id === e.target.value); setUserId(e.target.value); setAssignedIds(user?.departmentIds ?? []); setActiveId(user?.activeDepartmentId ?? ''); setProfileId(user?.profileId ?? ''); setAccessDeptId('');}}><option value="">Select</option>{users.map(user => <option key={user.id} value={user.id}>{user.name}</option>)}</select></label>
        {selected && <><IdPicker departments={departments} selected={assignedIds} onChange={ids => {setAssignedIds(ids); if (!ids.includes(activeId)) setActiveId('');}} label="Assigned Departments"/>
          <label className="prof-field">Active operational Department<select value={activeId} onChange={e => setActiveId(e.target.value)}><option value="">None</option>{departments.filter(item => assignedIds.includes(item.id)).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="prof-field">Own Profile ID (optional)<input value={profileId} onChange={e => setProfileId(e.target.value)}/></label>
          <button type="button" className="prof-save-btn" onClick={() => void assignDepartments({userId, departmentIds: assignedIds, activeDepartmentId: activeId || null, profileId: profileId || null}).unwrap().then(() => setError('')).catch(reason => setError(errorMessage(reason)))}>Save assignments</button></>}
      </div>
      {selected && <div className="prof-subcontent-box"><h3>User Access Permissions</h3><label className="prof-field">Assigned Department<select value={accessDeptId} onChange={e => setAccessDeptId(e.target.value)}><option value="">Select</option>{departments.filter(item => selected.departmentIds.includes(item.id)).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        {!!accessDeptId && <GrantEditor key={`${userId}:${accessDeptId}`} existing={userAccess?.grants ?? []} capabilities={catalog} departments={departments} onSave={async grants => {await saveAccess({userId, departmentId: accessDeptId, grants}).unwrap();}}/>}</div>}
      <div className="prof-subcontent-box"><h3>Department Applicability</h3><div className="prof-form-grid"><label className="prof-field">Operating Department<select value={appDeptId} onChange={e => {setAppDeptId(e.target.value); setAppNode('');}}><option value="">Select</option>{departments.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="prof-field">Applicable function<select value={appNode} onChange={e => setAppNode(e.target.value)}><option value="">Select</option>{catalog.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}</select></label></div>
        {!!appDeptId && !!appNode && <><IdPicker departments={departments} selected={eligibleIds} onChange={setEligibleIds} label="Eligible record Departments"/><button type="button" className="prof-save-btn" onClick={() => void saveApplicability({departmentId: appDeptId, nodeId: appNode, eligibleDepartmentIds: eligibleIds}).unwrap().then(() => setError('')).catch(reason => setError(errorMessage(reason)))}>Save applicability</button></>}
      </div>
      <div className="prof-subcontent-box"><h3>Department Access Templates</h3><p>PRO uses Field Executive access. Management uses Office operations plus complete viewing. Other Departments use Office access subject to their exclusions. No Department is created automatically.</p>
        <label className="prof-field">Template<select value={templateCategory} onChange={e => setTemplateCategory(e.target.value)}>{['field-executive', 'office', 'cashier'].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
        <GrantEditor key={templateCategory} existing={template?.grants ?? []} capabilities={catalog} departments={departments} onSave={async grants => {await saveTemplate({category: templateCategory, grants}).unwrap();}}/></div>
      <div className="prof-subcontent-box"><h3>Administrative History</h3><ul>{history.map(item => <li key={item._id}>{item.createdAt} · {item.action} · {item.targetId}</li>)}</ul></div>
    </>}{error && <p role="alert">{error}</p>}
  </section>;
}
