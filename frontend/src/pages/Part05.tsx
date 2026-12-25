import {useEffect, useRef, useState, type FormEvent, type ReactNode} from 'react';
import {useDispatch} from 'react-redux';
import {resultNotification, showNotification} from '../notifications';
import {
  useAddBoxCollectionMutation, useBoxCollectionsExportMutation, useBoxCollectionsListQuery, useBoxCustomerCollectionsQuery,
  useBoxCustomersQuery, useBoxExportMutation, useBoxHistoryExportMutation, useBoxHistoryQuery, useBoxOrdersQuery, useBoxProfilesQuery,
  useBoxUnitsQuery, useCreateBoxCustomerMutation, useCreateBoxOrderMutation, useCreateBoxTypeMutation, useConfigureBoxSerialMutation, useEditBoxOrderMutation,
  useIssuedBoxesQuery, useMeQuery, useMoveBoxMutation, useReceiveBoxOrderMutation, useCancelBoxOrderMutation,
  type BoxCollectionFilters, type BoxCustomerRecord, type BoxMovementInput, type BoxOrderInput, type BoxOrderRecord,
  type BoxUnitFilters, type ExportPayload, type Permissions,
} from '../store';
import {errorMessage} from '../utils/errors';
import {todayIso} from '../utils/dates';

const cash = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', {maximumFractionDigits: 2})}`;
const today = todayIso;
const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char] as string));
type Format = 'print' | 'download' | 'share';
type Movement = 'profileIssue' | 'profileReturn' | 'customerIssue' | 'customerReturn';

