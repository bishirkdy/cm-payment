import {useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {errorMessage} from '../utils/errors';
import {todayIso} from '../utils/dates';
import {
  useAuthorizeUrgentIssueMutation, useBookIssueProfilesQuery, useBookIssueWorkbenchQuery, useCompleteBookReturnMutation,
  useCreateBookIssueMutation, useCreateBookReturnMutation, useCreateUrgentIssueMutation, useUpdateProfilePeriodsMutation,
  type BookIssueAvailableBook, type BookIssueRecord, type BookReturnRecord, type Permissions,
} from '../store';

const overdueStyle = {color: '#b91c1c', fontWeight: 600} as const;

function OverdueText({row}: {row: {overdueState: string; daysOverdue: number | null; returned?: boolean}}) {
  if (row.overdueState === 'overdue') return <span style={overdueStyle}>{row.returned ? 'Overdue return' : 'Overdue'}{row.daysOverdue != null ? ` (${row.daysOverdue} days)` : ''}</span>;
  if (row.overdueState === 'timely') return <span>Timely</span>;
  return <span>Unresolved</span>;
}

export function PeriodEditor({profileId, data, canOperate}: {profileId: string; data: unknown; canOperate: boolean}) {
  const value = data as {periods?: number[]; period?: number | null; history?: Array<{periods: number[]; period: number | null; previousPeriods: number[]; changedAt: string | null}>};
  const periods = value?.periods ?? [];
  const [selected, setSelected] = useState<number[]>(periods);
  const [message, setMessage] = useState('');
  const [save, {isLoading}] = useUpdateProfilePeriodsMutation();
  const key = periods.join(',');
  useEffect(() => {setSelected(periods);}, [key]);
  function toggle(period: number, checked: boolean) {
    setSelected(current => [...new Set([...current.filter(item => item !== period), ...(checked ? [period] : [])])].sort());
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!selected.length) {setMessage('Select Period One, Period Two, or both.'); return;}
    try {
      const result = await save({profileId, periods: selected}).unwrap();
      setMessage(result.changed ? `Saved Period configuration: ${result.periods.map(item => `Period ${item}`).join(' + ')}.` : 'Period configuration is unchanged.');
    } catch (reason) {setMessage(errorMessage(reason));}
  }
  return <div>
    <p>Current Periods: {periods.length ? periods.map(item => `Period ${item} (Group G${item})`).join(', ') : 'Not configured'}</p>
    {canOperate ? <form onSubmit={e => void submit(e)}>
      <fieldset><legend>Configure Periods</legend>
        <label><input type="checkbox" checked={selected.includes(1)} onChange={e => toggle(1, e.target.checked)}/> Period One (Group One, 40 days)</label>
        <label><input type="checkbox" checked={selected.includes(2)} onChange={e => toggle(2, e.target.checked)}/> Period Two (Group Two, 70 days)</label>
      </fieldset>
      <button type="submit" className="prof-save-btn" disabled={isLoading}>Save Periods</button>
      {message && <p role="status">{message}</p>}
    </form> : <p>Period configuration is view-only for this user.</p>}
    <h4>Period Configuration History</h4>
    <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Changed At</th><th>Previous Periods</th><th>Saved Periods</th></tr></thead><tbody>
      {(value?.history ?? []).map((entry, index) => <tr key={index}><td>{entry.changedAt ? new Date(entry.changedAt).toLocaleString() : '-'}</td>
        <td>{entry.previousPeriods?.length ? entry.previousPeriods.map(item => `Period ${item}`).join(', ') : '-'}</td>
        <td>{entry.periods?.length ? entry.periods.map(item => `Period ${item}`).join(', ') : '-'}</td></tr>)}
      {!(value?.history ?? []).length && <tr><td colSpan={3} className="legacy-empty">No Period changes recorded</td></tr>}
    </tbody></table></div>
  </div>;
}

