import {useEffect, useRef, useState, type ChangeEvent, type FormEvent} from 'react';
import {errorMessage} from '../utils/errors';
import {todayIso} from '../utils/dates';
import {useCreateNonFieldBillMutation, useDeleteNonFieldDraftMutation, useNonFieldProfilesQuery, useNonFieldWorkbenchQuery, useReturnNonCollectedBooksMutation, useSaveNonFieldDraftMutation} from '../store';
import {
  useAttachPermissionLetterMutation, useCalculateFieldBillMutation, useCompleteFieldBillMutation, useDonePermissionLetterMutation,
  useFieldBillDetailQuery, useFinanceConfigQuery, useFinanceReportsQuery, useFinanceWorkbenchQuery, useLazyPermissionLetterAttachmentQuery,
  useReviseFieldBillDateMutation, useSaveFieldBillDraftMutation, useUpdateFinanceConfigMutation, useUpdateFinanceThresholdsMutation,
  type FinanceCalculation, type FinanceCalculationOptions, type FinanceConfigResponse, type FinanceGroupResult,
  type FinanceWorkbench, type PermissionLetterRecord, type Permissions,
} from '../store';

const overdueStyle = {color: '#b91c1c', fontWeight: 600} as const;
const money = (paise: number | null | undefined) => (paise == null ? '-' : (Number(paise) / 100).toLocaleString('en-IN', {minimumFractionDigits: 0, maximumFractionDigits: 2}));
const shortPercent = (bps: number) => `${Number((bps / 100).toFixed(2))}%`;
const toPaise = (value: string, label: string) => {
  const normalized = value.replace(/,/g, '').trim();
  const number = Number(normalized);
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized) || !Number.isSafeInteger(Math.round(number * 100))) throw Error(`${label} must be a non-negative amount with at most two decimal places.`);
  return Math.round(number * 100);
};
const optionalPaise = (value: string, label: string) => value.trim() === '' ? undefined : toPaise(value, label);
const paiseInput = (paise: number) => (paise / 100).toString();
const isApplicable = (config: FinanceConfigResponse, group: string) => config.periods.includes(group === 'G2' ? 2 : 1);

