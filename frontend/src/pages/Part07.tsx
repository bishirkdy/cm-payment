import {useRef, useState} from 'react';
import {useDispatch} from 'react-redux';
import {resultNotification, showNotification} from '../notifications';
import {PDFDocument} from 'pdf-lib';
import {useCreateDigitalCustomerMutation, useCreateDigitalPurposeMutation, useCreateDigitalReceiptMutation,
  useDigitalBooksQuery, useDigitalCollectionsQuery, useDigitalCustomersQuery, useDigitalHandoverQuery, useDigitalHomeQuery,
  useDigitalInventoryQuery, useDigitalPurposesQuery, useDigitalPurposeConfigQuery, useDigitalReceiptsQuery, useGenerateDigitalBooksMutation,
  useMoveDigitalBooksMutation, type Permissions} from '../store';
import {errorMessage} from '../utils/errors';
import {todayIso} from '../utils/dates';

type Tab = 'Payment' | 'Customers' | 'Collection' | 'Handover' | 'Purpose' | 'Digital Books';
type Receipt = {id: string; bookNo: string; leaf: number; date: string; receiptNumber: string; customerName: string;
  customerMobile: string; customerPlace: string; profileLegacyId: string; cashPaise: number; bankPaise: number;
  totalPaise: number; description: string; receiverName: string; purposes: Array<{name: string; amountPaise: number}>};
const money = (paise: number) => `₹${(Number(paise || 0) / 100).toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
const escape = (text: unknown) => String(text ?? '').replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char] as string));

function receiptHtml(receipt: Receipt) {
  return `<article style="font:16px Arial;max-width:620px;padding:24px;margin:auto;border:2px solid #164e63;border-radius:8px"><h2>CM Memorial Centre Madavoor</h2><h3>Digital Receipt ${escape(receipt.receiptNumber)}</h3>
    <p>Date: ${escape(receipt.date)} · Customer: ${escape(receipt.customerName)}</p><p>Mobile: ${escape(receipt.customerMobile)} · Place: ${escape(receipt.customerPlace)}</p>
    <h4>Purpose Details</h4>${receipt.purposes.map(item => `<p>${escape(item.name)} — ${money(item.amountPaise)}</p>`).join('')}
    <p>${escape(receipt.description)}</p><p>Cash ${money(receipt.cashPaise)} · Bank ${money(receipt.bankPaise)}</p><h2>Total ${money(receipt.totalPaise)}</h2>
    <p>Receiver: ${escape(receipt.receiverName || receipt.profileLegacyId)}</p></article>`;
}

async function pdfFile(receipt: Receipt): Promise<File> {
  const pdf = await PDFDocument.create();
  const width = 595, height = 842, scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale; canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('PDF printing is unavailable in this browser.');
  const addPage = async () => {const page = pdf.addPage([width, height]); const image = await pdf.embedPng(canvas.toDataURL('image/png'));
    page.drawImage(image, {x: 0, y: 0, width, height}); ctx.fillStyle = 'white'; ctx.fillRect(0, 0, canvas.width, canvas.height);};
  ctx.scale(scale, scale);
  ctx.fillStyle = 'white'; ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#132c40'; ctx.font = 'bold 21px Arial, sans-serif';
  ctx.fillText('CM Memorial Centre Madavoor', 36, 55);
  ctx.font = 'bold 17px Arial, sans-serif'; ctx.fillText(`Digital Receipt ${receipt.receiptNumber}`, 36, 92);
  ctx.font = '15px Arial, sans-serif';
  const rows = [`Date: ${receipt.date}`, `Customer: ${receipt.customerName}`, `Mobile: ${receipt.customerMobile}`,
    `Place: ${receipt.customerPlace}`, ...receipt.purposes.map(item => `${item.name}: ${money(item.amountPaise)}`),
    `Description: ${receipt.description}`, `Cash: ${money(receipt.cashPaise)}   Bank: ${money(receipt.bankPaise)}`,
    `Total: ${money(receipt.totalPaise)}`, `Receiver: ${receipt.receiverName || receipt.profileLegacyId}`];
  let y = 134;
  for (const row of rows) {
    let remaining = row;
    while (remaining) {
      if (y > height - 60) {await addPage(); y = 55;}
      let length = remaining.length;
      while (length > 1 && ctx.measureText(remaining.slice(0, length)).width > width - 72) length--;
      ctx.fillText(remaining.slice(0, length), 36, y); y += 28; remaining = remaining.slice(length);
    }
  }
  await addPage();
  const bytes = await pdf.save();
  return new File([new Uint8Array(bytes)], `digital-receipt-${receipt.id}.pdf`, {type: 'application/pdf'});
}

async function receiptAction(receipt: Receipt, action: 'Print' | 'Download' | 'Share'): Promise<string> {
  if (action === 'Print') {
    const popup = window.open('', '_blank');
    if (!popup) return 'Allow pop-ups to print the saved receipt.';
    popup.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Digital Receipt</title></head><body>${receiptHtml(receipt)}</body></html>`);
    popup.document.close(); popup.focus(); popup.print(); return 'Print dialog opened.';
  }
  const file = await pdfFile(receipt);
  if (action === 'Share' && navigator.share && navigator.canShare?.({files: [file]})) {
    try {await navigator.share({files: [file], title: `Digital Receipt ${receipt.receiptNumber}`});
      return 'Share sheet closed. Confirm delivery with the recipient.';}
    catch {return 'Share cancelled; delivery is not confirmed.';}
  }
  const url = URL.createObjectURL(file); const link = document.createElement('a');
  link.href = url; link.download = file.name; document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return action === 'Share' ? 'PDF downloaded. Attach it manually in WhatsApp; delivery is not confirmed.' : 'Receipt PDF downloaded.';
}