function IssueBookPicker({books, periods, selected, onChange, disabled}: {
  books: BookIssueAvailableBook[]; periods: number[]; selected: Record<string, string>;
  onChange: (next: Record<string, string>) => void; disabled: boolean;
}) {
  const allowed = useMemo(() => [...new Set(periods.filter(item => item === 1 || item === 2))].sort(), [periods]);
  const groups = allowed.map(period => `G${period}`);
  const defaultGroup = allowed.includes(1) ? 'G1' : allowed.includes(2) ? 'G2' : '';
  const chosen = Object.keys(selected);
  function setBook(id: string, checked: boolean) {
    const next = {...selected};
    if (checked) next[id] = defaultGroup;
    else delete next[id];
    onChange(next);
  }
  return <div>
    <div className="prof-sub-toolbar"><button type="button" className="prof-new-btn" disabled={disabled || !books.length || !defaultGroup}
      onClick={() => onChange(Object.fromEntries(books.map(book => [book.legacyId, defaultGroup])))}>Select All</button>
      <button type="button" className="prof-new-btn" disabled={disabled || !chosen.length} onClick={() => onChange({})}>Clear Selection</button>
      <span>Selected: {chosen.length}</span></div>
    <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Book Number</th><th>Type</th><th>Book ID</th><th>Serial</th><th>Group</th></tr></thead><tbody>
      {books.map(book => <tr key={book.legacyId} style={selected[book.legacyId] ? undefined : undefined}>
        <td><label><input type="checkbox" checked={!!selected[book.legacyId]} disabled={disabled || !defaultGroup} onChange={e => setBook(book.legacyId, e.target.checked)}/> {book.bookNo || '-'}</label></td>
        <td>{book.type || '-'}</td><td>{book.legacyId}</td><td>{book.serial || '-'}</td>
        <td>{groups.length > 1 ? <select aria-label={`Group for book ${book.bookNo || book.legacyId}`} value={selected[book.legacyId] ?? defaultGroup} disabled={disabled || !selected[book.legacyId]}
          onChange={e => onChange({...selected, [book.legacyId]: e.target.value})}>{groups.map(group => <option key={group} value={group}>{group}</option>)}</select>
          : <span>{selected[book.legacyId] ?? defaultGroup ?? 'Configure Periods'}</span>}</td>
      </tr>)}
      {!books.length && <tr><td colSpan={5} className="legacy-empty">No available physical books</td></tr>}
    </tbody></table></div>
  </div>;
}

