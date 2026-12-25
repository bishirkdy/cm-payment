import {useEffect, useState, type FormEvent} from 'react';
import {errorMessage} from '../utils/errors';
import {useAdminDepartmentsQuery, useAdminHistoryQuery, useAdminUsersQuery, useAssignDepartmentsMutation, useCapabilityCatalogQuery, useCreateDepartmentMutation,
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
  const {data: userAccess} = useUserAccessQuery({userId, departmentId: accessDeptId}, {skip: !userId || !accessDeptId || readOnly});
  const {data: applicability = emptyApplicability} = useApplicabilityQuery(appDeptId, {skip: !appDeptId || readOnly});
  const {data: template} = useAccessTemplateQuery(templateCategory, {skip: readOnly});
  useEffect(() => setEligibleIds(applicability.find(item => item.nodeId === appNode)?.eligibleDepartmentIds ?? emptyIds), [applicability, appNode]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {await createDepartment({name, category}).unwrap(); setName(''); setCategory(''); setError('');}
    catch (reason) {setError(errorMessage(reason));}
  }
  async function rename() {
    const department = departments.find(item => item.id === renameId);
    if (!department) return;
    try {await renameDepartment({id: renameId, name: renameValue, version: department.version}).unwrap(); setRenameId(''); setRenameValue(''); setError('');}
    catch (reason) {setError(errorMessage(reason));}
  }
  const selected = users.find(user => user.id === userId);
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
      <form className="prof-subcontent-box" onSubmit={e => void submit(e)}><h3>Create Department</h3><div className="prof-form-grid"><label className="prof-field">Name<input value={name} onChange={e => setName(e.target.value)} required/></label>
        <label className="prof-field">Category<select value={category} onChange={e => setCategory(e.target.value)} required><option value="">Select explicitly</option>{['field-executive', 'pro', 'office', 'management', 'cashier', 'other'].map(value => <option key={value} value={value}>{value}</option>)}</select></label></div>
        <button className="prof-save-btn">Create Department</button></form>
      <div className="prof-subcontent-box"><h3>Rename Department</h3><div className="prof-form-grid"><label className="prof-field">Department<select value={renameId} onChange={e => {setRenameId(e.target.value); setRenameValue(departments.find(d => d.id === e.target.value)?.name ?? '');}}><option value="">Select</option>{departments.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="prof-field">New name<input value={renameValue} onChange={e => setRenameValue(e.target.value)}/></label></div><button type="button" className="prof-save-btn" disabled={!renameId || !renameValue} onClick={() => void rename()}>Save name & history</button></div>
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