function ReceiptActions({receipt}: {receipt: Receipt}) {
  const dispatch = useDispatch();
  const [message, setMessage] = useState('');
  return <span>{(['Print', 'Download', 'Share'] as const).map(action => <button type="button" key={action} onClick={() =>
    void receiptAction(receipt, action).then(result => {setMessage(result); dispatch(resultNotification(result));})
      .catch(reason => {const result = errorMessage(reason); setMessage(result); dispatch(showNotification('error', result));})}>{action}</button>)}
    {message && <span role="status">{message}</span>}</span>;
}

export function AdminInventory({profiles}: {profiles: any[]}) {
  const [status, setStatus] = useState('All');
  const {data, error} = useDigitalInventoryQuery(status);
  const [generate] = useGenerateDigitalBooksMutation();
  const [move] = useMoveDigitalBooksMutation();
  const [type, setType] = useState(''); const [firstBookNo, setFirstBookNo] = useState('');
  const [count, setCount] = useState('1'); const [firstLeaf, setFirstLeaf] = useState(''); const [leavesPerBook, setLeavesPerBook] = useState('');
  const [target, setTarget] = useState(''); const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const pending = useRef<string | null>(null);
  async function create() {setMessage(''); try {
    const operationId = pending.current ??= crypto.randomUUID();
    await generate({operationId, type, firstBookNo: Number(firstBookNo), count: Number(count), firstLeaf: Number(firstLeaf),
      leavesPerBook: Number(leavesPerBook), date: todayIso()}).unwrap(); pending.current = null; setMessage('Digital Books created.');
  } catch (reason) {setMessage(errorMessage(reason));}}
  async function moveBooks(kind: 'issue' | 'return') {setMessage(''); try {
    if (!target || !selected.length) throw Error('Select a Profile and at least one Book.');
    await move({kind, operationId: crypto.randomUUID(), profileId: target, bookIds: selected, date: todayIso()}).unwrap();
    setSelected([]); setMessage(`Digital Books ${kind === 'issue' ? 'issued' : 'returned'}.`);
  } catch (reason) {setMessage(errorMessage(reason));}}
  return <section className="prof-subcontent-box"><h3>Digital Book Inventory</h3>
    <div className="prof-form-grid"><label>Book Type<input value={type} onChange={e => {pending.current=null;setType(e.target.value);}}/></label>
      <label>First Book Number<input type="number" min="1" value={firstBookNo} onChange={e => {pending.current=null;setFirstBookNo(e.target.value);}}/></label>
      <label>Book Count<input type="number" min="1" value={count} onChange={e => {pending.current=null;setCount(e.target.value);}}/></label>
      <label>First Leaf<input type="number" min="1" value={firstLeaf} onChange={e => {pending.current=null;setFirstLeaf(e.target.value);}}/></label>
      <label>Leaves per Book<input type="number" min="1" value={leavesPerBook} onChange={e => {pending.current=null;setLeavesPerBook(e.target.value);}}/></label>
      <button type="button" onClick={() => void create()}>Create Digital Books</button></div>
    <div className="prof-form-grid"><label>Eligible Profile<select value={target} onChange={e => setTarget(e.target.value)}><option value="">Select Profile</option>
      {profiles.map(profile => <option key={profile.id} value={profile.legacyId}>{profile.name}</option>)}</select></label>
      <label>Book Status<select value={status} onChange={e => setStatus(e.target.value)}>{['All','Available','Issued','Collected'].map(value => <option key={value}>{value}</option>)}</select></label></div>
    <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Select</th><th>Type</th><th>Book</th><th>Leaves</th><th>Status</th><th>Profile</th></tr></thead><tbody>
      {(data?.books ?? []).map((book:any) => <tr key={book.id}><td><input type="checkbox" checked={selected.includes(book.id)} onChange={e => setSelected(prev => e.target.checked ? [...prev,book.id] : prev.filter(id => id !== book.id))}/></td>
        <td>{book.type}</td><td>{book.bookNo}</td><td>{book.firstLeaf}–{book.lastLeaf}</td><td>{book.status}</td><td>{book.profileLegacyId || 'Stock'}</td></tr>)}</tbody></table></div>
    <button type="button" onClick={() => void moveBooks('issue')}>Issue Selected</button> <button type="button" onClick={() => void moveBooks('return')}>Return Selected</button>
    {error && <p role="alert">{errorMessage(error)}</p>}{message && <p role="status">{message}</p>}
    <h4>Digital Book History</h4><ul>{(data?.movements ?? []).map((item:any) => <li key={item.id}>{item.date} · {item.kind} · {item.profileLegacyId} · {item.bookIds.length} Book(s)</li>)}</ul>
  </section>;
}

