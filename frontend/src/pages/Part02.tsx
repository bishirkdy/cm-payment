import {useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {useDispatch} from 'react-redux';
import {errorMessage} from '../utils/errors';
import {resultNotification, showNotification} from '../notifications';
import {todayIso} from '../utils/dates';
import {ProfileSalaryFinance} from './Part04';
import {PeriodEditor} from './Part03';
import {ProfileBoxesPanel} from './Part05';
import {
  useAttendanceExportMutation, useBoxHistoryExportMutation, useBoxHistoryQuery, useCollectionExportMutation, useCollectionsQuery,
  useCreateSlrAgreementMutation, usePaySlrAgreementMutation, useProfileSectionsQuery, useSlrAgreementsQuery, useSlrProfilesQuery,
  useLazySearchQuery,
  type AttendanceData, type CalendarData, type CollectionTrackingRow, type CollectedByOthersRow, type ExportPayload, type Permissions, type ProfileSection,
  type SlrAgreement,
} from '../store';

export const money = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', {minimumFractionDigits: 0, maximumFractionDigits: 2})}`;
const labelOf = (key: string) => key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());
const cell = (value: unknown) => value === null || value === undefined || value === '' ? '-' : typeof value === 'object' ? JSON.stringify(value) : String(value);

function escapeHtml(value: unknown): string {
  return String(value).replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char] as string));
}