function FinanceSettings({profileId, profileName, config}: {profileId: string; profileName: string; config: FinanceConfigResponse}) {
  const [oneCommission, setOneCommission] = useState(config.percentages.generalCommissionOne);
  const [twoCommission, setTwoCommission] = useState(config.percentages.generalCommissionTwo);
  const [oneAllowance, setOneAllowance] = useState(config.percentages.generalAllowanceOne);
  const [twoAllowance, setTwoAllowance] = useState(config.percentages.generalAllowanceTwo);
  const [specials, setSpecials] = useState<Array<{specialId?: string; name: string; group: string; percent: string}>>([]);
  const [save, {isLoading}] = useUpdateFinanceConfigMutation();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const key = `${profileId}:${config.version}:${config.percentages.generalCommissionOne}:${config.percentages.generalCommissionTwo}:${config.percentages.generalAllowanceOne}:${config.percentages.generalAllowanceTwo}`;
  useEffect(() => {
    setOneCommission(config.percentages.generalCommissionOne);
    setTwoCommission(config.percentages.generalCommissionTwo);
    setOneAllowance(config.percentages.generalAllowanceOne);
    setTwoAllowance(config.percentages.generalAllowanceTwo);
    setSpecials(config.config.specialCommissions.map(item => ({specialId: item.specialId, name: item.name, group: item.group, percent: item.percent ?? String(item.percentBps / 100)})));
  }, [key, config]);
  const canGeneral = config.permissions.editGeneralCommission;
  const canAllowance = config.permissions.editAllowance;
  const canSpecial = config.permissions.editSpecialCommission;
  const groupOptions = config.periods.map(period => period === 1 ? 'G1' : 'G2');
  function updateSpecial(index: number, change: Partial<{name: string; group: string; percent: string}>) {
    setSpecials(current => current.map((item, position) => position === index ? {...item, ...change} : item));
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    const payload: Record<string, unknown> = {operationId: crypto.randomUUID()};
    if (canGeneral) {
      if (config.periods.includes(1)) payload.generalCommissionOne = oneCommission;
      if (config.periods.includes(2)) payload.generalCommissionTwo = twoCommission;
    }
    if (canAllowance) {
      if (config.periods.includes(1)) payload.generalAllowanceOne = oneAllowance;
      if (config.periods.includes(2)) payload.generalAllowanceTwo = twoAllowance;
    }
    if (canSpecial) payload.specialCommissions = specials.map(item => ({
      specialId: item.specialId || undefined, name: item.name,
      group: groupOptions.length > 1 ? item.group : undefined, percent: item.percent,
    }));
    if (!canGeneral && !canAllowance && !canSpecial) {setError('Finance settings are view-only for this user.'); return;}
    try {
      const result = await save({profileId, ...(payload as {operationId: string})}).unwrap();
      setError(''); setMessage(result.changed ? 'Finance settings saved with a new configuration version.' : 'Finance settings are unchanged.');
    } catch (reason) {setMessage(''); setError(errorMessage(reason));}
  }
  return <div className="prof-subcontent-box">
    <h3>Finance Settings for {profileName}</h3>
    <p>Configured Periods: {config.periods.length ? config.periods.map(period => `Period ${period} (Group G${period})`).join(', ') : 'None'} | Version {config.version}</p>
    <form onSubmit={e => void submit(e)}>
      <fieldset><legend>General Commission</legend>
        <div className="prof-form-grid">
          {config.periods.includes(1) && <div className="prof-field"><label htmlFor="financeCommissionOne">General Commission One (%)</label>
            <input id="financeCommissionOne" value={oneCommission} disabled={!canGeneral} onChange={e => setOneCommission(e.target.value)} inputMode="decimal"/></div>}
          {config.periods.includes(2) && <div className="prof-field"><label htmlFor="financeCommissionTwo">General Commission Two (%)</label>
            <input id="financeCommissionTwo" value={twoCommission} disabled={!canGeneral} onChange={e => setTwoCommission(e.target.value)} inputMode="decimal"/></div>}
        </div>
      </fieldset>
      <fieldset><legend>General Allowance</legend>
        <div className="prof-form-grid">
          {config.periods.includes(1) && <div className="prof-field"><label htmlFor="financeAllowanceOne">General Allowance One (%)</label>
            <input id="financeAllowanceOne" value={oneAllowance} disabled={!canAllowance} onChange={e => setOneAllowance(e.target.value)} inputMode="decimal"/></div>}
          {config.periods.includes(2) && <div className="prof-field"><label htmlFor="financeAllowanceTwo">General Allowance Two (%)</label>
            <input id="financeAllowanceTwo" value={twoAllowance} disabled={!canAllowance} onChange={e => setTwoAllowance(e.target.value)} inputMode="decimal"/></div>}
        </div>
      </fieldset>
      <fieldset><legend>Special Commissions</legend>
        {specials.map((item, index) => <div key={index} className="prof-form-grid">
          <div className="prof-field"><label htmlFor={`specialName${index}`}>Special Commission Name</label>
            <input id={`specialName${index}`} value={item.name} disabled={!canSpecial} onChange={e => updateSpecial(index, {name: e.target.value})}/></div>
          <div className="prof-field"><label htmlFor={`specialPercent${index}`}>Special Commission {index + 1} (%)</label>
            <input id={`specialPercent${index}`} value={item.percent} disabled={!canSpecial} onChange={e => updateSpecial(index, {percent: e.target.value})} inputMode="decimal"/></div>
          <div className="prof-field"><label htmlFor={`specialGroup${index}`}>Special Commission Group</label>
            {groupOptions.length > 1 ? <select id={`specialGroup${index}`} value={item.group} disabled={!canSpecial} onChange={e => updateSpecial(index, {group: e.target.value})}>
              {groupOptions.map(group => <option key={group} value={group}>{group}</option>)}</select>
              : <input id={`specialGroup${index}`} value={groupOptions[0] ?? ''} readOnly/>}</div>
          {canSpecial && <button type="button" onClick={() => setSpecials(current => current.filter((_, position) => position !== index))}>Remove Special Commission</button>}
        </div>)}
        {!specials.length && <p>No Special Commissions configured.</p>}
        {canSpecial && <button type="button" onClick={() => setSpecials(current => [...current, {name: '', group: groupOptions[0] ?? 'G1', percent: '0'}])}>Add Special Commission</button>}
      </fieldset>
      <button type="submit" className="prof-save-btn" disabled={isLoading}>Save Finance Settings</button>
      {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
    </form>
    <h4>Finance Configuration History</h4>
    <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Version</th><th>Changed At</th><th>Operation</th></tr></thead><tbody>
      {(config.history ?? []).map((entry, index) => <tr key={index}><td>{entry.version ?? '-'}</td><td>{entry.changedAt ? new Date(entry.changedAt).toLocaleString() : '-'}</td><td>{entry.operationId ?? '-'}</td></tr>)}
      {!config.history?.length && <tr><td colSpan={3} className="legacy-empty">No Finance configuration changes recorded</td></tr>}
    </tbody></table></div>
  </div>;
}

export function ProfileSalaryFinance({profileId, profileName}: {profileId: string; profileName: string}) {
  const {data, isLoading, error} = useFinanceConfigQuery(profileId);
  if (isLoading) return <p role="status">Loading Salary Commission and Allowance settings...</p>;
  if (error) return <p role="alert">{errorMessage(error)}</p>;
  return data ? <FinanceSettings profileId={profileId} profileName={profileName} config={data}/> : null;
}

function ThresholdSettings({wb}: {wb: FinanceWorkbench}) {
  const thresholds = wb.thresholds;
  const [values, setValues] = useState<Record<string, string>>({});
  const [save, {isLoading}] = useUpdateFinanceThresholdsMutation();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const key = `${thresholds.version}:${thresholds.thresholds.c1Paise}:${thresholds.thresholds.c2Paise}:${thresholds.thresholds.c3Paise}:${thresholds.thresholds.c4Paise}:${thresholds.thresholds.c5Paise}`;
  useEffect(() => {
    setValues(Object.fromEntries(Object.entries(thresholds.thresholds).map(([name, value]) => [name, String(value)])));
  }, [key, thresholds]);
  const editable = wb.permissions.configureThresholds;
  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed: Record<string, number> = {};
    for (const name of ['c1Paise', 'c2Paise', 'c3Paise', 'c4Paise', 'c5Paise']) {
      const value = Number(values[name]);
      if (!Number.isSafeInteger(value) || value < 0) {setError('Category thresholds must be non-negative integer paise.'); return;}
      parsed[name] = value;
    }
    try {
      await save({operationId: crypto.randomUUID(), c1Paise: parsed.c1Paise, c2Paise: parsed.c2Paise, c3Paise: parsed.c3Paise, c4Paise: parsed.c4Paise, c5Paise: parsed.c5Paise}).unwrap();
      setError(''); setMessage('Category thresholds saved as a new version.');
    } catch (reason) {setMessage(''); setError(errorMessage(reason));}
  }
  return <div className="prof-subcontent-box">
    <h3>Category Thresholds</h3>
    <form onSubmit={e => void submit(e)}>
      <div className="prof-form-grid">{['c1Paise', 'c2Paise', 'c3Paise', 'c4Paise', 'c5Paise'].map((name, index) => <div className="prof-field" key={name}>
        <label htmlFor={`threshold${index + 1}`}>C{index + 1} Threshold (paise)</label>
        <input id={`threshold${index + 1}`} value={values[name] ?? ''} disabled={!editable} onChange={e => setValues(current => ({...current, [name]: e.target.value}))} inputMode="numeric"/>
        <small>Money value: {thresholds.display?.[name] ?? '-'}</small></div>)}</div>
      {editable && <button type="submit" className="prof-save-btn" disabled={isLoading}>Save Category Thresholds</button>}
      {!editable && <p>Threshold configuration is view-only for this user.</p>}
      {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
    </form>
  </div>;
}

function GroupCalculationRow({group}: {group: FinanceGroupResult}) {
  const overdue = group.deductionReasons.filter(item => item.code === 'overdue');
  const manualZero = group.deductionReasons.filter(item => item.code === 'manualZero');
  const debt = group.deductionReasons.filter(item => item.code === 'debt');
  return <tr>
    <td>{group.group === 'G1' ? 'General One' : 'General Two'} ({group.group}){!group.active ? ' (Inactive)' : ''}</td>
    <td>{money(group.collectionPaise)}</td><td>{shortPercent(group.generalCommissionPercentBps)}</td><td>{money(group.generalCommissionPaise)}</td>
    <td>{money(group.netAfterCommissionPaise)}</td><td>{shortPercent(group.generalAllowancePercentBps)}</td><td>{money(group.calculatedAllowancePaise)}</td>
    <td>{overdue.length ? <span style={overdueStyle}>{money(group.overdueWithheldPaise)}</span> : money(group.overdueWithheldPaise)}</td>
    <td>{money(group.manualZeroWithheldPaise)}</td><td>{money(group.debtWithheldPaise)}</td><td>{money(group.allowancePaise)}</td>
    <td>{money(group.netAfterAllowancePaise)}</td>
    <td><span>{group.category.category}</span><div>{group.category.reason}</div>
      {overdue.map((item, index) => <div key={`o${index}`} style={overdueStyle}>{item.reason}</div>)}
      {manualZero.map((item, index) => <div key={`m${index}`}>{item.reason}</div>)}
      {debt.map((item, index) => <div key={`d${index}`}>{item.reason}</div>)}</td>
  </tr>;
}

function FieldBillEditor({profileId, billId, permissions}: {profileId: string; billId: string; permissions: FinanceWorkbench['permissions']}) {
  const {data: detail, isLoading, error} = useFieldBillDetailQuery({profileId, billId});
  const [calculate, {isLoading: calculating}] = useCalculateFieldBillMutation();
  const [saveDraft, {isLoading: savingDraft}] = useSaveFieldBillDraftMutation();
  const [complete, {isLoading: completing}] = useCompleteFieldBillMutation();
  const [revise, {isLoading: revising}] = useReviseFieldBillDateMutation();
  const [lineAmounts, setLineAmounts] = useState<Record<string, string>>({});
  const [specialAmounts, setSpecialAmounts] = useState<Record<string, string>>({});
  const [billDate, setBillDate] = useState(todayIso());
  const [manualCash, setManualCash] = useState('');
  const [bankAmount, setBankAmount] = useState('');
  const [previousAdvance, setPreviousAdvance] = useState('');
  const [previousBalance, setPreviousBalance] = useState('');
  const [manualZero, setManualZero] = useState<Record<string, {enabled: boolean; reason: string}>>({G1: {enabled: false, reason: ''}, G2: {enabled: false, reason: ''}});
  const [preview, setPreview] = useState<{calculation: FinanceCalculation; input: Record<string, unknown>} | null>(null);
  const [message, setMessage] = useState('');
  const [errorText, setErrorText] = useState('');
  const pendingComplete = useRef<{fingerprint: string; operationId: string} | null>(null);
  const pendingRevision = useRef<{fingerprint: string; operationId: string} | null>(null);
  const detailKey = detail ? `${detail.bill.id}:${detail.financial?.id ?? ''}:${detail.financial?.currentVersion ?? ''}` : '';
  useEffect(() => {
    if (!detail) return;
    const storedLines = Array.isArray(detail.storedInput?.lines) ? detail.storedInput.lines as Array<{itemKey: string; collectionPaise: number}> : [];
    const savedAmounts = new Map(storedLines.map(line => [line.itemKey, line.collectionPaise]));
    setLineAmounts(Object.fromEntries(detail.lines.map(line => [line.itemKey, paiseInput(savedAmounts.get(line.itemKey) ?? line.collectionPaise)])));
    const storedSpecial = detail.storedInput?.specialCollections;
    const storedSpecials = Array.isArray(storedSpecial) ? storedSpecial as Array<{specialId?: string; collectionPaise?: number}> : [];
    setSpecialAmounts(Object.fromEntries(storedSpecials.filter(item => item.specialId).map(item => [String(item.specialId), paiseInput(Number(item.collectionPaise ?? 0))])));
    const legacyDate = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(detail.bill.date);
    setBillDate(detail.bill.dateIso ?? detail.financial?.billDate ?? (legacyDate ? `${legacyDate[3]}-${legacyDate[2]}-${legacyDate[1]}` : todayIso()));
    const storedCash = detail.storedInput?.manualCashReceiptPaise;
    setManualCash(typeof storedCash === 'number' ? paiseInput(storedCash) : '');
    setBankAmount(typeof detail.storedInput?.bankPaise === 'number' ? paiseInput(Number(detail.storedInput.bankPaise)) : '');
    setPreviousAdvance(typeof detail.storedInput?.previousAdvancePaise === 'number' ? paiseInput(Number(detail.storedInput.previousAdvancePaise)) : '');
    setPreviousBalance(typeof detail.storedInput?.previousBalancePaise === 'number' ? paiseInput(Number(detail.storedInput.previousBalancePaise)) : '');
    const storedZero = (detail.storedInput?.manualZero ?? {}) as Record<string, {enabled?: boolean; reason?: string}>;
    setManualZero({G1: {enabled: !!storedZero.G1?.enabled, reason: storedZero.G1?.reason ?? ''}, G2: {enabled: !!storedZero.G2?.enabled, reason: storedZero.G2?.reason ?? ''}});
    setPreview(null);
  }, [detailKey]);
  const configuredSpecials = detail?.config.config.specialCommissions ?? [];
  const calculation = preview?.calculation ?? detail?.financial?.calculation ?? null;
  const billDateError = detail?.lines.some(line => line.deadlineDate && billDate > line.deadlineDate);
  function financialInputChanged() {setManualCash(''); setPreview(null);}
  function buildOptions(): FinanceCalculationOptions {
    if (!detail) throw Error('Field Bill details are unavailable.');
    if (!billDate) throw Error('Choose a valid Bill Date.');
    const lineOptions = detail.lines.map(line => ({itemKey: line.itemKey, collectionPaise: toPaise(lineAmounts[line.itemKey] ?? '', `Collection for book ${line.number || line.itemKey}`)}));
    const specialCollections = configuredSpecials.flatMap(item => {
      const value = specialAmounts[item.specialId];
      if (value === undefined || value.trim() === '') return [];
      const collectionPaise = toPaise(value, `${item.name} Collection`);
      if (collectionPaise === 0) return [];
      return [{specialId: item.specialId, group: item.group, collectionPaise}];
    });
    const zero: NonNullable<FinanceCalculationOptions['manualZero']> = {};
    for (const group of ['G1', 'G2'] as const) {
      if (isApplicable(detail.config, group)) zero[group] = {enabled: manualZero[group]?.enabled ?? false, reason: manualZero[group]?.reason ?? ''};
    }
    const options: FinanceCalculationOptions = {billDate, lineAmounts: lineOptions, specialCollections};
    const cash = optionalPaise(manualCash, 'Manual Cash Receipt');
    if (cash !== undefined) options.manualCashReceiptPaise = cash;
    const bank = optionalPaise(bankAmount, 'Bank Amount');
    if (bank !== undefined) options.bankPaise = bank;
    const advance = optionalPaise(previousAdvance, 'Advance Due');
    if (advance !== undefined) options.previousAdvancePaise = advance;
    const balance = optionalPaise(previousBalance, 'Previous Balance Due');
    if (balance !== undefined) options.previousBalancePaise = balance;
    if (Object.keys(zero).length) options.manualZero = zero;
    return options;
  }
  async function recalculate() {
    try {
      const options = buildOptions();
      const result = await calculate({profileId, billId, ...options}).unwrap();
      setPreview({calculation: result.calculation, input: result.input}); setErrorText(''); setMessage('Field Bill recalculated. Review the Commission, Allowance and summary before confirmation.');
    } catch (reason) {setMessage(''); setErrorText(errorMessage(reason));}
  }
  async function draft() {
    try {
      const result = await saveDraft({profileId, billId, operationId: crypto.randomUUID(), ...buildOptions()}).unwrap();
      setPreview(null); setErrorText(''); setMessage(`Field Bill Draft saved (${result.financial.status}, version ${result.financial.currentVersion}).`);
    } catch (reason) {setMessage(''); setErrorText(errorMessage(reason));}
  }
  async function confirm() {
    try {
      const options = buildOptions();
      const fingerprint = JSON.stringify(options);
      if (pendingComplete.current?.fingerprint !== fingerprint) pendingComplete.current = {fingerprint, operationId: crypto.randomUUID()};
      const result = await complete({profileId, billId, operationId: pendingComplete.current.operationId, ...options}).unwrap();
      pendingComplete.current = null;
      setPreview(null); setErrorText(''); setMessage(`Field Bill completed and financial history preserved (version ${result.financial.currentVersion}).`);
    } catch (reason) {setMessage(''); setErrorText(errorMessage(reason));}
  }
  async function reviseDate() {
    try {
      const options = buildOptions();
      // A Bill Date correction must recalculate without carrying forward Manual Cash.
      delete options.manualCashReceiptPaise;
      const fingerprint = JSON.stringify(options);
      if (pendingRevision.current?.fingerprint !== fingerprint) pendingRevision.current = {fingerprint, operationId: crypto.randomUUID()};
      const result = await revise({profileId, billId, operationId: pendingRevision.current.operationId, ...options, billDate}).unwrap();
      pendingRevision.current = null;
      setPreview(null); setErrorText(''); setMessage(result.changed ? `Bill Date revised to ${result.financial.billDate}; a new history version was appended.` : 'This Bill Date revision was already recorded.');
    } catch (reason) {setMessage(''); setErrorText(errorMessage(reason));}
  }
  if (isLoading) return <p role="status">Loading Field Bill financial workspace...</p>;
  if (error) return <p role="alert">{errorMessage(error)}</p>;
  if (!detail) return null;
  const completed = detail.financial?.status === 'Completed';
  return <div className="prof-subcontent-box">
    <div className="prof-sub-toolbar"><strong>Field Bill {detail.bill.billNo || detail.bill.legacyId || detail.bill.id}</strong> | {detail.bill.status || 'Pending'} | Financial: {detail.financial?.status ?? 'Not processed'}</div>
    {errorText && <p role="alert">{errorText}</p>}{message && <p role="status">{message}</p>}
    <div className="prof-form-grid">
      <div className="prof-field"><label htmlFor="fieldBillDate">Bill Date</label><input id="fieldBillDate" type="date" value={billDate} onChange={e => {setBillDate(e.target.value); financialInputChanged();}}/></div>
      <div className="prof-field"><label htmlFor="fieldBillManualCash">Manual Cash Receipt (optional)</label><input id="fieldBillManualCash" value={manualCash} onChange={e => {setManualCash(e.target.value); setPreview(null);}} placeholder="Leave blank for automatic Cash Receipt" inputMode="decimal"/></div>
      <div className="prof-field"><label htmlFor="fieldBillBank">Bank Amount</label><input id="fieldBillBank" value={bankAmount} onChange={e => {setBankAmount(e.target.value); financialInputChanged();}} inputMode="decimal"/></div>
      <div className="prof-field"><label htmlFor="fieldBillAdvance">Advance Due</label><input id="fieldBillAdvance" value={previousAdvance} onChange={e => {setPreviousAdvance(e.target.value); financialInputChanged();}} inputMode="decimal"/></div>
      <div className="prof-field"><label htmlFor="fieldBillBalance">Previous Balance Due</label><input id="fieldBillBalance" value={previousBalance} onChange={e => {setPreviousBalance(e.target.value); financialInputChanged();}} inputMode="decimal"/></div>
    </div>
    <h4>Returned Physical Books</h4>
    <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Book</th><th>Group / Period</th><th>Issue Date</th><th>Deadline</th><th>Return Date</th><th>Status</th><th>Collection Amount</th></tr></thead><tbody>
      {detail.lines.map(line => {
        const late = !!line.deadlineDate && (line.returnDate ? line.returnDate > line.deadlineDate : billDate > line.deadlineDate);
        return <tr key={line.itemKey}>
          <td>{line.number || line.bookLegacyId || line.itemKey}</td><td>{line.group} / Period {line.period}</td><td>{line.issueDate || '-'}</td><td>{line.deadlineDate || '-'}</td>
          <td>{line.returnDate || '-'}</td><td>{late ? <span style={overdueStyle}>Overdue</span> : line.status}</td>
          <td><label><span style={{position: 'absolute', left: -9999}}>Collection for book {line.number || line.itemKey}</span>
            <input aria-label={`Collection for book ${line.number || line.itemKey}`} value={lineAmounts[line.itemKey] ?? ''} onChange={e => {setLineAmounts(current => ({...current, [line.itemKey]: e.target.value})); financialInputChanged();}} inputMode="decimal"/></label></td></tr>;
      })}
    </tbody></table></div>
    <fieldset><legend>Manual Allowance Zero</legend>
      {(['G1', 'G2'] as const).filter(group => isApplicable(detail.config, group)).map(group => <div key={group} className="prof-form-grid">
        <label><input type="checkbox" aria-label={`Manually zero ${group} Allowance`} checked={manualZero[group].enabled} disabled={!permissions.manualOverrides} onChange={e => {setManualZero(current => ({...current, [group]: {enabled: e.target.checked, reason: current[group].reason}})); financialInputChanged();}}/> Manually zero {group} Allowance</label>
        <div className="prof-field"><label htmlFor={`zeroReason${group}`}>Zero {group} Allowance Reason</label>
          <input id={`zeroReason${group}`} value={manualZero[group].reason} disabled={!manualZero[group].enabled || !permissions.manualOverrides} onChange={e => {setManualZero(current => ({...current, [group]: {enabled: current[group].enabled, reason: e.target.value}})); financialInputChanged();}}/></div>
      </div>)}
    </fieldset>
    <div className="prof-sub-toolbar">
      <button type="button" onClick={() => void recalculate()} disabled={calculating || !permissions.process}>Recalculate Field Bill</button>
      <button type="button" onClick={() => void draft()} disabled={savingDraft || !permissions.process || completed}>Save Draft</button>
      <button type="button" onClick={() => void confirm()} disabled={completing || !permissions.process || completed}>Confirm Bill</button>
      {permissions.reviseDate && completed && <button type="button" onClick={() => void reviseDate()} disabled={revising}>Revise Bill Date</button>}
    </div>
    {!permissions.process && <p>Field Bill processing is view-only for this user.</p>}
    {calculation && <>
      <h4>Commission and Allowance</h4>
      <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Group</th><th>Collection</th><th>Commission %</th><th>Commission</th><th>Net after Commission</th>
        <th>Allowance %</th><th>Calculated Allowance</th><th>Overdue Withheld</th><th>Manual Zero Withheld</th><th>Debt Withheld</th><th>Allowance</th><th>Net after Allowance</th><th>Category</th></tr></thead><tbody>
        {calculation.groups.map(group => <GroupCalculationRow key={group.group} group={group}/>)}
      </tbody></table></div>
    </>}
    <h4>Special Commissions</h4>
    {configuredSpecials.length ? configuredSpecials.map(item => {
      const groupResult = calculation?.groups.find(group => group.group === item.group);
      const applied = groupResult?.specialCommissions.find(entry => entry.specialId === item.specialId);
      return <div key={item.specialId} className="prof-subcontent-box">
        <div className="prof-sub-toolbar"><strong>{item.name}</strong> | {item.group} | {shortPercent(item.percentBps)}</div>
        <div className="prof-field"><label htmlFor={`specialCollection${item.specialId}`}>{item.name} Collection</label>
          <input id={`specialCollection${item.specialId}`} value={specialAmounts[item.specialId] ?? ''} onChange={e => {setSpecialAmounts(current => ({...current, [item.specialId]: e.target.value})); financialInputChanged();}} inputMode="decimal"/></div>
        <p>Collection: {money(applied?.collectionPaise ?? 0)} | Commission: {money(applied?.commissionPaise ?? 0)} | Net: {money(applied?.netPaise ?? 0)}</p>
      </div>;
    }) : <p>No Special Commissions configured for this Profile.</p>}
    {calculation && <>
      <h4>Bill Financial Summary</h4>
      <dl>
        <dt>Net Amount</dt><dd>{money(calculation.netAmountPaise)}</dd>
        <dt>Bank Amount</dt><dd>{money(calculation.bankAmountPaise)}</dd>
        <dt>Advance Due</dt><dd>{money(calculation.advanceDuePaise)}</dd>
        <dt>Balance Due</dt><dd>{money(calculation.balanceDuePaise)}</dd>
        <dt>Cash Receipt</dt><dd>{money(calculation.cashReceiptPaise)} {calculation.manualCashOverrideApplied ? '(Manual override)' : `(Expected ${money(calculation.expectedCashReceiptPaise)})`}</dd>
        <dt>Advance Paid</dt><dd>{money(calculation.advancePaidPaise)}</dd>
        <dt>Balance Paid</dt><dd>{money(calculation.balancePaidPaise)} (includes Debt component {money(calculation.debtPaidComponentPaise)})</dd>
        <dt>New Debt</dt><dd>{money(calculation.newDebtPaise)}{calculation.autoDebtDeductionApplied ? ' | Auto Debt deduction applied' : ''}</dd>
        <dt>Closing Advance / Balance</dt><dd>{money(calculation.closingAdvancePaise)} / {money(calculation.closingBalancePaise)}</dd>
      </dl>
      {(calculation.groups ?? []).filter(group => group.deductionReasons.length).map(group => <div key={group.group}>
        <strong>{group.group} Deduction Components:</strong> {group.deductionReasons.map(item => `${item.code === 'overdue' ? 'Overdue' : item.code === 'debt' ? 'Debt' : 'Manual Zero'} ${money(item.amountPaise)}`).join('; ')}
      </div>)}
    </>}
    {!calculation && <p>No completed financial calculation yet. Use Recalculate to preview, then Save Draft or Confirm Bill.</p>}
    {billDateError && <p style={overdueStyle}>The selected Bill Date is after an applicable deadline; overdue treatment will be recalculated.</p>}
  </div>;
}

function PermissionLetters({profileId, wb}: {profileId: string; wb: FinanceWorkbench}) {
  const [attach, {isLoading: attaching}] = useAttachPermissionLetterMutation();
  const [done, {isLoading: finishing}] = useDonePermissionLetterMutation();
  const [loadAttachment] = useLazyPermissionLetterAttachmentQuery();
  const [fileData, setFileData] = useState<{fileName: string; mimeType: string; contentBase64: string} | null>(null);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const debtPaise = wb.report.outstandingDebtPaise;
  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    setError('');
    if (!file) {setFileData(null); return;}
    const mimeType = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : file.name.toLowerCase().endsWith('.png') ? 'image/png'
      : /\.jpe?g$/i.test(file.name) ? 'image/jpeg' : file.name.toLowerCase().endsWith('.webp') ? 'image/webp' : '');
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result ?? '');
      setFileData({fileName: file.name, mimeType, contentBase64: content.includes(',') ? content.slice(content.indexOf(',') + 1) : content});
    };
    reader.readAsDataURL(file);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!fileData) {setError('Attach a Permission Letter PDF, PNG, JPEG or WebP file.'); return;}
    try {
      const result = await attach({profileId, operationId: crypto.randomUUID(), ...fileData, note}).unwrap();
      setFileData(null); setNote(''); setError(''); setMessage(result.created ? 'Permission Letter attached to the Profile and Debt record.' : 'Permission Letter was already attached.');
    } catch (reason) {setMessage(''); setError(errorMessage(reason));}
  }
  async function confirmDone(letter: PermissionLetterRecord) {
    try {
      await done(letter.id).unwrap();
      setError(''); setMessage(`Permission Letter ${letter.attachment.fileName} confirmed Done.`);
    } catch (reason) {setMessage(''); setError(errorMessage(reason));}
  }
  async function viewAttachment(letter: PermissionLetterRecord) {
    try {
      const attachment = await loadAttachment(letter.id).unwrap();
      window.open(`data:${attachment.letter.attachment.mimeType};base64,${attachment.contentBase64}`, '_blank', 'noopener,noreferrer');
    } catch (reason) {setError(errorMessage(reason));}
  }
  return <div className="prof-subcontent-box">
    <h3>Permission Letters</h3>
    <p>Outstanding Debt: {money(debtPaise)}. Permission Letter Done is separate from Cashier Handover Done and does not bypass other Book Issue restrictions.</p>
    {wb.permissions.permissionLetterAttach && debtPaise > 0 && <form onSubmit={e => void submit(e)}>
      <div className="prof-form-grid">
        <div className="prof-field"><label htmlFor="permissionLetterFile">Permission Letter Attachment</label>
          <input id="permissionLetterFile" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp" onChange={chooseFile}/></div>
        <div className="prof-field"><label htmlFor="permissionLetterNote">Permission Letter Note</label>
          <input id="permissionLetterNote" value={note} onChange={e => setNote(e.target.value)}/></div>
      </div>
      {fileData && <p>Ready to attach: {fileData.fileName} ({fileData.mimeType || 'unknown type'})</p>}
      <button type="submit" className="prof-save-btn" disabled={attaching}>Attach Permission Letter</button>
    </form>}
    {debtPaise <= 0 && <p>A Permission Letter can be attached after a completed Field Bill leaves outstanding Debt.</p>}
    {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
    <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>File</th><th>Status</th><th>Note</th><th>Attached</th><th>Action</th></tr></thead><tbody>
      {wb.permissionLetters.map(letter => <tr key={letter.id}>
        <td>{letter.attachment.fileName} ({letter.attachment.mimeType}, {letter.attachment.sizeBytes} bytes)</td><td>{letter.status}</td><td>{letter.note || '-'}</td>
        <td>{letter.createdAt ? new Date(letter.createdAt).toLocaleString() : '-'}</td>
        <td><button type="button" onClick={() => void viewAttachment(letter)}>View Permission Letter Attachment</button>
          {letter.status === 'Attached' && wb.permissions.permissionLetterDone && <button type="button" disabled={finishing} onClick={() => void confirmDone(letter)}>Permission Letter Done</button>}</td>
      </tr>)}
      {!wb.permissionLetters.length && <tr><td colSpan={5} className="legacy-empty">No Permission Letters attached</td></tr>}
    </tbody></table></div>
  </div>;
}