async function performExport(payload: ExportPayload, format: Format): Promise<string> {
  if (format === 'download') {
    const text = [payload.headers, ...payload.rows].map(row => row.map(value => `"${String(value ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff' + text], {type: 'text/csv;charset=utf-8'}));
    const link = document.createElement('a'); link.href = url; link.download = `${payload.filename}.csv`;
    document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
    return `Downloaded ${payload.filename}.csv`;
  }
  if (format === 'print') {
    const popup = window.open('', '_blank');
    if (!popup) return 'Print window was blocked.';
    popup.document.write(`<!doctype html><html><head><title>${escape(payload.title)}</title><style>body{font:13px Arial;margin:24px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #bbb;padding:6px;text-align:left}</style></head><body><h2>${escape(payload.title)}</h2><table><thead><tr>${payload.headers.map(item => `<th>${escape(item)}</th>`).join('')}</tr></thead><tbody>${payload.rows.map(row => `<tr>${row.map(item => `<td>${escape(item)}</td>`).join('')}</tr>`).join('')}</tbody></table></body></html>`);
    popup.document.close(); popup.focus(); popup.print(); return 'Print preview opened.';
  }
  const text = `${payload.title}\n${payload.headers.join(' | ')}\n${payload.rows.map(row => row.join(' | ')).join('\n')}`;
  if (navigator.share) {try {await navigator.share({title: payload.title, text}); return 'Shared.';} catch {return 'Share cancelled.';}}
  try {await navigator.clipboard.writeText(text); return 'Share text copied to clipboard.';}
  catch {return 'Sharing is unavailable in this browser.';}
}

function Table({headers, rows}: {headers: string[]; rows: ReactNode[][]}) {
  return <div className="pl-table-wrap"><table className="pl-table"><thead><tr>{headers.map(header => <th key={header}>{header}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={index}>{row.map((value, column) => <td key={column}>{value ?? '—'}</td>)}</tr>)}
      {!rows.length && <tr><td colSpan={headers.length}>No matching records.</td></tr>}</tbody></table></div>;
}

function ExportToolbar({permissions, prefix, run}: {permissions: Permissions; prefix: string; run: (format: Format) => Promise<ExportPayload>}) {
  const dispatch = useDispatch();
  const [message, setMessage] = useState('');
  const [fileFormat, setFileFormat] = useState<'CSV' | 'PDF'>('CSV');
  const formats: Format[] = ['print', 'download', 'share'];
  return <div className="prof-sub-toolbar bx-export"><label>Format <select aria-label="Format" value={fileFormat} onChange={e => setFileFormat(e.target.value as 'CSV' | 'PDF')}>
    <option value="CSV">CSV</option><option value="PDF">PDF (via Print)</option></select></label>
    {formats.filter(format => permissions.visible.includes(`${prefix}.${format}`)).map(format =>
    <button type="button" className="prof-new-btn" key={format} onClick={() => void run(format)
      .then(payload => format === 'download' && fileFormat === 'PDF'
        ? performExport(payload, 'print').then(result => result === 'Print preview opened.' ? 'Print preview opened. Save as PDF to download.' : result)
        : performExport(payload, format)).then(result => {setMessage(result); dispatch(resultNotification(result));})
        .catch(reason => {const message = errorMessage(reason); setMessage(message);
          if (!(reason && typeof reason === 'object' && 'status' in reason)) dispatch(showNotification('error', reason instanceof Error ? reason.message : message));})}>
      {format[0].toUpperCase() + format.slice(1)}</button>)}{message && <span role="status">{message}</span>}</div>;
}

function CustomerPicker({purpose, selected, onPick}: {purpose: 'customerIssue' | 'customerReturn' | 'addCollection';
  selected: BoxCustomerRecord | null; onPick: (customer: BoxCustomerRecord | null) => void}) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('All');
  const {data, error} = useBoxCustomersQuery({query, status, purpose}, {skip: !query.trim()});
  return <div className="bx-customer-picker"><div className="prof-form-grid"><label className="prof-field">Customer Name, Mobile, Box Number or Address
    <input value={query} onChange={e => {setQuery(e.target.value); onPick(null);}} autoComplete="off" aria-label="Search Customer"/></label>
    <label className="prof-field">Customer status<select value={status} onChange={e => {setStatus(e.target.value); onPick(null);}}>
      {['All', 'Active', 'Non-Active'].map(value => <option key={value}>{value}</option>)}</select></label></div>
    {query && !selected && <div className="prof-dropdown bx-suggestions" role="listbox">{(data?.customers ?? []).map(customer =>
      <button type="button" role="option" aria-selected="false" className="prof-dd-item" key={customer.id} onClick={() => {onPick(customer); setQuery(customer.name);}}>
        {customer.name} · {customer.mobile} · {customer.ownerProfileName} · {customer.boxCount} Boxes</button>)}
      {data?.customers.length === 0 && <span>No matching Customer.</span>}</div>}
    {error && <p role="alert">Unable to search Customers.</p>}
    {selected && <div className="bx-selected-customer"><strong>{selected.name} · {selected.mobile}</strong><p>Customer owner: {selected.ownerProfileName} · {selected.status}</p>
      <p>Box Count: {selected.boxCount} · Box Account: {selected.boxAccount.map(box => box.serial || box.boxNo || `No Serial (${box.type})`).join(', ') || '—'}</p>
      <p>Full Address: {selected.address || '—'}</p></div>}</div>;
}

function MovementPanel({mode, profileId, permissions, admin}: {mode: Movement; profileId: string; permissions: Permissions; admin: boolean}) {
  const customerMode = mode.startsWith('customer');
  const returning = mode.endsWith('Return');
  const capability = `inventory.boxes.${mode}`;
  const allowed = permissions.operable.includes(capability) && (!mode.startsWith('profile') || admin);
  const [customer, setCustomer] = useState<BoxCustomerRecord | null>(null);
  const [date, setDate] = useState(today());
  const [condition, setCondition] = useState<'' | 'Fresh' | 'Used' | 'Damaged' | 'Lost'>('');
  const [reason, setReason] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('All');
  const [boxCondition, setBoxCondition] = useState('All');
  const [type, setType] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const pending = useRef<{fingerprint: string; id: string} | null>(null);
  const [move, {isLoading: saving}] = useMoveBoxMutation();
  useEffect(() => {setSelected([]); setMessage(''); pending.current = null;}, [mode, profileId, customer?.legacyId]);
  const filters: BoxUnitFilters = {purpose: mode, profileId: mode === 'profileIssue' ? undefined : profileId,
    customerId: mode === 'customerReturn' ? customer?.legacyId : undefined,
    location: mode === 'profileIssue' ? 'stock' : mode === 'customerIssue' ? 'profile' : mode === 'customerReturn' ? 'customer' : undefined,
    query, status, condition: boxCondition, type: type || undefined};
  const {data, isLoading, error} = useBoxUnitsQuery(filters, {skip: !profileId || customerMode && !customer || mode === 'customerReturn' && !customer});
  const units = (data?.units ?? []).filter(unit => mode !== 'profileReturn' || unit.location === 'profile' || unit.location === 'lost' && !unit.lostReturned);
  const toggle = (value: string) => setSelected(current => current.includes(value) ? current.filter(item => item !== value) : [...current, value]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!allowed || !profileId || !selected.length || customerMode && !customer || returning && !condition || mode === 'profileReturn' && condition === 'Lost' && !reason.trim()) return;
    const input: Omit<BoxMovementInput, 'operationId'> = {profileId, unitIds: selected, date,
      ...(customer ? {customerId: customer.legacyId} : {}), ...(returning ? {condition: condition as 'Fresh' | 'Used' | 'Damaged' | 'Lost'} : {}),
      ...(reason && returning ? {reason} : {})};
    const fingerprint = JSON.stringify({mode, input});
    if (pending.current?.fingerprint !== fingerprint) pending.current = {fingerprint, id: crypto.randomUUID()};
    try {const result = await move({mode, ...input, operationId: pending.current.id}).unwrap();
      pending.current = null; setSelected([]); setMessage(`${result.action} saved for ${result.units.length} Box(es).`);
    } catch (cause) {setMessage(errorMessage(cause));}
  }
  const title = {profileIssue: 'Profile Issue', profileReturn: 'Box Return', customerIssue: 'Customer Box Issue', customerReturn: 'Customer Box Return'}[mode];
  return <section className="prof-subcontent-box"><h3>{title}</h3>
    {!profileId ? <p>Select an operational Profile.</p> : <>
      {customerMode && <CustomerPicker purpose={mode as 'customerIssue' | 'customerReturn'} selected={customer} onPick={setCustomer}/>}
      <form onSubmit={e => void submit(e)}><div className="prof-form-grid"><label className="prof-field">{returning ? 'Return Date' : 'Issue Date'}<input type="date" value={date} onChange={e => setDate(e.target.value)} required/></label>
        {returning && <label className="prof-field">Return Status<select value={condition} onChange={e => setCondition(e.target.value as typeof condition)} required>
          <option value="">Select condition</option>{['Fresh', 'Used', 'Damaged', 'Lost'].map(value => <option key={value}>{value}</option>)}</select></label>}
        {mode === 'profileReturn' && condition === 'Lost' && <label className="prof-field">Lost Reason<textarea value={reason} onChange={e => setReason(e.target.value)} required/></label>}</div>
        <div className="prof-form-grid"><label className="prof-field">Box Number / Serial Range<input aria-label="Search Box Number" value={query} onChange={e => {setQuery(e.target.value); setSelected([]);}} placeholder="L1 L100"/></label>
          <label className="prof-field">Box Type<input value={type} onChange={e => {setType(e.target.value); setSelected([]);}} placeholder="All Types"/></label>
          <label className="prof-field">Box Status<select value={status} onChange={e => {setStatus(e.target.value); setSelected([]);}}>
            {['All', 'Non Issued', 'Profile Issued', 'Customer Issued', 'Lost', 'Lost Returned'].map(value => <option key={value}>{value}</option>)}</select></label>
          <label className="prof-field">Box Condition<select value={boxCondition} onChange={e => {setBoxCondition(e.target.value); setSelected([]);}}>
            {['All', 'Fresh', 'Used', 'Damaged'].map(value => <option key={value}>{value}</option>)}</select></label></div>
        {isLoading && <p role="status">Loading Boxes...</p>}{error && <p role="alert">Unable to load available Boxes.</p>}
        <Table headers={['Select', 'Box Serial', 'Box Type', 'Condition', 'Status', 'Holder']}
          rows={units.map(unit => [<input type="checkbox" aria-label={`Select ${unit.serial || unit.legacyId}`} checked={selected.includes(unit.legacyId)}
            onChange={() => toggle(unit.legacyId)} disabled={!allowed}/>, unit.serial || unit.boxNo || 'No Serial', unit.type, unit.condition, unit.status, unit.holder])}/>
        {allowed && <button className="prof-save-btn" type="submit" disabled={saving || !selected.length || !date || returning && !condition || customerMode && !customer || mode === 'profileReturn' && condition === 'Lost' && !reason.trim()}>
          {returning ? 'Return' : 'Issue'} {selected.length ? `(${selected.length})` : ''}</button>}
        {message && <p role={message.includes('saved') ? 'status' : 'alert'}>{message}</p>}
      </form></>}
  </section>;
}

function OrdersPanel({permissions, admin}: {permissions: Permissions; admin: boolean}) {
  const {data, isLoading, error} = useBoxOrdersQuery();
  const [createType] = useCreateBoxTypeMutation();
  const [configureSerial] = useConfigureBoxSerialMutation();
  const [createOrder] = useCreateBoxOrderMutation();
  const [editOrder] = useEditBoxOrderMutation();
  const [receiveOrder] = useReceiveBoxOrderMutation();
  const [cancelOrder] = useCancelBoxOrderMutation();
  const [runExport] = useBoxExportMutation();
  const [tab, setTab] = useState<'Order' | 'Status' | 'History'>('Order');
  const [editing, setEditing] = useState<BoxOrderRecord | null>(null);
  const [vendor, setVendor] = useState(''); const [date, setDate] = useState(today());
  const [items, setItems] = useState<Array<{type: string; count: string; rate: string}>>([{type: '', count: '', rate: ''}]);
  const [typeName, setTypeName] = useState(''); const [serial, setSerial] = useState('');
  const [existingType, setExistingType] = useState(''); const [existingSerial, setExistingSerial] = useState('');
  const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [message, setMessage] = useState('');
  const canManage = admin && permissions.operable.includes('inventory.boxes.orders') && data?.permissions.manage;
  const pending = useRef<{fingerprint: string; id: string} | null>(null);
  const [typePending, setTypePending] = useState(false);
  const [busy, setBusy] = useState(false);
  function edit(order: BoxOrderRecord) {setEditing(order); setVendor(order.vendor); setDate(order.date);
    setItems(order.items.map(item => ({type: item.type, count: String(item.count), rate: String(item.ratePaise / 100)}))); setTab('Order'); setMessage('');}
  async function typeSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setTypePending(true);
    try {await createType({operationId: crypto.randomUUID(), name: typeName, startingSerial: serial || undefined}).unwrap();
      setTypeName(''); setSerial(''); setMessage('Box Type created.');}
    catch (cause) {setMessage(errorMessage(cause));} finally {setTypePending(false);}
  }
  async function serialSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setTypePending(true);
    try {await configureSerial({operationId: crypto.randomUUID(), name: existingType, startingSerial: existingSerial}).unwrap();
      setExistingType(''); setExistingSerial(''); setMessage('Starting serial configured.');}
    catch (cause) {setMessage(errorMessage(cause));} finally {setTypePending(false);}
  }
  async function orderSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const parsed = items.map(item => ({type: item.type, count: Number(item.count), rate: item.rate}));
    const input: Omit<BoxOrderInput, 'operationId'> = {date, vendor, items: parsed, ...(editing ? {version: editing.version} : {})};
    const fingerprint = JSON.stringify({id: editing?.id ?? null, input});
    if (pending.current?.fingerprint !== fingerprint) pending.current = {fingerprint, id: crypto.randomUUID()};
    setBusy(true);
    try {if (editing) await editOrder({orderId: editing.id, ...input, operationId: pending.current.id}).unwrap();
      else await createOrder({...input, operationId: pending.current.id}).unwrap();
      pending.current = null; setEditing(null); setItems([{type: '', count: '', rate: ''}]); setTab('Status'); setMessage('Box Order saved. Receive it from Status.');}
    catch (cause) {setMessage(errorMessage(cause));} finally {setBusy(false);}
  }
  async function receive(order: BoxOrderRecord) {
    setBusy(true);
    try {const result = await receiveOrder({orderId: order.id, operationId: crypto.randomUUID(), date: today()}).unwrap();
      setMessage(`Received ${result.unitsCreated} Boxes.`);}
    catch (cause) {setMessage(errorMessage(cause));} finally {setBusy(false);}
  }
  async function cancel(order: BoxOrderRecord) {
    if (!window.confirm('Delete this pending Box Order?')) return;
    setBusy(true);
    try {await cancelOrder({orderId: order.id, operationId: crypto.randomUUID(), version: order.version}).unwrap();
      setMessage('Pending Box Order cancelled and retained in history.');}
    catch (cause) {setMessage(errorMessage(cause));} finally {setBusy(false);}
  }
  const rows = (data?.orders ?? []).filter(order => tab !== 'History' || order.receivedDate)
    .filter(order => (!from || (tab === 'History' ? order.receivedDate || '' : order.date) >= from)
      && (!to || (tab === 'History' ? order.receivedDate || '' : order.date) <= to));
  return <section className="prof-subcontent-box"><h3>Purchase Box</h3>
    <div className="prof-subtabs-bar">{(['Order', 'Status', 'History'] as const).map(name => <button type="button" className={`prof-subtab-btn ${tab === name ? 'active' : ''}`} key={name} onClick={() => setTab(name)}>{name}</button>)}</div>
    {isLoading && <p role="status">Loading Box Orders...</p>}{error && <p role="alert">Unable to load Box Orders.</p>}
    {tab === 'Order' && <>{canManage ? <>
      <form onSubmit={e => void typeSubmit(e)} className="bx-inline-form"><label>New Box Type<input value={typeName} onChange={e => setTypeName(e.target.value)} required/></label>
        <label>Starting Serial (optional)<input value={serial} onChange={e => setSerial(e.target.value)} placeholder="L1"/></label>
        <button type="submit" className="prof-new-btn" disabled={typePending}>Create Type</button></form>
      {!!data?.types.some(type => !type.serialPrefix) && <form onSubmit={e => void serialSubmit(e)} className="bx-inline-form">
        <label>Existing Box Type<select value={existingType} onChange={e => setExistingType(e.target.value)} required>
          <option value="">Select Type</option>{data?.types.filter(type => !type.serialPrefix).map(type => <option key={type.name}>{type.name}</option>)}</select></label>
        <label>Configure Starting Serial<input value={existingSerial} onChange={e => setExistingSerial(e.target.value)} placeholder="L1" required/></label>
        <button type="submit" className="prof-new-btn" disabled={typePending}>Set Serial</button></form>}
      <form onSubmit={e => void orderSubmit(e)}><div className="prof-form-grid"><label className="prof-field">Order Date<input type="date" value={date} onChange={e => setDate(e.target.value)} required/></label>
        <label className="prof-field">Vendor Name<input value={vendor} list="bx-vendors" onChange={e => setVendor(e.target.value)} required/></label>
        <datalist id="bx-vendors">{data?.vendors.map(value => <option value={value} key={value}/>)}</datalist></div>
        {items.map((item, index) => <div className="prof-form-grid" key={index}>
          <label className="prof-field">Box Type<select value={item.type} onChange={e => setItems(current => current.map((row, j) => j === index ? {...row, type: e.target.value} : row))} required>
            <option value="">Select Type</option>{data?.types.map(type => <option key={type.name}>{type.name}</option>)}</select></label>
          <label className="prof-field">Box Count<input type="number" min="1" max="50000" step="1" value={item.count} onChange={e => setItems(current => current.map((row, j) => j === index ? {...row, count: e.target.value} : row))} required/></label>
          <label className="prof-field">Amount per Box<input type="number" min="0" step="0.01" value={item.rate} onChange={e => setItems(current => current.map((row, j) => j === index ? {...row, rate: e.target.value} : row))} required/></label>
          {items.length > 1 && <button type="button" className="prof-new-btn" onClick={() => setItems(current => current.filter((_, j) => j !== index))}>Remove Type</button>}</div>)}
        <button type="button" className="prof-new-btn" onClick={() => setItems(current => [...current, {type: '', count: '', rate: ''}])}>Add Box Type</button>
        <p>Grand Total: {cash(items.reduce((total, item) => total + Math.round((Number(item.count) || 0) * (Number(item.rate) || 0) * 100), 0))}</p>
        <button type="submit" className="prof-save-btn" disabled={busy}>{editing ? 'Save Order Changes' : 'Order'}</button>
        {editing && <button type="button" className="prof-new-btn" onClick={() => {setEditing(null); setItems([{type: '', count: '', rate: ''}]);}}>Clear Edit</button>}</form></> : <p>Order details are view-only for this account.</p>}</>}
    {tab !== 'Order' && <><div className="prof-form-grid"><label className="prof-field">From Date<input type="date" value={from} onChange={e => setFrom(e.target.value)}/></label>
      <label className="prof-field">To Date<input type="date" value={to} onChange={e => setTo(e.target.value)}/></label></div>
      <ExportToolbar permissions={permissions} prefix="inventory.boxes.orders" run={format => runExport({view: 'orders', format,
        from: from || undefined, to: to || undefined, orderTab: tab}).unwrap()}/>
      <Table headers={['Action', 'Order Date', 'Vendor', 'Box Count / Serial Range', 'Amount', 'Status', 'Received Date', 'Edits']}
        rows={rows.map(order => [<>{canManage && order.status === 'Pending' && <><button type="button" className="prof-new-btn" onClick={() => edit(order)}>Edit</button>
          <button type="button" className="prof-new-btn" disabled={busy} onClick={() => void receive(order)}>Receive</button>
          <button type="button" className="prof-new-btn" disabled={busy} onClick={() => void cancel(order)}>Delete</button></>}</>, order.date, order.vendor,
          order.items.map(item => `${item.type} ×${item.count} ${item.serialPrefix ? `${item.serialPrefix}${item.serialStart}–${item.serialPrefix}${item.serialEnd}` : 'No Serial'}`).join(' | '),
          cash(order.totalPaise), order.status, order.receivedDate || '—', order.editHistory.length
            ? <details><summary>{order.editHistory.length} changes</summary>{order.editHistory.map((entry, index) => <p key={index}>
              {String(entry.kind || 'Edit')} · {String(entry.editedAt || '')} · {String(entry.vendor || '')} · {String(entry.date || '')}</p>)}</details> : '—'])}/></>}
    {message && <p role={message.includes('saved') || message.includes('created') || message.includes('Received') ? 'status' : 'alert'}>{message}</p>}
  </section>;
}