async function performExport(payload: ExportPayload, format: 'print' | 'download' | 'share'): Promise<string> {
  if (format === 'download') {
    const csv = [payload.headers, ...payload.rows].map(row => row.map(value => `"${String(value ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv], {type: 'text/csv;charset=utf-8;'}));
    const link = document.createElement('a');
    link.href = url; link.download = `${payload.filename}.csv`; document.body.appendChild(link); link.click(); link.remove();
    URL.revokeObjectURL(url);
    return `Downloaded ${payload.filename}.csv`;
  }
  if (format === 'print') {
    const popup = window.open('', '_blank');
    if (!popup) return 'Print window was blocked by the browser. Allow pop-ups and try again.';
    popup.document.write(`<!doctype html><html><head><title>${escapeHtml(payload.title)}</title><style>body{font-family:serif;margin:24px}table{border-collapse:collapse;width:100%;font-size:12px}th,td{border:1px solid #777;padding:6px;text-align:left}th{background:#eee}h1{font-size:18px}</style></head><body><h1>${escapeHtml(payload.title)}</h1><p>Generated ${escapeHtml(payload.generatedAt)}</p><table><thead><tr>${payload.headers.map(header => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${payload.rows.map(row => `<tr>${row.map(value => `<td>${escapeHtml(value)}</td>`).join('')}</tr>`).join('')}</tbody></table></body></html>`);
    popup.document.close(); popup.focus(); popup.print();
    return 'Print preview opened.';
  }
  const text = `${payload.title}\n${payload.headers.join(' | ')}\n${payload.rows.map(row => row.join(' | ')).join('\n')}`;
  if (navigator.share) {
    try {await navigator.share({title: payload.title, text}); return 'Shared.';} catch {return 'Share cancelled.';}
  }
  try {await navigator.clipboard.writeText(text); return 'Share text copied to the clipboard.';}
  catch {return 'Sharing is unavailable in this browser.';}
}

function ExportButtons({capabilities, prefix, onExport}: {capabilities: string[]; prefix: string; onExport: (format: 'print' | 'download' | 'share') => Promise<void>}) {
  const formats: Array<'print' | 'download' | 'share'> = ['print', 'download', 'share'];
  return <div className="prof-sub-toolbar">{formats.filter(format => capabilities.includes(`${prefix}.${format}`)).map(format =>
    <button type="button" className="prof-new-btn" key={format} onClick={() => void onExport(format)}>{labelOf(format)}</button>)}</div>;
}

function DataTable({headers, rows}: {headers: string[]; rows: unknown[][]}) {
  return <div className="pl-table-wrap"><table className="pl-table"><thead><tr>{headers.map(header => <th key={header}>{header}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={index}>{row.map((value, column) => <td key={column}>{cell(value)}</td>)}</tr>)}
      {!rows.length && <tr><td colSpan={headers.length} className="legacy-empty">No records</td></tr>}</tbody></table></div>;
}

function GenericSection({data}: {data: unknown}) {
  if (Array.isArray(data)) {
    const headers = data.length && data[0] && typeof data[0] === 'object' && !Array.isArray(data[0])
      ? Object.keys(data[0] as Record<string, unknown>) : ['Value'];
    const rows = data.map(item => item && typeof item === 'object' && !Array.isArray(item) ? headers.map(key => (item as Record<string, unknown>)[key]) : [item]);
    return <DataTable headers={headers.map(labelOf)} rows={rows}/>;
  }
  if (data && typeof data === 'object') {
    const entries = Object.entries(data as Record<string, unknown>);
    return <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Field</th><th>Value</th></tr></thead><tbody>
      {entries.map(([key, value]) => <tr key={key}><td>{labelOf(key)}</td><td>{Array.isArray(value) && value.every(item => typeof item !== 'object')
        ? value.join(', ') || '-' : typeof value === 'object' && value !== null ? <pre style={{whiteSpace: 'pre-wrap', margin: 0}}>{JSON.stringify(value, null, 2)}</pre> : cell(value)}</td></tr>)}
    </tbody></table></div>;
  }
  return <p>{cell(data)}</p>;
}

function CalendarSection({data}: {data: CalendarData}) {
  return <><p>Today: {data.today} | Period 1: warning {data.thresholds?.['1']?.warningDays} days, due {data.thresholds?.['1']?.dueDays} days | Period 2: warning {data.thresholds?.['2']?.warningDays} days, due {data.thresholds?.['2']?.dueDays} days</p>
    <DataTable headers={['Issue Date', 'Book Number', 'Type', 'Period', 'Warning Date', 'Due Date', 'Days Since Issue', 'Status', 'Returned']}
      rows={data.issues.map(issue => [issue.issueDate, issue.number, issue.type, issue.period ?? 'Unresolved', issue.warningDate, issue.dueDate, issue.daysSinceIssue, issue.status, issue.returned ? 'Yes' : 'No'])}/></>;
}

function AttendanceSection({data, profileId, capabilities}: {data: AttendanceData; profileId: string; capabilities: string[]}) {
  const dispatch = useDispatch();
  const [exportAttendance, {isLoading}] = useAttendanceExportMutation();
  const [message, setMessage] = useState('');
  async function handle(format: 'print' | 'download' | 'share') {
    try {const result = await performExport(await exportAttendance({profileId, format}).unwrap(), format); setMessage(result); dispatch(resultNotification(result));}
    catch (reason) {const message = errorMessage(reason); setMessage(message);
      if (!(reason && typeof reason === 'object' && 'status' in reason)) dispatch(showNotification('error', reason instanceof Error ? reason.message : message));}
  }
  return <>{(['print', 'download', 'share'] as const).some(format => capabilities.includes(`contacts.profile.attendance.${format}`)) &&
    <ExportButtons capabilities={capabilities} prefix="contacts.profile.attendance" onExport={handle}/>}
    {isLoading && <p role="status">Preparing export...</p>}{message && <p role="status">{message}</p>}
    {data.periods.map(report => <div className="prof-subcontent-box" key={report.period}><h3>Period {report.period} - {report.attended ? 'Attended' : 'Not Attended'}</h3>
      {report.attended ? <DataTable headers={['Attendance Date', 'Bill No', 'Other Bills On Date']}
        rows={report.rows.map(row => [row.date, row.billNo, row.otherBills.map(bill => bill.billNo).join(', ') || '-'])} /> : <p>Not Attended</p>}
      <h4>Pending Attendance</h4><DataTable headers={['Kind', 'Number', 'Issue Date', 'Due Date', 'Status']}
        rows={report.pending.map(row => [row.kind, row.number, row.issueDate, row.dueDate, row.text])}/>
    </div>)}</>;
}

function Part02Section({section, profileId, capabilities, canOperatePeriods}: {section: ProfileSection; profileId: string; capabilities: string[]; canOperatePeriods: boolean}) {
  if (section.key === 'period') return <PeriodEditor profileId={profileId} data={section.data} canOperate={canOperatePeriods}/>;
  if (section.key === 'calendar') return <CalendarSection data={section.data as CalendarData}/>;
  if (section.key === 'attendance') return <AttendanceSection data={section.data as AttendanceData} profileId={profileId} capabilities={capabilities}/>;
  if (section.key === 'partnerLedger') {
    const data = section.data as {advance?: string; advancePaise?: number; entries?: Array<Record<string, unknown>>};
    return <><p><strong>Advance:</strong> {data.advance ?? money(data.advancePaise ?? 0)}</p>
      <DataTable headers={['Date', 'Advance', 'Balance', 'Note', 'SLR Transfer', 'SLR Excess', 'Entry']}
        rows={(data.entries ?? []).map(entry => [entry.date, entry.advance, entry.balance, entry.note, entry.slrTransfer, entry.slrExcess, entry.description ?? entry.label ?? entry.type])}/></>;
  }
  if (section.key === 'oldBalance') {
    const data = section.data as {totalPaise?: number; entries?: Array<{date: string; kind: string; amountPaise: number; balancePaise: number; note: string}>};
    return <><p><strong>Old Balance total:</strong> {money(data.totalPaise ?? 0)}</p>
      <DataTable headers={['Date', 'Kind', 'Amount', 'Balance', 'Note']} rows={(data.entries ?? []).map(entry => [entry.date, entry.kind, money(entry.amountPaise), money(entry.balancePaise), entry.note])}/></>;
  }
  return <GenericSection data={section.data}/>;
}

function BoxHistoryPanel({profileId, capabilities}: {profileId: string; capabilities: string[]}) {
  const dispatch = useDispatch();
  const {data, isLoading, error} = useBoxHistoryQuery(profileId);
  const [runExport] = useBoxHistoryExportMutation();
  const [message, setMessage] = useState('');
  async function handle(format: 'print' | 'download' | 'share') {
    try {const result = await performExport(await runExport({profileId, format}).unwrap(), format); setMessage(result); dispatch(resultNotification(result));}
    catch (reason) {const message = errorMessage(reason); setMessage(message);
      if (!(reason && typeof reason === 'object' && 'status' in reason)) dispatch(showNotification('error', reason instanceof Error ? reason.message : message));}
  }
  return <section className="prof-subcontent-box"><div className="prof-sub-toolbar"><strong>Box History</strong></div>
    <ExportButtons capabilities={capabilities} prefix="inventory.boxes.history" onExport={handle}/>
    {message && <p role="status">{message}</p>}{error && <p role="alert">Unable to load Box History.</p>}{isLoading && <p role="status">Loading...</p>}
    <DataTable headers={['Date', 'Returned Box', 'Customer Issued', 'Customer Returned', 'Lost Return', 'Balance In Hand', 'Box Issued']}
      rows={(data?.boxes ?? []).map(box => [box.date, box.returned || '-', box.customerIssued || '-', box.customerReturned || '-', box.lostReturn || '-', box.balance, box.boxIssued || '-'])}/>
  </section>;
}

function CollectionPanel({profileId, capabilities, kind}: {profileId: string; capabilities: string[]; kind: 'tracking' | 'byOthers'}) {
  const dispatch = useDispatch();
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [applied, setApplied] = useState({from: '', to: ''});
  const {data, isLoading, error} = useCollectionsQuery({kind, profileId, from: applied.from || undefined, to: applied.to || undefined});
  const [runExport] = useCollectionExportMutation();
  const [message, setMessage] = useState('');
  const prefix = kind === 'tracking' ? 'inventory.boxes.collectionTracking' : 'inventory.boxes.collectedByOthers';
  async function handle(format: 'print' | 'download' | 'share') {
    try {const result = await performExport(await runExport({kind, profileId, format, from: applied.from || undefined, to: applied.to || undefined}).unwrap(), format);
      setMessage(result); dispatch(resultNotification(result));}
    catch (reason) {const message = errorMessage(reason); setMessage(message);
      if (!(reason && typeof reason === 'object' && 'status' in reason)) dispatch(showNotification('error', reason instanceof Error ? reason.message : message));}
  }
  const trackingRows = kind === 'tracking' ? (data?.rows ?? []) as CollectionTrackingRow[] : [];
  const otherRows = kind === 'byOthers' ? (data?.rows ?? []) as CollectedByOthersRow[] : [];
  return <section className="prof-subcontent-box"><div className="prof-sub-toolbar"><strong>{kind === 'tracking' ? 'Collection Tracking' : 'Collected by Others'}</strong></div>
    <div className="prof-form-grid"><label className="prof-field">From<input type="date" value={from} onChange={event => setFrom(event.target.value)}/></label>
      <label className="prof-field">To<input type="date" value={to} onChange={event => setTo(event.target.value)}/></label></div>
    <button type="button" className="prof-new-btn" onClick={() => setApplied({from, to})}>Apply date range</button>
    <ExportButtons capabilities={capabilities} prefix={prefix} onExport={handle}/>
    {message && <p role="status">{message}</p>}{error && <p role="alert">Unable to load collections.</p>}{isLoading && <p role="status">Loading...</p>}
    <p><strong>Total:</strong> {money(data?.totalPaise ?? 0)}</p>
    {kind === 'tracking' ? <DataTable headers={['Date', 'Time', 'Customer Name', 'Mobile Number', 'Customer Owner', 'Collected By', 'Amount']}
      rows={trackingRows.map(row => [row.date, row.time, row.customerName, row.mobile, row.ownerProfileName, row.collectedByName, money(row.amountPaise)])}/>
      : <DataTable headers={['Date', 'Time', 'Collected By', 'Customer Owner', 'Customer Name', 'Mobile Number', 'Amount']}
        rows={otherRows.map(row => [row.date, row.time, row.collector, row.ownerProfileName, row.customerName, row.mobile, money(row.amountPaise)])}/>} 
  </section>;
}

export function ProfileWorkspace({profileId, permissions, onBack}: {profileId: string; permissions: Permissions; onBack?: () => void}) {
  const {data, isLoading, error} = useProfileSectionsQuery(profileId);
  const [active, setActive] = useState('personal');
  useEffect(() => {setActive(data?.sections[0]?.key ?? 'personal');}, [profileId, data?.profile.id]);
  const capabilities = permissions.visible;
  const hasBoxesSection = data?.sections.some(item => item.key === 'boxes') ?? false;
  const extraTabs = useMemo(() => [
    ...(!hasBoxesSection && capabilities.includes('inventory.boxes.history') ? [{key: 'boxHistory', label: 'Box History'}] : []),
    ...(!hasBoxesSection && capabilities.includes('inventory.boxes.collectionTracking') ? [{key: 'collectionTracking', label: 'Collection Tracking'}] : []),
    ...(!hasBoxesSection && capabilities.includes('inventory.boxes.collectedByOthers') ? [{key: 'collectedByOthers', label: 'Collected by Others'}] : []),
  ], [capabilities, hasBoxesSection]);
  const section = data?.sections.find(item => item.key === active);
  const isExtra = ['boxHistory', 'collectionTracking', 'collectedByOthers'].includes(active);
  return <section className="prof-panel"><div className="prof-top-bar">{onBack && <button type="button" className="prof-new-btn" onClick={onBack}>Back to Profiles</button>}
    <strong>{data?.profile.name ?? 'Profile'}</strong></div>
    {isLoading && <p role="status">Loading Profile...</p>}{error && <p role="alert">{errorMessage(error)}</p>}
    {!!data && <><p className="prof-mini-mob">{data.profile.mobile} | {data.profile.status} | {data.profile.legacyDepartmentLabel || 'Department not mapped'}</p>
      <div className="prof-subtabs-bar">{data.sections.map(item => <button type="button" key={item.key} className={`prof-subtab-btn ${active === item.key ? 'active' : ''}`} onClick={() => setActive(item.key)}>{item.label}</button>)}
        {extraTabs.map(item => <button type="button" key={item.key} className={`prof-subtab-btn ${active === item.key ? 'active' : ''}`} onClick={() => setActive(item.key)}>{item.label}</button>)}</div>
      {section && !isExtra && (section.key === 'boxes' ? <ProfileBoxesPanel profileId={profileId} permissions={permissions}/> : <div className="prof-subcontent-box"><h3>{section.label}</h3><Part02Section section={section} profileId={profileId} capabilities={capabilities} canOperatePeriods={permissions.operable.includes('contacts.profile.period')}/>
        {section.key === 'salary' && <ProfileSalaryFinance profileId={data.profile.id} profileName={data.profile.name}/>}</div>)}
      {active === 'boxHistory' && <BoxHistoryPanel profileId={profileId} capabilities={capabilities}/>}
      {active === 'collectionTracking' && <CollectionPanel profileId={profileId} capabilities={capabilities} kind="tracking"/>}
      {active === 'collectedByOthers' && <CollectionPanel profileId={profileId} capabilities={capabilities} kind="byOthers"/>}
      {!section && !isExtra && <p>No Profile section has been configured for this Department.</p>}</>}
  </section>;
}

export function OwnProfile({permissions}: {permissions: Permissions}) {
  if (!permissions.profileId) return <section className="prof-panel"><p role="alert">No Profile is assigned to this user. Ask an Admin to assign your own Profile ID.</p></section>;
  return <ProfileWorkspace profileId="me" permissions={permissions}/>;
}

function PaymentForm({agreement}: {agreement: SlrAgreement}) {
  const [pay, {isLoading}] = usePaySlrAgreementMutation();
  const [error, setError] = useState(''); const [success, setSuccess] = useState('');
  const pending = useRef<{fingerprint: string; id: string} | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const values = new FormData(form);
    const payload = {agreementId: agreement.id, cashAmount: String(values.get('cashAmount') ?? ''), voucherAmount: String(values.get('voucherAmount') ?? ''), transferAmount: String(values.get('transferAmount') ?? '')};
    const fingerprint = JSON.stringify(payload);
    if (pending.current?.fingerprint !== fingerprint) pending.current = {fingerprint, id: crypto.randomUUID()};
    try {
      const result = await pay({...payload, operationId: pending.current.id}).unwrap();
      pending.current = null; setError(''); setSuccess(`Payment recorded. Receipt ${String(result.receipt.id ?? '')}. Outstanding ${money(result.agreement.remainingPaise)}.`); form.reset();
    } catch (reason) {setSuccess(''); setError(errorMessage(reason));}
  }
  return <form className="prof-subcontent-box" onSubmit={e => void submit(e)}><h4>Record Payment - Agreement {agreement.serial}</h4>
    <div className="prof-form-grid"><label className="prof-field">Cash<input name="cashAmount" inputMode="decimal"/></label>
      <label className="prof-field">Voucher<input name="voucherAmount" inputMode="decimal"/></label>
      <label className="prof-field">Transfer from Advance<input name="transferAmount" inputMode="decimal"/></label></div>
    <button className="prof-save-btn" disabled={isLoading}>Add Payment</button>{error && <p role="alert">{error}</p>}{success && <p role="status">{success}</p>}
  </form>;
}


export function SearchPanel({permissions}: {permissions: Permissions}) {
  if (!permissions.visible.includes('search')) return <section className="prof-panel"><p role="alert">Search access is not configured for this Department.</p></section>;
  const [kind, setKind] = useState<'location'|'book'|'leaf'|'digital'>('location');
  const [q, setQ] = useState('');
  const [run, {data, isFetching, error}] = useLazySearchQuery();
  return <section className="prof-panel"><div className="prof-top-bar"><strong>Search</strong></div>
    <div className="prof-subtabs-bar">{([['location','Locations'],['book','Physical Book'],['digital','Digital Book'],['leaf','Leaf Number']] as const).map(([k,label]) => <button key={k} type="button" className={`prof-subtab-btn ${kind===k?'active':''}`} onClick={() => setKind(k)}>{label}</button>)}</div>
    <div className="prof-subcontent-box"><div className="prof-search-row"><input className="prof-search-input" value={q} onChange={e => setQ(e.target.value)} placeholder={`Search ${kind}`} aria-label="Search query"/><button type="button" className="prof-save-btn" onClick={() => (run as any)({kind, q})}>Search</button></div>
      {isFetching && <p role="status">Searching...</p>}{error && <p role="alert">{errorMessage(error)}</p>}
      {!!data?.results?.length && <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Type</th><th>Match</th><th>Owner</th><th>Department</th><th>Status</th></tr></thead><tbody>
        {data.results.map((row:any, i:number) => <tr key={i}><td>{row.type}</td><td>{row.type==='location' ? `${row.field}: ${row.matchedValue}` : `${row.book?.type ?? ''} ${row.book?.bookNo ?? ''} ${row.book?.serial ?? ''} ${row.book?.leafRange ?? ''} ${row.book?.firstLeaf!=null?`(${row.book.firstLeaf}-${row.book.lastLeaf})`:''}`}</td><td>{row.owner?.name ?? row.profile?.name ?? '-'}</td><td>{row.owner?.department ?? row.profile?.department ?? row.profile?.legacyDepartmentLabel ?? '-'}</td><td>{row.owner?.status ?? row.profile?.status ?? row.book?.status ?? '-'}</td></tr>)}
      </tbody></table></div>}
      {data && !data.results?.length && <p>No matching records found.</p>}
    </div></section>;
}
export function SlrPanel({permissions}: {permissions: Permissions}) {
  const [search, setSearch] = useState(''); const [selectedId, setSelectedId] = useState('');
  const {data: profileData, isLoading: profilesLoading, error: profilesError} = useSlrProfilesQuery(search);
  const {data, isLoading, error} = useSlrAgreementsQuery(selectedId, {skip: !selectedId});
  const [create, {isLoading: creating}] = useCreateSlrAgreementMutation();
  const [formError, setFormError] = useState(''); const [formSuccess, setFormSuccess] = useState('');
  const canCreate = permissions.operable.includes('transactions.slr');
  const canPay = permissions.operable.includes('transactions.slr.pay');
  const selectedProfile = profileData?.profiles.find(item => item.id === selectedId);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const values = new FormData(form);
    try {
      const result = await create({profileId: selectedId, principalAmount: String(values.get('principalAmount')), installmentAmount: String(values.get('installmentAmount')),
        n: Number(values.get('n')), t: String(values.get('t')), start: String(values.get('start'))}).unwrap();
      setFormError(''); setFormSuccess(`SLR agreement ${result.agreement.serial} created.`); form.reset();
    } catch (reason) {setFormSuccess(''); setFormError(errorMessage(reason));}
  }
  return <section className="prof-panel pay-panel"><div className="prof-top-bar"><strong>SLR Advance</strong></div>
    <div className="prof-subcontent-box"><div className="prof-sub-toolbar"><strong>Select an SLR Profile</strong></div>
      <input className="prof-search-input" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search Field Executive or PRO profile..." aria-label="Search SLR profiles"/>
      {profilesLoading && <p role="status">Loading...</p>}{profilesError && <p role="alert">Unable to load SLR profiles.</p>}
      <DataTable headers={['Name', 'Mobile', 'Department', 'Eligible', 'Outstanding', 'Select']} rows={(profileData?.profiles ?? []).map(profile =>
        [profile.name, profile.mobile, profile.department.name, profile.eligible ? 'Yes' : 'No', profile.outstandingAgreements,
          <button type="button" className="prof-new-btn" key={profile.id} onClick={() => {setSelectedId(profile.id); setFormError(''); setFormSuccess('');}}>Open</button>])}/>
    </div>
    {selectedId && <><div className="prof-subcontent-box"><strong>{data?.profile.name ?? selectedProfile?.name ?? 'Selected Profile'}</strong>
      {data && <p>Category eligible: {data.categoryEligible ? 'Yes' : 'No'} | New agreement eligible: {data.eligibleForNewAgreement ? 'Yes' : 'No'} | Schedule eligible: {data.scheduleEligible ? 'Yes' : 'No'}</p>}
      {isLoading && <p role="status">Loading agreements...</p>}{error && <p role="alert">{errorMessage(error)}</p>}
      {(data?.agreements ?? []).map(agreement => <div className="prof-subcontent-box" key={agreement.id}>
        <h3>Agreement {agreement.serial} - {agreement.legacyId}</h3>
        <p>Principal {money(agreement.principalPaise)} | Remaining {money(agreement.remainingPaise)} | Installment {money(agreement.installmentPaise)} every {agreement.n} {agreement.t} | Next {agreement.next} | Due {money(agreement.duePaise)} {agreement.overdue ? '(Overdue)' : ''} | Partial {money(agreement.partialPaise)}</p>
        <DataTable headers={['Receipt', 'Captured', 'Cash', 'Voucher', 'Transfer', 'Total', 'Applied', 'Excess', 'Outstanding', 'Next Payment']}
          rows={agreement.history.map(entry => [entry.receiptId, entry.capturedAt, money(entry.cashPaise), money(entry.voucherPaise), money(entry.transferPaise), money(entry.totalPaise), money(entry.appliedPaise), money(entry.excessPaise), money(entry.outstandingPaise), entry.nextPayment])}/>
        {canPay && agreement.remainingPaise > 0 && <PaymentForm agreement={agreement}/>} 
      </div>)}
      {!isLoading && !error && !(data?.agreements.length) && <p>No SLR agreements recorded for this Profile.</p>}
    </div>
    {canCreate && data?.eligibleForNewAgreement && <form className="prof-subcontent-box" onSubmit={e => void submit(e)}><h3>New SLR Agreement</h3>
      <div className="prof-form-grid"><label className="prof-field">Principal Amount<input name="principalAmount" inputMode="decimal" required/></label>
        <label className="prof-field">Installment Amount<input name="installmentAmount" inputMode="decimal" required/></label>
        <label className="prof-field">Every<input name="n" type="number" min="1" defaultValue="1" required/></label>
        <label className="prof-field">Schedule Type<select name="t" defaultValue="Month">{['Day', 'Week', 'Month', 'Year'].map(value => <option key={value}>{value}</option>)}</select></label>
        <label className="prof-field">Start Date<input name="start" type="date" defaultValue={todayIso()} required/></label></div>
      <button className="prof-save-btn" disabled={creating}>Create Agreement</button>{formError && <p role="alert">{formError}</p>}{formSuccess && <p role="status">{formSuccess}</p>}
    </form>}
    {!canCreate && data && <p>SLR agreement creation requires operational access.</p>}</>}
  </section>;
}