export function DigitalBookInventoryPanel() {
  const {data, error} = useDigitalHomeQuery();
  if (error) return <section className="prof-panel"><p role="alert">{errorMessage(error)}</p></section>;
  if (!data?.permissions?.manageBooks) return <section className="prof-panel"><p>Digital Book administration is not configured.</p></section>;
  return <AdminInventory profiles={data.profiles ?? []}/>;
}

export function DigitalPaymentPanel({permissions}: {permissions: Permissions}) {
  const {data: home, error: homeError} = useDigitalHomeQuery();
  const tabs: Tab[] = ['Payment','Customers','Collection','Handover','Purpose','Digital Books'];
  const [tab, setTab] = useState<Tab>('Payment');
  const [profileId, setProfileId] = useState('');
  const [bookId, setBookId] = useState(''); const [customerId, setCustomerId] = useState('');
  const [purposeId, setPurposeId] = useState(''); const [purposeAmount, setPurposeAmount] = useState('');
  const [cash, setCash] = useState('0'); const [bank, setBank] = useState('0'); const [description, setDescription] = useState('');
  const [query, setQuery] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [customerName, setCustomerName] = useState(''); const [mobile, setMobile] = useState(''); const [place, setPlace] = useState('');
  const [newPurpose, setNewPurpose] = useState('');
  const [message, setMessage] = useState(''); const [last, setLast] = useState<Receipt | null>(null);
  const pending = useRef<string | null>(null);
  const [createCustomer] = useCreateDigitalCustomerMutation();
  const [createPurpose] = useCreateDigitalPurposeMutation();
  const [createReceipt, {isLoading: paying}] = useCreateDigitalReceiptMutation();
  const allowed = home?.permissions ?? {};
  const profiles = home?.profiles ?? [];
  const selectedProfile = profileId || (profiles.length === 1 ? profiles[0].legacyId : '');
  const {data: books} = useDigitalBooksQuery(selectedProfile, {skip: !selectedProfile || !allowed.payment});
  const {data: purposes} = useDigitalPurposesQuery(selectedProfile, {skip: !selectedProfile || !allowed.purpose});
  const {data: customers} = useDigitalCustomersQuery(query, {skip: !allowed.customers});
  const {data: history} = useDigitalReceiptsQuery(selectedProfile, {skip: !selectedProfile || !allowed.payment});
  const {data: collections} = useDigitalCollectionsQuery({search: query, from, to}, {skip: !allowed.collection || tab !== 'Collection'});
  const {data: handover} = useDigitalHandoverQuery(selectedProfile, {skip: !selectedProfile || !allowed.handover || tab !== 'Handover'});
  const activeBook = (books?.books ?? []).find((book:any) => book.id === bookId);
  const canTab = (value: Tab) => value === 'Payment' ? allowed.payment : value === 'Customers' ? allowed.customers
    : value === 'Collection' ? allowed.collection : value === 'Handover' ? allowed.handover
      : value === 'Purpose' ? allowed.managePurpose : allowed.manageBooks;
  const activeTab = canTab(tab) ? tab : tabs.find(canTab);
  async function addCustomer() {setMessage(''); try {
    if (!selectedProfile) throw Error('Select an operating Profile.');
    const result = await createCustomer({operationId: crypto.randomUUID(), profileId: selectedProfile, name: customerName, mobile, place}).unwrap();
    setCustomerId(result.customer.id); setMessage(result.existing ? 'Existing Customer selected; original ownership preserved.' : 'Customer created.');
  } catch (reason) {setMessage(errorMessage(reason));}}
  async function addPurpose(common: boolean) {setMessage(''); try {
    const result = await createPurpose({operationId: crypto.randomUUID(), name: newPurpose,
      ...(common ? {} : {ownerProfileId: selectedProfile})}).unwrap();
    setPurposeId(result.id); setNewPurpose(''); setMessage('Purpose saved.');
  } catch (reason) {setMessage(errorMessage(reason));}}
  async function pay() {setMessage(''); try {
    if (!selectedProfile || !activeBook || activeBook.nextLeaf == null || !customerId || !purposeId)
      throw Error('Select a Profile, Digital Book, available leaf, Customer and Purpose.');
    const operationId = pending.current ??= crypto.randomUUID();
    const result = await createReceipt({operationId, profileId: selectedProfile, bookId: activeBook.id, leaf: activeBook.nextLeaf,
      customerId, date: todayIso(), cash, bank, purposes: [{purposeId, ...(purposeAmount ? {amount: purposeAmount} : {})}], description}).unwrap();
    pending.current = null; setLast(result.receipt); setMessage(result.created ? 'Digital Payment saved.' : 'Saved receipt retrieved; no second Payment was created.');
  } catch (reason) {setMessage(errorMessage(reason));}}
  function changed() {pending.current = null; setLast(null);}
  return <section className="prof-panel"><div className="prof-top-bar"><strong>Digital Payment</strong></div>
    {homeError && <p role="alert">{errorMessage(homeError)}</p>}
    <div className="prof-subtabs-bar">{tabs.filter(canTab).map(value => <button type="button" key={value} className={`prof-subtab-btn ${activeTab===value?'active':''}`} onClick={() => {setTab(value);setMessage('');}}>{value}</button>)}</div>
    {!!profiles.length && <label className="prof-field">Operating Profile<select aria-label="Operating Profile" value={selectedProfile} onChange={e => {changed();setProfileId(e.target.value);setBookId('');setCustomerId('');}}>
      <option value="">Select Profile</option>{profiles.map((profile:any) => <option key={profile.id} value={profile.legacyId}>{profile.name}</option>)}</select></label>}
    {activeTab === 'Payment' && selectedProfile && <div className="prof-subcontent-box"><h3>Payment</h3>
      <label>Allocated Digital Book<select aria-label="Allocated Digital Book" value={bookId} onChange={e => {changed();setBookId(e.target.value);}}><option value="">Select Book</option>
        {(books?.books ?? []).map((book:any) => <option key={book.id} value={book.id}>{book.type} {book.bookNo} · Next Leaf {book.nextLeaf ?? 'none'} · Remaining {book.remaining}</option>)}</select></label>
      {activeBook && <p>Receipt Number: {activeBook.bookNo} / {activeBook.nextLeaf ?? 'No leaves available'}</p>}
      <label>Customer Search<input aria-label="Customer Search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Name or mobile"/></label>
      <label>Customer<select aria-label="Digital Customer" value={customerId} onChange={e => {changed();setCustomerId(e.target.value);}}><option value="">Select Customer</option>
        {(customers?.customers ?? []).map((item:any) => <option key={item.id} value={item.id}>{item.name} · {item.mobile}</option>)}</select></label>
      <label>Purpose<select aria-label="Receipt Purpose" value={purposeId} onChange={e => {changed();setPurposeId(e.target.value);}}><option value="">Select Purpose</option>
        {(purposes?.purposes ?? []).map((item:any) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <div className="prof-form-grid"><label>Cash<input type="number" min="0" step="0.01" value={cash} onChange={e => {changed();setCash(e.target.value);}}/></label>
        <label>Bank<input type="number" min="0" step="0.01" value={bank} onChange={e => {changed();setBank(e.target.value);}}/></label>
        <label>Purpose Amount (optional for one)<input type="number" min="0" step="0.01" value={purposeAmount} onChange={e => {changed();setPurposeAmount(e.target.value);}}/></label>
        <label>Description / Purpose Notes<input value={description} onChange={e => {changed();setDescription(e.target.value);}}/></label></div>
      <button type="button" disabled={paying || !allowed.createPayment} onClick={() => void pay()}>Save Digital Payment</button>
      <div><label>Create My Purpose<input value={newPurpose} onChange={e => setNewPurpose(e.target.value)}/></label>
        <button type="button" onClick={() => void addPurpose(false)}>Create My Purpose</button></div>
      {last && <div><h4>Saved Receipt {last.receiptNumber}</h4><ReceiptActions receipt={last}/></div>}
      <h4>Payment History</h4><div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Date</th><th>Receipt</th><th>Customer</th><th>Cash</th><th>Bank</th><th>Actions</th></tr></thead><tbody>
        {(history?.receipts ?? []).map((item:Receipt) => <tr key={item.id}><td>{item.date}</td><td>{item.receiptNumber}</td><td>{item.customerName}</td>
          <td>{money(item.cashPaise)}</td><td>{money(item.bankPaise)}</td><td><ReceiptActions receipt={item}/></td></tr>)}</tbody></table></div>
    </div>}
    {activeTab === 'Customers' && <div className="prof-subcontent-box"><h3>Digital Payment Customers</h3>
      <label>Search Name or Mobile<input value={query} onChange={e => setQuery(e.target.value)}/></label>
      <ul>{(customers?.customers ?? []).map((item:any) => <li key={item.id}>{item.name} · {item.mobile} · {item.ownerProfileLegacyId}
        {selectedProfile && <button type="button" onClick={() => {setCustomerId(item.id);setTab('Payment');}}>Select for Payment</button>}</li>)}</ul>
      {selectedProfile && <div className="prof-form-grid"><label>Name<input value={customerName} onChange={e => setCustomerName(e.target.value)}/></label>
        <label>Mobile<input value={mobile} onChange={e => setMobile(e.target.value)}/></label><label>Place<input value={place} onChange={e => setPlace(e.target.value)}/></label>
        <button type="button" onClick={() => void addCustomer()}>Create Customer</button></div>}</div>}
    {activeTab === 'Collection' && <div className="prof-subcontent-box"><h3>Digital Payment Collection</h3>
      <div className="prof-form-grid"><label>Search<input value={query} onChange={e => setQuery(e.target.value)}/></label>
        <label>From<input type="date" value={from} onChange={e => setFrom(e.target.value)}/></label>
        <label>To<input type="date" value={to} onChange={e => setTo(e.target.value)}/></label></div>
      <p>Matching total: {money((collections?.rows ?? []).reduce((sum:number,row:Receipt) => sum + row.totalPaise, 0))}</p>
      <div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Date</th><th>Receipt</th><th>Customer</th><th>Operating Profile</th><th>Cash</th><th>Bank</th></tr></thead><tbody>
        {(collections?.rows ?? []).map((item:Receipt) => <tr key={item.id}><td>{item.date}</td><td>{item.receiptNumber}</td><td>{item.customerName}</td>
          <td>{item.profileLegacyId}</td><td>{money(item.cashPaise)}</td><td>{money(item.bankPaise)}</td></tr>)}</tbody></table></div></div>}
    {activeTab === 'Handover' && selectedProfile && <div className="prof-subcontent-box"><h3>Digital Payment Handover (View Only)</h3>
      <p>Pending Cash: {money(handover?.cashPaise)} · Bank: {money(handover?.bankPaise)} · Total: {money(handover?.totalPaise)}</p>
      {handover?.balanced === false && <p role="alert">Historical balances require reconciliation.</p>}
      <ul>{(handover?.history ?? []).map((item:any) => <li key={item.id}>{item.date} · {item.status} · Cash {money(item.cashPaise)} · Bank {money(item.bankPaise)}</li>)}</ul></div>}
    {activeTab === 'Purpose' && <div className="prof-subcontent-box"><h3>Admin Purpose Configuration</h3>
      <label>Common Purpose<input value={newPurpose} onChange={e => setNewPurpose(e.target.value)}/></label>
      <button type="button" onClick={() => void addPurpose(true)}>Create Common Purpose</button>
      <ul>{(purposes?.purposes ?? []).map((item:any) => <li key={item.id}>{item.name} · {item.ownerProfileLegacyId || 'Common'}</li>)}</ul></div>}
    {activeTab === 'Digital Books' && <AdminInventory profiles={profiles}/>}
    {!activeTab && !homeError && <p>No Digital Payment permissions are configured for this Department.</p>}
    {message && <p role="status">{message}</p>}
    {permissions.category === 'cashier' && <p>Cashier access is limited to Handover viewing until the Part 09 completion rules are supplied.</p>}
  </section>;
}
