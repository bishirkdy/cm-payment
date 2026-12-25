import {useMemo, useRef, useState} from 'react';
import {useAdminHandoverViewQuery, useCompleteAdminHandoverMutation, useCompleteDigitalHandoverMutation, useDigitalHandoverViewQuery, useHandoverProfilesQuery, usePermissionsQuery} from '../store';
import {errorMessage} from '../utils/errors';

const money = (paise: number) => (Number(paise || 0) / 100).toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const today = () => new Date().toISOString().slice(0, 10);
const op = (prefix: string) => (crypto.randomUUID ? `${prefix}-${crypto.randomUUID()}` : `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`);

export function HandoverPanel() {
  const {data: perms} = usePermissionsQuery();
  const canDigital = !!perms?.visible?.includes('accounts.handovers.digital') || !!perms?.visible?.includes('transactions.digitalPayment.handover');
  const canAdmin = !!perms?.visible?.includes('accounts.handovers.admin');
  const canDoneDigital = !!perms?.operable?.includes('accounts.handovers.digital.done') || !!perms?.operable?.includes('transactions.digitalPayment.handover');
  const canDoneAdmin = !!perms?.operable?.includes('accounts.handovers.admin.done');
  const [tab, setTab] = useState<'digital'|'admin'>(canDigital ? 'digital' : 'admin');
  return <section className="prof-panel"><div className="prof-subtabs-bar">
    {canDigital && <button type="button" className={`prof-subtab-btn ${tab==='digital'?'active':''}`} onClick={() => setTab('digital')}>Digital Payment Handover</button>}
    {canAdmin && <button type="button" className={`prof-subtab-btn ${tab==='admin'?'active':''}`} onClick={() => setTab('admin')}>Admin Handover</button>}
  </div>
    {(tab==='digital' ? canDigital : canAdmin) ? <HandoverSection kind={tab} canDone={tab==='digital' ? canDoneDigital : canDoneAdmin}/> : <p>No Handover section is available.</p>}
  </section>;
}

function HandoverSection({kind, canDone}: {kind:'digital'|'admin'; canDone:boolean}) {
  const [search, setSearch] = useState('');
  const [profileId, setProfileId] = useState('');
  const [date, setDate] = useState(today());
  const [status, setStatus] = useState('');
  const pendingId = useRef<string | null>(null);
  const {data: profilesData} = useHandoverProfilesQuery({kind, search});
  const digital = useDigitalHandoverViewQuery(profileId, {skip: kind !== 'digital' || !profileId});
  const admin = useAdminHandoverViewQuery(profileId, {skip: kind !== 'admin' || !profileId});
  const [completeDigital, digitalState] = useCompleteDigitalHandoverMutation();
  const [completeAdmin, adminState] = useCompleteAdminHandoverMutation();
  const data = kind === 'digital' ? digital.data : admin.data;
  const rows = data?.history ?? [];
  const pending = data?.pending ?? {cashPaise:0, bankPaise:0,totalPaise:0,status:'Balanced'};
  const selected = useMemo(() => (profilesData?.profiles ?? []).find((p:any) => p.legacyId === profileId) ?? data?.profile, [profilesData, data, profileId]);

  async function done() {
    if (!profileId) return;
    pendingId.current ??= op(kind === 'digital' ? 'handover-digital' : 'handover-admin');
    try {
      const result = kind === 'digital'
        ? await completeDigital({operationId: pendingId.current, profileId, date}).unwrap()
        : await completeAdmin({operationId: pendingId.current, profileId, date, cashPaise: pending.cashPaise, bankPaise: pending.bankPaise}).unwrap();
      pendingId.current = null;
      setStatus(result.created ? 'Handover completed.' : 'Handover already completed for this operation.');
    } catch (err) { setStatus(errorMessage(err)); }
  }

  return <div className="prof-subcontent-box">
    <div className="prof-form-grid">
      <label>Profile search<input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search Profile"/></label>
      <label>Profile<select value={profileId} onChange={e => {setProfileId(e.target.value); setStatus(''); pendingId.current=null;}}>
        <option value="">Select Profile</option>
        {(profilesData?.profiles ?? []).map((p:any) => <option key={p.legacyId} value={p.legacyId}>{p.name} ({p.legacyId})</option>)}
      </select></label>
      <label>Date<input type="date" value={date} onChange={e => setDate(e.target.value)}/></label>
    </div>
    {selected && <p><strong>{selected.name}</strong> ? {selected.legacyId ?? profileId}</p>}
    <p>Pending Cash: ?{money(pending.cashPaise)} ? Pending Bank: ?{money(pending.bankPaise)} ? Total: ?{money(pending.totalPaise)} ? Status: {pending.status ?? 'Pending'}</p>
    {canDone && <button type="button" className="prof-save-btn" disabled={!profileId || pending.totalPaise === 0 || digitalState.isLoading || adminState.isLoading} onClick={() => void done()}>Done</button>}
    {status && <p role="status">{status}</p>}
    <div className="prof-table-wrap"><table className="prof-table"><thead><tr><th>Date</th><th>Status</th><th>Cash</th><th>Bank</th><th>Total</th><th>Cashier</th><th>Reference</th></tr></thead><tbody>
      {rows.map((row:any) => <tr key={row.id}><td>{row.date}</td><td>{row.status}</td><td>{money(row.cashPaise)}</td><td>{money(row.bankPaise)}</td><td>{money(row.totalPaise)}</td><td>{row.cashierName || ''}</td><td>{row.reference || row.operationId || ''}</td></tr>)}
      {!rows.length && <tr><td colSpan={7}>No handover history.</td></tr>}
    </tbody></table></div>
  </div>;
}