function UnitsPanel({view, profileId, permissions}: {view: 'inventory' | 'issued'; profileId?: string; permissions: Permissions}) {
  const [query, setQuery] = useState(''); const [status, setStatus] = useState('All');
  const [condition, setCondition] = useState('All'); const [type, setType] = useState('');
  const filters = {profileId, query, status, condition, type};
  const inventory = useBoxUnitsQuery(filters, {skip: view !== 'inventory'});
  const issued = useIssuedBoxesQuery({profileId, query, status, type, condition}, {skip: view !== 'issued'});
  const [runExport] = useBoxExportMutation();
  const data = view === 'inventory' ? inventory.data : issued.data;
  const stock = view === 'inventory' ? inventory.data : null;
  const countStock = (values: Record<string, Record<string, number>>) => Object.values(values).reduce((sum, conditions) =>
    sum + Object.values(conditions).reduce((total, count) => total + count, 0), 0);
  return <section className="prof-subcontent-box"><h3>{view === 'issued' ? 'Issued Boxes' : 'Boxes'}</h3>
    <div className="prof-form-grid"><label className="prof-field">Box Number / Serial<input value={query} onChange={e => setQuery(e.target.value)} placeholder="L1 L100"/></label>
      <label className="prof-field">Status<select value={status} onChange={e => setStatus(e.target.value)}>
        {['All', 'Issued', 'Non Issued', 'Profile Issued', 'Customer Issued', 'Lost', 'Lost Returned'].map(value => <option key={value}>{value}</option>)}</select></label>
      <label className="prof-field">Box Type<input value={type} onChange={e => setType(e.target.value)}/></label>
      <label className="prof-field">Condition<select value={condition} onChange={e => setCondition(e.target.value)}>
        {['All', 'Fresh', 'Used', 'Damaged'].map(value => <option key={value}>{value}</option>)}</select></label></div>
    <ExportToolbar permissions={permissions} prefix={`inventory.boxes.${view}`} run={format => runExport({view, format, ...filters}).unwrap()}/>
    {(view === 'inventory' ? inventory.isLoading : issued.isLoading) && <p role="status">Loading Boxes...</p>}
    {(view === 'inventory' ? inventory.error : issued.error) && <p role="alert">Unable to load Boxes.</p>}
    <p>Total Boxes: {data?.units.length ?? 0}</p>
    {stock && <div className="bx-stock-summary"><strong>Administrative Stock: {countStock(stock.administrativeStock ?? {})}</strong>
      {Object.entries(stock.profileStock ?? {}).map(([id, entry]) => <span key={id}>{entry.name}: {countStock(entry.stock)} available</span>)}</div>}
    <Table headers={['Box Number', 'Serial', 'Type', 'Condition', 'Status', 'Current Holder', 'Customer', 'Issue Date', 'Lost Reason']}
      rows={(data?.units ?? []).map(unit => [unit.boxNo || '—', unit.serial || 'No Serial', unit.type, unit.condition, unit.status,
        unit.holder, unit.customerName || '—', unit.issueDate || '—', unit.lostReason || '—'])}/>
  </section>;
}