function FinanceReports() {
  const [show, setShow] = useState(false);
  const [search, setSearch] = useState('');
  const {data, isLoading, error} = useFinanceReportsQuery(search, {skip: !show});
  return <div className="prof-subcontent-box">
    <button type="button" onClick={() => setShow(value => !value)}>{show ? 'Hide Finance Reports' : 'Show Finance Reports'}</button>
    {show && <div>
      <div className="prof-search-row"><input className="prof-search-input" aria-label="Search Finance Reports" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search profile name or ID..."/></div>
      {isLoading && <p role="status">Loading Finance Reports...</p>}{error && <p role="alert">{errorMessage(error)}</p>}
      {data && <>
        <h4>Field Bills</h4>
        <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Profile</th><th>Bill</th><th>Status</th><th>Bill Date</th><th>Net</th><th>Cash Receipt</th><th>Balance Due</th></tr></thead><tbody>
          {data.financials.map(item => <tr key={item.id}><td>{item.profileName}</td><td>{item.billLegacyId ?? item.billId}</td><td>{item.status}</td><td>{item.billDate}</td>
            <td>{money(item.calculation?.netAmountPaise)}</td><td>{money(item.calculation?.cashReceiptPaise)}</td><td>{money(item.calculation?.balanceDuePaise)}</td></tr>)}
          {!data.financials.length && <tr><td colSpan={7} className="legacy-empty">No Field Bills found</td></tr>}
        </tbody></table></div>
        <h4>Permission Letters</h4>
        <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>File</th><th>Status</th><th>Note</th><th>Attached</th></tr></thead><tbody>
          {data.permissionLetters.map(item => <tr key={item.id}><td>{item.attachment.fileName}</td><td>{item.status}</td><td>{item.note || '-'}</td><td>{item.createdAt ? new Date(item.createdAt).toLocaleString() : '-'}</td></tr>)}
          {!data.permissionLetters.length && <tr><td colSpan={4} className="legacy-empty">No Permission Letters found</td></tr>}
        </tbody></table></div>
        <h4>Categories</h4>
        <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Group</th><th>Category</th><th>Bill Date</th><th>Reason</th></tr></thead><tbody>
          {data.categories.map(item => <tr key={item.id}><td>{item.group}</td><td>{item.category}</td><td>{item.billDate}</td><td>{item.reason}</td></tr>)}
          {!data.categories.length && <tr><td colSpan={4} className="legacy-empty">No Category history found</td></tr>}
        </tbody></table></div>
      </>}
    </div>}
  </div>;
}