export function BookIssuePanel({permissions}: {permissions: Permissions}) {
  const [search, setSearch] = useState('');
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  const {data: searchData, isLoading: searching, error: searchError} = useBookIssueProfilesQuery(search, {skip: !permissions.visible.includes('inventory.bookIssues')});
  const {data: wb, isLoading, error} = useBookIssueWorkbenchQuery(selectedProfileId ?? '', {skip: !selectedProfileId});
  const [createIssue, {isLoading: issuing}] = useCreateBookIssueMutation();
  const [authorizeUrgent, {isLoading: authorizing}] = useAuthorizeUrgentIssueMutation();
  const [createUrgent, {isLoading: urgentIssuing}] = useCreateUrgentIssueMutation();
  const [createReturn, {isLoading: returning}] = useCreateBookReturnMutation();
  const [completeReturn, {isLoading: completing}] = useCompleteBookReturnMutation();

  const [message, setMessage] = useState('');
  const [errorText, setErrorText] = useState('');
  const [issueDate, setIssueDate] = useState(todayIso());
  const [normalSelected, setNormalSelected] = useState<Record<string, string>>({});
  const [urgentSelected, setUrgentSelected] = useState<Record<string, string>>({});
  const [urgentReason, setUrgentReason] = useState('');
  const [returnIssueId, setReturnIssueId] = useState('');
  const [returnSelected, setReturnSelected] = useState<string[]>([]);
  const [returnDate, setReturnDate] = useState(todayIso());
  const [pendingReturn, setPendingReturn] = useState(false);
  const [billNo, setBillNo] = useState('');
  const [billDate, setBillDate] = useState(todayIso());
  const [completionDates, setCompletionDates] = useState<Record<string, string>>({});
  const [completingId, setCompletingId] = useState<string | null>(null);
  const normalOp = useRef<{fingerprint: string; id: string} | null>(null);
  const urgentOp = useRef<{fingerprint: string; id: string} | null>(null);
  const returnOp = useRef<{fingerprint: string; id: string} | null>(null);

  useEffect(() => {
    setMessage(''); setErrorText(''); setNormalSelected({}); setUrgentSelected({}); setUrgentReason('');
    setReturnIssueId(''); setReturnSelected([]); setPendingReturn(false); setBillNo('');
    setIssueDate(todayIso()); setReturnDate(todayIso()); setBillDate(todayIso());
    normalOp.current = null; urgentOp.current = null; returnOp.current = null;
  }, [selectedProfileId]);

  const outstandingIssues = useMemo(() => (wb?.issues ?? []).filter(issue => issue.items.some(item => !item.returned && !item.pendingReturn)), [wb]);
  useEffect(() => {
    if (!selectedProfileId) return;
    if (!outstandingIssues.some(issue => issue.id === returnIssueId)) setReturnIssueId(outstandingIssues[0]?.id ?? '');
  }, [selectedProfileId, returnIssueId, outstandingIssues]);

  const chosenReturnIssue = outstandingIssues.find(issue => issue.id === returnIssueId);
  useEffect(() => {setReturnSelected([]);}, [returnIssueId]);
  function reportError(reason: unknown) {setMessage(''); setErrorText(errorMessage(reason));}
  function operationId(ref: {current: {fingerprint: string; id: string} | null}, fingerprint: string) {
    if (ref.current?.fingerprint !== fingerprint) ref.current = {fingerprint, id: crypto.randomUUID()};
    return ref.current.id;
  }

  async function submitNormal(event: FormEvent) {
    event.preventDefault();
    if (!wb || !selectedProfileId) return;
    const books = Object.entries(normalSelected).map(([bookLegacyId, group]) => ({bookLegacyId, requestedGroup: group}));
    if (!books.length) {setErrorText('Select at least one physical book.'); return;}
    const fingerprint = JSON.stringify({profileId: selectedProfileId, issueDate, books});
    try {
      await createIssue({operationId: operationId(normalOp, fingerprint), profileId: selectedProfileId, issueDate, books}).unwrap();
      normalOp.current = null; setNormalSelected({}); setErrorText(''); setMessage('Normal Book Issue saved. Issue snapshots and deadlines were recorded.');
    } catch (reason) {reportError(reason);}
  }

  async function authorize() {
    if (!wb || !selectedProfileId) return;
    try {
      const result = await authorizeUrgent({profileId: selectedProfileId}).unwrap();
      setErrorText(''); setMessage(result.existing ? (result.authorization.usedAt ? 'Today’s Urgent authorization was already used.' : 'This Profile is already authorized for Urgent Issue today.') : 'Urgent Issue authorized for today. It will be consumed only after a successful Urgent Issue.');
    } catch (reason) {reportError(reason);}
  }

  async function submitUrgent(event: FormEvent) {
    event.preventDefault();
    if (!wb || !selectedProfileId) return;
    if (!urgentReason.trim()) {setErrorText('Record an Urgent Issue reason.'); return;}
    const books = Object.entries(urgentSelected).map(([bookLegacyId, group]) => ({bookLegacyId, requestedGroup: group}));
    if (!books.length) {setErrorText('Select at least one physical book for Urgent Issue.'); return;}
    const date = todayIso();
    const fingerprint = JSON.stringify({profileId: selectedProfileId, issueDate: date, books, urgentReason: urgentReason.trim()});
    try {
      await createUrgent({operationId: operationId(urgentOp, fingerprint), profileId: selectedProfileId, issueDate: date, books, urgentReason: urgentReason.trim()}).unwrap();
      urgentOp.current = null; setUrgentSelected({}); setUrgentReason(''); setErrorText('');
      setMessage('Urgent Book Issue saved separately. Previous outstanding records and deadlines were preserved.');
    } catch (reason) {reportError(reason);}
  }

  async function submitReturn(event: FormEvent) {
    event.preventDefault();
    if (!wb || !selectedProfileId || !returnIssueId) {setErrorText('Select an Issue record with outstanding books.'); return;}
    if (!returnSelected.length) {setErrorText('Select at least one book to return.'); return;}
    const payload = {profileId: selectedProfileId, issueId: returnIssueId, itemKeys: [...returnSelected].sort(), date: returnDate,
      pending: pendingReturn, billNo: billNo.trim() || undefined, billDate: pendingReturn ? billDate : undefined};
    const fingerprint = JSON.stringify(payload);
    try {
      await createReturn({operationId: operationId(returnOp, fingerprint), ...payload}).unwrap();
      returnOp.current = null; setReturnSelected([]); setBillNo(''); setErrorText('');
      setMessage(pendingReturn ? 'Pending Bill and Return saved. Stock and normal Issue eligibility remain unchanged until completion.' : 'Book Return completed. Physical stock and Issue eligibility were updated.');
    } catch (reason) {reportError(reason);}
  }

  async function finishPending(entry: BookReturnRecord) {
    const completionDate = completionDates[entry.id] || todayIso();
    setCompletingId(entry.id);
    try {
      await completeReturn({returnId: entry.id, operationId: crypto.randomUUID(), completionDate}).unwrap();
      setErrorText(''); setMessage(`Pending Bill ${entry.billNo || entry.id} completed on ${completionDate}. Book Return date, stock and eligibility were updated.`);
    } catch (reason) {reportError(reason);} finally {setCompletingId(null);}
  }

  if (!permissions.visible.includes('inventory.bookIssues') && !permissions.visible.some(node => node.startsWith('inventory.bookIssues.'))) {
    return <section className="prof-panel"><p role="alert">Book Issue and Return access is not configured for this Department.</p></section>;
  }

  return <section className="prof-panel">
    <div className="prof-top-bar"><strong>Book Issue and Return</strong></div>
    <div className="prof-subcontent-box">
      <div className="prof-subtoolbar"><strong>Select Field Executive, PRO, or Office Profile (Admin for Office)</strong></div>
      <div className="prof-search-row"><input className="prof-search-input" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search Profile name, mobile or ID..." aria-label="Search Book Issue Profile"/></div>
      {searching && <p role="status">Searching Profiles...</p>}{searchError && <p role="alert">{errorMessage(searchError)}</p>}
      <div className="prof-all-grid">{(searchData?.profiles ?? []).map(profile => <button type="button" key={profile.id} className="prof-mini-card"
        onClick={() => {setSelectedProfileId(profile.id); setMessage(''); setErrorText('');}}>
        <div className="prof-mini-name">{profile.name}</div>
        <div className="prof-mini-mob">{profile.mobile} | {profile.department?.name || 'No Department'} | {profile.status}</div>
        <div className="prof-mini-mob">{profile.applicable ? `Outstanding: ${profile.outstandingCount} | Periods: ${profile.periods.join(', ') || 'None'}` : 'Part 03 rules not applicable'}</div>
      </button>)}</div>
    </div>

    {selectedProfileId && <div className="prof-subcontent-box">
      {isLoading && <p role="status">Loading Book Issue workspace...</p>}
      {error && <p role="alert">{errorMessage(error)}</p>}
      {errorText && <p role="alert">{errorText}</p>}{message && <p role="status">{message}</p>}
      {wb && <>
        <h2>{wb.profile.name}</h2>
        <p className="prof-mini-mob">Mobile: {wb.profile.mobile} | Status: {wb.profile.status} | Department: {wb.department?.name ?? 'Not mapped'} ({wb.department?.category ?? 'Unknown'}) | Periods: {wb.periods.length ? wb.periods.map(item => `Period ${item}`).join(', ') : 'Not configured'}</p>
        {!wb.applicable && <p role="alert">Physical Book Issue applies to Field Executive and PRO Profiles, and to Office Profiles only when issued by an authorized Admin.</p>}

        <section>
          <h3>Normal Book Issue Eligibility</h3>
          {wb.eligibility.blocked ? <p role="alert" style={overdueStyle}>{wb.eligibility.reason}</p> : wb.applicable
            ? <p style={{color: '#166534'}}>Eligible: no outstanding physical books. {wb.periods.length ? `Available Groups: ${wb.periods.map(item => `G${item}`).join(', ')}.` : 'Configure at least one Period before Issue.'}</p>
            : <p>{wb.eligibility.reason}</p>}
          <h3>Outstanding Physical Books</h3>
          <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Issue</th><th>Issue Date</th><th>Kind</th><th>Book Number</th><th>Type</th><th>Serial</th><th>Group</th><th>Period</th><th>Deadline</th><th>Status</th></tr></thead><tbody>
            {wb.eligibility.outstanding.map(book => <tr key={`${book.issueId}:${book.itemKey}`}>
              <td>{book.issueLegacyId || book.issueId}{book.source === 'Physical Book' ? ' (Physical stock)' : ''}</td><td>{book.issueDate || '-'}</td><td>{book.issueKind}</td>
              <td>{book.number || '-'}</td><td>{book.type || '-'}</td><td>{book.serial || '-'}</td><td>{book.group || '-'}</td><td>{book.period ?? '-'}</td>
              <td>{book.deadlineDate || 'Unresolved'}</td><td>{book.deadlineDate && book.deadlineDate < wb.asOf ? <span style={overdueStyle}>Overdue</span> : 'Outstanding'}</td>
            </tr>)}
            {!wb.eligibility.outstanding.length && <tr><td colSpan={10} className="legacy-empty">No outstanding physical books</td></tr>}
          </tbody></table></div>
        </section>

        {wb.permissions?.issue && <section>
          <h3>Normal Book Issue</h3>
          {!wb.eligibility.normalIssueAllowed && <p role="alert">{wb.eligibility.reason || 'Normal Book Issue is not currently available.'}</p>}
          <form onSubmit={e => void submitNormal(e)}>
            <div className="prof-form-grid"><label className="prof-field">Issue Date<input type="date" value={issueDate} onChange={e => setIssueDate(e.target.value)} required/></label></div>
            <IssueBookPicker books={wb.availableBooks} periods={wb.periods} selected={normalSelected} onChange={setNormalSelected} disabled={!wb.eligibility.normalIssueAllowed || issuing}/>
            <button type="submit" className="prof-save-btn" disabled={!wb.eligibility.normalIssueAllowed || issuing || !Object.keys(normalSelected).length}>Confirm Normal Book Issue</button>
          </form>
        </section>}

        {wb.permissions?.urgent && <section>
          <h3>Urgent Book Issue (Admin)</h3>
          <p>Urgent Issue is an explicit exception to the complete-return requirement. One authorization per Profile per day; consumed only after successful Issue.</p>
          <p>Today: {wb.urgent.date} | {wb.urgent.usedAt ? <strong style={overdueStyle}>Authorization used today</strong> : wb.urgent.authorizedAt ? <strong>Authorized today, not yet used</strong> : 'Not authorized today'}</p>
          <button type="button" className="prof-new-btn" disabled={authorizing || !!wb.urgent.usedAt || !wb.applicable || wb.profile.status === 'Archive'} onClick={() => void authorize()}>Authorize Urgent Issue Today</button>
          <form onSubmit={e => void submitUrgent(e)}>
            <div className="prof-form-grid"><label className="prof-field">Urgent Issue Reason *<input value={urgentReason} onChange={e => setUrgentReason(e.target.value)} required maxLength={500}/></label></div>
            <IssueBookPicker books={wb.availableBooks} periods={wb.periods} selected={urgentSelected} onChange={setUrgentSelected} disabled={urgentIssuing || !wb.urgent.authorizedAt || !!wb.urgent.usedAt}/>
            <button type="submit" className="prof-save-btn" disabled={urgentIssuing || !wb.urgent.authorizedAt || !!wb.urgent.usedAt || !wb.applicable || !urgentReason.trim() || !Object.keys(urgentSelected).length}>Confirm Urgent Book Issue</button>
          </form>
        </section>}

        {wb.permissions?.return && <>
          <section>
            <h3>Book Return / Field Bill</h3>
            <p>Returns use the original Issue snapshot for Group, Period, Issue Date and deadline. Pending Bills preserve entered information and do not restore normal Issue eligibility until completed.</p>
            <form onSubmit={e => void submitReturn(e)}>
              <div className="prof-form-grid">
                <label className="prof-field">Issue Record<select value={returnIssueId} onChange={e => setReturnIssueId(e.target.value)} required>
                  <option value="">Select Issue</option>{outstandingIssues.map(issue => <option key={issue.id} value={issue.id}>{issue.legacyId || issue.id} | {issue.issueKind} | {issue.issueDate} | Outstanding {issue.items.filter(item => !item.returned && !item.pendingReturn).length}</option>)}
                </select></label>
                <label className="prof-field">Return Date<input type="date" value={returnDate} onChange={e => setReturnDate(e.target.value)} required/></label>
                <label className="prof-field">Bill No<input value={billNo} onChange={e => setBillNo(e.target.value)} maxLength={60} placeholder="Auto-generated if blank"/></label>
                {pendingReturn && <label className="prof-field">Pending Bill Date<input type="date" value={billDate} onChange={e => setBillDate(e.target.value)} required/></label>}
                <label><input type="checkbox" checked={pendingReturn} onChange={e => setPendingReturn(e.target.checked)}/> Save as Pending Bill (do not update stock yet)</label>
              </div>
              {chosenReturnIssue ? <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Return</th><th>Book Number</th><th>Type</th><th>Serial</th><th>Group</th><th>Period</th><th>Issue Date</th><th>Deadline</th><th>Status</th></tr></thead><tbody>
                {chosenReturnIssue.items.map(item => <tr key={item.itemKey}>
                  <td><input type="checkbox" aria-label={`Return book ${item.number}`} disabled={item.returned || item.pendingReturn}
                    checked={returnSelected.includes(item.itemKey)} onChange={e => setReturnSelected(current => e.target.checked ? [...current, item.itemKey] : current.filter(key => key !== item.itemKey))}/></td>
                  <td>{item.number || '-'}</td><td>{item.type || '-'}</td><td>{item.serial || '-'}</td><td>{item.group || '-'}</td><td>{item.period ?? 'Unresolved'}</td>
                  <td>{chosenReturnIssue.issueDate}</td><td>{item.deadlineDate || 'Unresolved'}</td>
                  <td>{item.returned ? <><span>Returned {item.returnDate ?? ''}</span> {item.overdueState === 'overdue' && <span style={overdueStyle}>Overdue return</span>}</>
                    : item.pendingReturn ? 'Pending Bill' : item.overdue ? <span style={overdueStyle}>Overdue</span> : 'Outstanding'}</td>
                </tr>)}
              </tbody></table></div> : <p>No outstanding Issue records are available for Return.</p>}
              <button type="submit" className="prof-save-btn" disabled={returning || !returnIssueId || !returnSelected.length}>{pendingReturn ? 'Save Pending Bill and Return' : 'Complete Book Return'}</button>
            </form>
          </section>

          <section>
            <h3>Pending Bills / Pending Returns</h3>
            {(wb.pendingReturns ?? []).map(entry => <div className="prof-subcontent-box" key={entry.id}>
              <strong>{entry.billNo || entry.id}</strong> | Issue {entry.issueLegacyId || entry.issueId} | Entered Return Date {entry.date} | Bill Date {entry.billDate} | Status {entry.status}
              <ul>{entry.items.map(item => <li key={item.itemKey}>{item.number || item.bookLegacyId} {item.type} G{item.group ?? '-'} / Period {item.period ?? 'Unresolved'} / Deadline {item.deadlineDate ?? 'Unresolved'}</li>)}</ul>
              <label className="prof-field">Completion Date<input type="date" value={completionDates[entry.id] ?? todayIso()} onChange={e => setCompletionDates(current => ({...current, [entry.id]: e.target.value}))}/></label>
              <button type="button" className="prof-save-btn" disabled={completing && completingId === entry.id} onClick={() => void finishPending(entry)}>Complete Pending Bill</button>
            </div>)}
            {!wb.pendingReturns.length && <p>No Pending Bills or Pending Returns for this Profile.</p>}
          </section>
        </>}

        <section>
          <h3>Book Issue History</h3>
          <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Issue ID</th><th>Issue Date</th><th>Kind</th><th>Reason</th><th>Status</th><th>Book</th><th>Type</th><th>Serial</th><th>Group</th><th>Period</th><th>Deadline</th><th>Returned</th><th>Overdue Status</th></tr></thead><tbody>
            {wb.issues.flatMap((issue: BookIssueRecord) => issue.items.map(item => <tr key={`${issue.id}:${item.itemKey}`}>
              <td>{issue.legacyId || issue.id}</td><td>{issue.issueDate}</td><td>{issue.issueKind}</td><td>{issue.urgentReason || '-'}</td><td>{issue.status}</td>
              <td>{item.number || '-'}</td><td>{item.type || '-'}</td><td>{item.serial || '-'}</td><td>{item.group || '-'}</td><td>{item.period ?? 'Unresolved'}</td>
              <td>{item.deadlineDate || 'Unresolved'}</td><td>{item.returned ? item.returnDate ?? 'Yes' : item.pendingReturn ? 'Pending' : 'No'}</td>
              <td><OverdueText row={item}/></td>
            </tr>))}
            {!wb.issues.length && <tr><td colSpan={13} className="legacy-empty">No Book Issue records</td></tr>}
          </tbody></table></div>
        </section>

        <section>
          <h3>Book Return History</h3>
          <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Return ID</th><th>Status</th><th>Bill No</th><th>Bill Date</th><th>Return Date</th><th>Completion Date</th><th>Issue</th><th>Books</th></tr></thead><tbody>
            {wb.returns.map((entry: BookReturnRecord) => <tr key={entry.id}>
              <td>{entry.id}</td><td>{entry.status}</td><td>{entry.billNo || '-'}</td><td>{entry.billDate}</td><td>{entry.date}</td><td>{entry.completionDate || '-'}</td><td>{entry.issueLegacyId || entry.issueId}</td>
              <td>{entry.items.map(item => `${item.number || item.bookLegacyId} (G${item.group ?? '-'}${item.overdueState === 'overdue' ? ', overdue' : ''})`).join('; ')}</td>
            </tr>)}
            {!wb.returns.length && <tr><td colSpan={8} className="legacy-empty">No Book Return records</td></tr>}
          </tbody></table></div>
        </section>
      </>}
    </div>}
  </section>;
}