function CustomersPanel({profileId, permissions}: {profileId?: string; permissions: Permissions}) {
  const [query, setQuery] = useState(''); const [status, setStatus] = useState('All');
  const [all, setAll] = useState(!profileId); const [full, setFull] = useState(false); const [count, setCount] = useState(true);
  const [selected, setSelected] = useState<BoxCustomerRecord | null>(null);
  const [name, setName] = useState(''); const [mobile, setMobile] = useState('');
  const [address, setAddress] = useState(''); const [landmark, setLandmark] = useState('');
  const [message, setMessage] = useState(''); const [create] = useCreateBoxCustomerMutation();
  const [runExport] = useBoxExportMutation();
  const {data, error, isLoading} = useBoxCustomersQuery({profileId: all ? undefined : profileId, query, status});
  const canCreate = !!profileId && permissions.operable.includes('inventory.boxes.customers');
  const canHistory = permissions.visible.includes('inventory.boxes.collectionTracking');
  const collections = useBoxCustomerCollectionsQuery(selected?.legacyId ?? '', {skip: !selected || !canHistory});
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!canCreate || !profileId) return;
    try {const result = await create({operationId: crypto.randomUUID(), profileId, name, mobile, address, landmark}).unwrap();
      setName(''); setMobile(''); setAddress(''); setLandmark(''); setMessage(`Customer ${result.legacyId} created.`);}
    catch (cause) {setMessage(errorMessage(cause));}
  }
  const customers = selected ? (data?.customers ?? []).filter(row => row.legacyId === selected.legacyId) : data?.customers ?? [];
  return <section className="prof-subcontent-box"><h3>Customers</h3>
    <div className="prof-form-grid"><label className="prof-field">Customer Name, Mobile, Box Number or Address
      <input aria-label="Customer search" value={query} onChange={e => {setQuery(e.target.value); setSelected(null);}}/></label>
      <label className="prof-field">Customer Status<select value={status} onChange={e => {setStatus(e.target.value); setSelected(null);}}>
        {['All', 'Active', 'Non-Active'].map(value => <option key={value}>{value}</option>)}</select></label>
      {profileId && <label><input type="checkbox" checked={all} onChange={e => {setAll(e.target.checked); setSelected(null);}}/> All authorized Customers</label>}
      <label><input type="checkbox" checked={count} onChange={e => setCount(e.target.checked)}/> Box Count / Account</label>
      <label><input type="checkbox" checked={full} onChange={e => setFull(e.target.checked)}/> Full Address</label></div>
    <ExportToolbar permissions={permissions} prefix="inventory.boxes.customers" run={format => runExport({view: 'customers', format, query, status,
      customerId: selected?.legacyId, profileId: all ? undefined : profileId}).unwrap()}/>
    {isLoading && <p role="status">Loading Customers...</p>}{error && <p role="alert">Unable to load Customers.</p>}
    <p>Total Customers: {customers.length} {selected && <button className="prof-new-btn" type="button" onClick={() => setSelected(null)}>Show All</button>}</p>
    <Table headers={['Customer Name', 'Mobile Number', 'Owner Profile', 'Status', ...(count ? ['Box Count', 'Box Account'] : []), ...(full ? ['Full Address'] : [])]}
      rows={customers.map(customer => [<button type="button" className="prof-new-btn" onClick={() => setSelected(customer)}>{customer.name}</button>,
        customer.mobile, customer.ownerProfileName, customer.status, ...(count ? [customer.boxCount,
          customer.boxAccount.map(box => `${box.serial || box.boxNo || 'No Serial'} (${box.type}, ${box.condition})`).join(' | ') || '—'] : []),
        ...(full ? [customer.address || '—'] : [])])}/>
    {selected && canHistory && <div className="bx-customer-history"><h4>Collection History — {selected.name}</h4>
      <Table headers={['Date', 'Time', 'Amount', 'Collected By']} rows={(collections.data?.rows ?? []).map(row => [row.date, row.time, cash(row.amountPaise), row.collectedByName])}/></div>}
    {canCreate && <form className="prof-subcontent-box" onSubmit={e => void submit(e)}><h4>Create Customer</h4><div className="prof-form-grid">
      <label className="prof-field">Customer Name<input value={name} onChange={e => setName(e.target.value)} required/></label>
      <label className="prof-field">Mobile Number<input value={mobile} onChange={e => setMobile(e.target.value)} required/></label>
      <label className="prof-field">Full Address<input value={address} onChange={e => setAddress(e.target.value)}/></label>
      <label className="prof-field">Landmark<input value={landmark} onChange={e => setLandmark(e.target.value)}/></label></div>
      <button className="prof-save-btn" type="submit">Create Customer</button></form>}
    {message && <p role={message.includes('created') ? 'status' : 'alert'}>{message}</p>}
  </section>;
}