export function FinancePanel({permissions}: {permissions: Permissions}) {
  const allowed = permissions.visible.includes('transactions.bills') || permissions.visible.some(node => node.startsWith('transactions.bills.'));
  const [search, setSearch] = useState('');
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  const [selectedBillId, setSelectedBillId] = useState<string | null>(null);
  const {data: profileResults, isLoading: searching, error: searchError} = useFinanceReportsQuery(search, {skip: !allowed});
  const profiles = profileResults?.profiles ?? [];
  const {data: wb, isLoading, error} = useFinanceWorkbenchQuery(selectedProfileId ?? '', {skip: !selectedProfileId || !allowed});
  useEffect(() => {setSelectedBillId(null);}, [selectedProfileId]);
  if (!allowed) return <section className="prof-panel"><p role="alert">Field Bill financial access is not configured for this Department.</p></section>;
  return <section className="prof-panel">
    <div className="prof-top-bar"><strong>Field Bill Finance</strong></div>
    <div className="prof-subcontent-box">
      <div className="prof-sub-toolbar"><strong>Select Field Executive or PRO Profile</strong></div>
      <div className="prof-search-row"><input className="prof-search-input" aria-label="Search Finance Profile" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search Profile name..."/></div>
      {searching && <p role="status">Searching Profiles...</p>}{searchError && <p role="alert">{errorMessage(searchError)}</p>}
      <div className="prof-all-grid">{profiles.filter(profile => profile.status !== 'Archive').map(profile => <button type="button" key={profile.id} className="prof-mini-card"
        onClick={() => {setSelectedProfileId(profile.id); setSelectedBillId(null);}}><div className="prof-mini-name">{profile.name}</div><div className="prof-mini-mob">{profile.mobile} | {profile.status}</div></button>)}</div>
    </div>
    {selectedProfileId && <div>
      {isLoading && <p role="status">Loading Field Bill finance workspace...</p>}{error && <p role="alert">{errorMessage(error)}</p>}
      {wb && <>
        <div className="prof-subcontent-box">
          <h3>{wb.profile.name}</h3>
          <p>{wb.department?.name || 'No Department'} | {wb.department?.category || ''} | Outstanding Overdue: {wb.outstandingOverdueCount}</p>
          <p>Completed Bills: {wb.report.completedBills} | Cash Receipts: {money(wb.report.totalCashReceiptPaise)} | Commission: {money(wb.report.totalCommissionPaise)} | Allowance: {money(wb.report.totalAllowancePaise)} | Outstanding Debt: {money(wb.report.outstandingDebtPaise)}</p>
        </div>
        <FinanceSettings profileId={selectedProfileId} profileName={wb.profile.name} config={wb.config}/>
        <ThresholdSettings wb={wb}/>
        <div className="prof-subcontent-box">
          <h3>Field Bills</h3>
          <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Bill</th><th>Date</th><th>Type</th><th>Status</th><th>Financial</th><th>Net</th><th>Cash Receipt</th><th>Balance Due</th><th>Action</th></tr></thead><tbody>
            {wb.bills.map(bill => <tr key={bill.id}>
              <td>{bill.billNo || bill.legacyId || bill.id}</td><td>{bill.dateIso ?? bill.date}</td><td>{bill.billType}</td><td>{bill.status}</td><td>{bill.financial?.status ?? 'Not processed'}</td>
              <td>{money(bill.financial?.calculation?.netAmountPaise)}</td><td>{money(bill.financial?.calculation?.cashReceiptPaise)}</td><td>{money(bill.financial?.calculation?.balanceDuePaise)}</td>
              <td><button type="button" onClick={() => setSelectedBillId(bill.id)}>Process Field Bill {bill.billNo || bill.legacyId || bill.id}</button></td></tr>)}
            {!wb.bills.length && <tr><td colSpan={9} className="legacy-empty">No Field Bills found for this Profile</td></tr>}
          </tbody></table></div>
        </div>
        {selectedBillId && <FieldBillEditor key={selectedBillId} profileId={selectedProfileId} billId={selectedBillId} permissions={wb.permissions}/>}
        <PermissionLetters profileId={selectedProfileId} wb={wb}/>
        {!!wb.categories.length && <div className="prof-subcontent-box">
          <h3>Category History</h3>
          <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Group</th><th>Category</th><th>Bill Date</th><th>Revision</th><th>Reason</th></tr></thead><tbody>
            {wb.categories.slice(0, 30).map(item => <tr key={item.id}><td>{item.group}</td><td>{item.category}</td><td>{item.billDate}</td><td>{item.revision}</td><td>{item.reason}</td></tr>)}
          </tbody></table></div>
        </div>}
      </>}
    </div>}
    {allowed && <FinanceReports/>}
  </section>;
}