function AddCollectionPanel({profileId, permissions}: {profileId: string; permissions: Permissions}) {
  const [customer, setCustomer] = useState<BoxCustomerRecord | null>(null);
  const [amount, setAmount] = useState(''); const [message, setMessage] = useState('');
  const [add, {isLoading}] = useAddBoxCollectionMutation();
  const pending = useRef<{fingerprint: string; id: string} | null>(null);
  const allowed = permissions.operable.includes('inventory.boxes.addCollection');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!profileId || !customer || !allowed) return;
    const fingerprint = JSON.stringify({profileId, customerId: customer.legacyId, amount});
    if (pending.current?.fingerprint !== fingerprint) pending.current = {fingerprint, id: crypto.randomUUID()};
    try {const result = await add({operationId: pending.current.id, profileId, customerId: customer.legacyId, amount}).unwrap();
      pending.current = null; setAmount(''); setMessage(`Collected ${cash(result.amountPaise)} for ${customer.name}.`);}
    catch (cause) {setMessage(errorMessage(cause));}
  }
  return <section className="prof-subcontent-box"><h3>Add Collection</h3>{!profileId ? <p>Select the collecting Profile.</p> : <>
    <CustomerPicker purpose="addCollection" selected={customer} onPick={setCustomer}/>
    {allowed && <form onSubmit={e => void submit(e)}><label className="prof-field">Collection Amount
      <input type="number" inputMode="decimal" min="0.01" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} required/></label>
      <button className="prof-save-btn" type="submit" disabled={isLoading || !customer || !Number(amount)}>Add</button></form>}
    {message && <p role={message.startsWith('Collected') ? 'status' : 'alert'}>{message}</p>}</>}</section>;
}