export function NonFieldBillPanel({permissions}: {permissions: Permissions}) {
  const can = !!permissions.isAdmin && (permissions.visible.includes('transactions.bills') || permissions.visible.some(node => node.startsWith('transactions.bills.')));
  const [search, setSearch] = useState('');
  const [profileId, setProfileId] = useState('');
  const {data: profilesData} = useNonFieldProfilesQuery(search, {skip: !can});
  const {data, isLoading, error} = useNonFieldWorkbenchQuery(profileId, {skip: !can || !profileId});
  const [saveDraft] = useSaveNonFieldDraftMutation();
  const [deleteDraft] = useDeleteNonFieldDraftMutation();
  const [createBill, {isLoading: creating}] = useCreateNonFieldBillMutation();
  const [returnBooks, {isLoading: returning}] = useReturnNonCollectedBooksMutation();
  const [msg, setMsg] = useState(''); const [err, setErr] = useState('');
  const [date, setDate] = useState(todayIso);
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Record<string,{status:string; amount:string; leaves:string; lostReason:string}>>({});
  const [activeDraft, setActiveDraft] = useState<{id: string; version: number} | null>(null);
  const billOperationId = useRef<string | null>(null);
  const draftOperationId = useRef<string | null>(null);
  const returnOperationId = useRef<string | null>(null);
  if (!can) return <section className="prof-panel"><p role="alert">Non-Field Bill access is not configured for this Department.</p></section>;
  const wb = data;
  const rows = (wb?.issuedBooks ?? []).map((book: any) => ({...book, ...(lines[book.legacyId] ?? {status:'Collected', amount:'0', leaves:'', lostReason:''})}));
  function resetOperations() {billOperationId.current = null; draftOperationId.current = null; returnOperationId.current = null;}
  function setLine(id:string, patch:any){ resetOperations(); setLines(prev => ({...prev, [id]: {...(prev[id] ?? {status:'Collected', amount:'0', leaves:'', lostReason:''}), ...patch}})); }
  function payload(operationId: string) {
    return {operationId, profileId, date, note, lines: rows.filter((r:any)=>lines[r.legacyId]).map((r:any)=>({bookLegacyId:r.legacyId, status:r.status,
      amountPaise: r.status==='Non Collected' ? 0 : toPaise(String(r.amount), 'Collection amount'),
      leaves: r.status==='Partial' ? r.leaves.split(/[^0-9]+/).filter(Boolean).map(Number) : undefined, lostReason: r.status==='Lost' ? r.lostReason : undefined}))};
  }
  async function onSaveDraft(){ setErr(''); setMsg(''); try{ const operationId = draftOperationId.current ??= crypto.randomUUID();
    const result = await saveDraft({...payload(operationId), ...(activeDraft ? {draftId: activeDraft.id, expectedVersion: activeDraft.version} : {})}).unwrap();
    setActiveDraft({id: result.draft.id, version: result.draft.version}); draftOperationId.current = null; setMsg('Pending draft saved.'); } catch(e){ setErr(errorMessage(e)); } }
  async function onCreate(){ setErr(''); setMsg(''); try{ const operationId = billOperationId.current ??= crypto.randomUUID();
    await createBill({...payload(operationId), ...(activeDraft ? {draftId: activeDraft.id} : {})}).unwrap();
    billOperationId.current = null; setActiveDraft(null); setMsg('Non-Field Bill saved.'); setLines({}); } catch(e){ setErr(errorMessage(e)); } }
  async function onReturn(){ setErr(''); setMsg(''); try{ const ids = rows.filter((r:any)=>r.status==='Non Collected').map((r:any)=>r.legacyId);
    const operationId = returnOperationId.current ??= crypto.randomUUID();
    await returnBooks({operationId, profileId, date, bookLegacyIds: ids}).unwrap(); returnOperationId.current = null; setMsg('Non collected books returned.'); } catch(e){ setErr(errorMessage(e)); } }
  function openDraft(d: any) {resetOperations(); setActiveDraft({id:d.id, version:d.version}); setDate(d.dateIso ?? d.date); setNote(d.note ?? '');
    setLines(Object.fromEntries((d.lines ?? []).map((line:any) => [line.bookLegacyId, {status:line.status, amount:String(line.amountStored ?? 0), leaves:(line.leaves ?? []).join(' '), lostReason:line.lostReason ?? ''}]))); }
  return <section className="prof-panel">
    <div className="prof-top-bar"><strong>Non-Field Bill</strong></div>
    <div className="prof-subcontent-box"><div className="prof-sub-toolbar"><strong>Select Office Profile</strong></div>
      <div className="prof-search-row"><input className="prof-search-input" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search Office profile..." aria-label="Search Office profile"/></div>
      <div className="prof-all-grid">{(profilesData?.profiles ?? []).map((p:any)=><button type="button" key={p.id} className="prof-mini-card" onClick={()=>{setProfileId(p.id); setActiveDraft(null); setLines({}); resetOperations();}}><div className="prof-mini-name">{p.name}</div><div className="prof-mini-mob">{p.mobile} | {p.status} | {p.department?.name ?? 'No Department'}</div></button>)}</div>
    </div>
    {profileId && <div className="prof-subcontent-box">
      {isLoading && <p role="status">Loading Non-Field Bill workspace...</p>}{error && <p role="alert">{errorMessage(error)}</p>}
      {err && <p role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}
      {wb && <>
        <h3>{wb.profile.name}</h3>
        <p>{wb.department?.name} | Issued books: {wb.issuedBooks.length}</p>
        {activeDraft && <p role="status">Editing pending draft. <button type="button" onClick={()=>{setActiveDraft(null); setLines({}); resetOperations();}}>Start New Bill</button></p>}
        <div className="prof-form-grid"><label className="prof-field">Bill Date<input type="date" value={date} onChange={e=>{resetOperations(); setDate(e.target.value);}}/></label><label className="prof-field">Note<input value={note} onChange={e=>{resetOperations(); setNote(e.target.value);}}/></label></div>
        <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Book</th><th>Type</th><th>Leaf Range</th><th>Status</th><th>Amount</th><th>Leaves / Lost reason</th></tr></thead><tbody>
          {rows.map((r:any)=><tr key={r.legacyId}><td>{r.serial} {r.bookNo}</td><td>{r.type}</td><td>{r.leafRange || '-'}</td>
            <td><select value={r.status} onChange={e=>setLine(r.legacyId,{status:e.target.value})}><option>Collected</option><option>Partial</option><option>Lost</option><option>Non Collected</option></select></td>
            <td><input type="number" min="0" step="0.01" value={r.amount} disabled={r.status==='Non Collected'} onChange={e=>setLine(r.legacyId,{amount:e.target.value})}/></td>
            <td>{r.status==='Partial' ? <input value={r.leaves} onChange={e=>setLine(r.legacyId,{leaves:e.target.value})} placeholder="1 2 3"/> : r.status==='Lost' ? <input value={r.lostReason} onChange={e=>setLine(r.legacyId,{lostReason:e.target.value})} placeholder="Lost reason"/> : '-'}</td></tr>)}
          {!rows.length && <tr><td colSpan={6} className="legacy-empty">No issued physical books for this Office Profile.</td></tr>}
        </tbody></table></div>
        <div className="prof-sub-toolbar" style={{gap:8}}>
          <button type="button" className="prof-save-btn" disabled={creating || !rows.length} onClick={() => void onCreate()}>Save Non-Field Bill</button>
          <button type="button" className="prof-new-btn" disabled={creating || !rows.length} onClick={() => void onSaveDraft()}>Save Pending Draft</button>
          <button type="button" className="prof-new-btn" disabled={returning || !rows.some((r:any)=>r.status==='Non Collected')} onClick={() => void onReturn()}>Return Non Collected Books</button>
        </div>
        {!!wb.drafts?.length && <><h4>Pending Drafts</h4><ul>{wb.drafts.map((d:any)=><li key={d.id}>{d.date} | {d.lines?.length ?? 0} lines <button type="button" onClick={()=>openDraft(d)}>Open Draft</button> <button type="button" onClick={()=>void deleteDraft({draftId:d.id,profileId}).unwrap().then(()=>{if(activeDraft?.id===d.id){setActiveDraft(null);setLines({});resetOperations();}}).catch(e=>setErr(errorMessage(e)))}>Delete</button></li>)}</ul></>}
        {!!wb.bills?.length && <><h4>Non-Field Bill History</h4><div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Bill</th><th>Date</th><th>Total</th><th>Status</th></tr></thead><tbody>{wb.bills.map((b:any)=><tr key={b.id}><td>{b.billNo||b.id}</td><td>{b.dateIso||b.date}</td><td>{money(b.summary?.totalPaise ?? b.summary?.netPaise)}</td><td>{b.status||'Completed'}</td></tr>)}</tbody></table></div></>}
      </>}
    </div>}
  </section>;
}