function CollectionPanel({kind, profileId, permissions}: {kind: 'tracking' | 'byOthers'; profileId?: string; permissions: Permissions}) {
  const [query, setQuery] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [applied, setApplied] = useState({from: '', to: ''}); const [runExport] = useBoxCollectionsExportMutation();
  const filters: BoxCollectionFilters = {kind, profileId, query, from: applied.from || undefined, to: applied.to || undefined};
  const {data, isLoading, error} = useBoxCollectionsListQuery(filters);
  const title = kind === 'tracking' ? 'Collection Tracking' : 'Collected by Others';
  return <section className="prof-subcontent-box"><h3>{title}</h3>
    <div className="prof-form-grid"><label className="prof-field">Search Customer, Collector or Owner<input value={query} onChange={e => setQuery(e.target.value)}/></label>
      <label className="prof-field">From Date<input type="date" value={from} onChange={e => setFrom(e.target.value)}/></label>
      <label className="prof-field">To Date<input type="date" value={to} onChange={e => setTo(e.target.value)}/></label></div>
    <button type="button" className="prof-new-btn" onClick={() => setApplied({from, to})}>Apply date range</button>
    <ExportToolbar permissions={permissions} prefix={`inventory.boxes.${kind === 'tracking' ? 'collectionTracking' : 'collectedByOthers'}`}
      run={format => runExport({...filters, format}).unwrap()}/>
    {isLoading && <p role="status">Loading collections...</p>}{error && <p role="alert">Unable to load collections.</p>}
    <p>Total: {cash(data?.totalPaise ?? 0)}</p>
    <Table headers={['Date', 'Time', 'Customer Name', 'Mobile Number', 'Customer Owner', 'Collected By', 'Amount']}
      rows={(data?.rows ?? []).map(row => [row.date, row.time || '—', row.customerName, row.mobile, row.ownerProfileName, row.collectedByName, cash(row.amountPaise)])}/>
  </section>;
}

function HistoryPanel({profileId, permissions}: {profileId: string; permissions: Permissions}) {
  const {data, error, isLoading} = useBoxHistoryQuery(profileId, {skip: !profileId});
  const [runExport] = useBoxHistoryExportMutation();
  if (!profileId) return <section className="prof-subcontent-box"><p>Select a Profile to view Box History.</p></section>;
  return <section className="prof-subcontent-box"><h3>Box History</h3>
    <ExportToolbar permissions={permissions} prefix="inventory.boxes.history" run={format => runExport({profileId, format}).unwrap()}/>
    {isLoading && <p role="status">Loading Box History...</p>}{error && <p role="alert">Unable to load Box History.</p>}
    <Table headers={['Date', 'Returned Box', 'Customer Issued', 'Customer Returned', 'Lost Return', 'Balance In Hand', 'Box Issued']}
      rows={(data?.boxes ?? []).map(row => [row.date, row.returned || '—', row.customerIssued || '—', row.customerReturned || '—', row.lostReturn || '—', row.balance, row.boxIssued || '—'])}/>
  </section>;
}

const inventoryTabs: Array<{key: string; label: string; cap: string}> = [
  {key: 'orders', label: 'Purchase Box', cap: 'orders'}, {key: 'inventory', label: 'Boxes', cap: 'inventory'},
  {key: 'profileIssue', label: 'Profile Issue', cap: 'profileIssue'}, {key: 'profileReturn', label: 'Box Return', cap: 'profileReturn'},
  {key: 'customerIssue', label: 'Customer Box Issue', cap: 'customerIssue'}, {key: 'customerReturn', label: 'Customer Box Return', cap: 'customerReturn'},
  {key: 'addCollection', label: 'Add Collection', cap: 'addCollection'}, {key: 'customers', label: 'Customers', cap: 'customers'},
  {key: 'issued', label: 'Issued Box', cap: 'issued'}, {key: 'history', label: 'Box History', cap: 'history'},
  {key: 'collectionTracking', label: 'Collection Tracking', cap: 'collectionTracking'}, {key: 'collectedByOthers', label: 'Collected by Others', cap: 'collectedByOthers'},
];
const profileTabs = [
  {key: 'orders', label: 'Order', cap: 'orders'},
  {key: 'customerIssue', label: 'Customer Box Issue', cap: 'customerIssue'},
  {key: 'customerReturn', label: 'Customer Box Return', cap: 'customerReturn'},
  {key: 'addCollection', label: 'Add Collection', cap: 'addCollection'},
  {key: 'issued', label: 'Issued Boxes', cap: 'issued'},
  {key: 'history', label: 'Box History', cap: 'history'},
  {key: 'customers', label: 'Customers', cap: 'customers'},
  {key: 'collectionTracking', label: 'Collection Tracking', cap: 'collectionTracking'},
  {key: 'collectedByOthers', label: 'Collected by Others', cap: 'collectedByOthers'},
];

function BoxesWorkspace({fixedProfileId, permissions}: {fixedProfileId?: string; permissions: Permissions}) {
  const {data: user} = useMeQuery();
  const admin = user?.role === 'admin';
  const tabs = (fixedProfileId ? profileTabs : inventoryTabs).filter(tab => permissions.visible.includes(`inventory.boxes.${tab.cap}`));
  const [active, setActive] = useState('');
  const selected = tabs.find(tab => tab.key === active) ?? tabs[0];
  const [chosenProfile, setChosenProfile] = useState(permissions.restrictedProfileOnly ? 'me' : '');
  const {data: profiles = []} = useBoxProfilesQuery(selected?.cap ?? 'inventory', {skip: !!fixedProfileId || !selected});
  const target = fixedProfileId || chosenProfile;
  const needsProfile = ['profileIssue', 'profileReturn', 'customerIssue', 'customerReturn', 'addCollection', 'history'].includes(selected?.key ?? '');
  return <section className="prof-panel bx-workspace"><div className="prof-top-bar"><strong>{fixedProfileId ? 'Profile Boxes' : 'Inventory → Boxes'}</strong></div>
    {!tabs.length && <p>No Boxes access is configured for this Department.</p>}
    {!!tabs.length && <><div className="prof-subtabs-bar">{tabs.map(tab => <button type="button" key={tab.key} className={`prof-subtab-btn ${selected?.key === tab.key ? 'active' : ''}`}
      onClick={() => setActive(tab.key)}>{tab.label}</button>)}</div>
      {!fixedProfileId && <label className="prof-field bx-profile-select">Operational Profile
        <select value={chosenProfile} onChange={e => setChosenProfile(e.target.value)}><option value="">{needsProfile ? 'Select Profile' : 'All applicable Profiles'}</option>
          {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
          {permissions.restrictedProfileOnly && !profiles.length && <option value="me">My Profile</option>}</select></label>}
      {selected?.key === 'orders' && <OrdersPanel permissions={permissions} admin={admin}/>}
      {selected?.key === 'inventory' && <UnitsPanel view="inventory" profileId={target || undefined} permissions={permissions}/>}
      {selected?.key === 'issued' && <UnitsPanel view="issued" profileId={target || undefined} permissions={permissions}/>}
      {(['profileIssue', 'profileReturn', 'customerIssue', 'customerReturn'] as string[]).includes(selected?.key ?? '') &&
        <MovementPanel mode={selected.key as Movement} profileId={target} permissions={permissions} admin={admin}/>}
      {selected?.key === 'customers' && <CustomersPanel profileId={target || undefined} permissions={permissions}/>}
      {selected?.key === 'addCollection' && <AddCollectionPanel profileId={target} permissions={permissions}/>}
      {selected?.key === 'history' && <HistoryPanel profileId={target} permissions={permissions}/>}
      {selected?.key === 'collectionTracking' && <CollectionPanel kind="tracking" profileId={target || undefined} permissions={permissions}/>}
      {selected?.key === 'collectedByOthers' && <CollectionPanel kind="byOthers" profileId={target || undefined} permissions={permissions}/>}
    </>}
  </section>;
}

export function InventoryBoxesPanel({permissions}: {permissions: Permissions}) {return <BoxesWorkspace permissions={permissions}/>;}
export function ProfileBoxesPanel({profileId, permissions}: {profileId: string; permissions: Permissions}) {
  return <BoxesWorkspace fixedProfileId={profileId} permissions={permissions}/>;
}
