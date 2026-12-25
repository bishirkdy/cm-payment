import {useState, type ReactNode} from 'react';
import {useLegacyRecordsQuery, useLegacySearchQuery, useLegacySummaryQuery, useProfilesQuery, type LegacyRecordKind, type LegacySearchKind} from '../store';

export type LegacyTab = 'Overview' | 'Contacts' | 'Inventory' | 'Transactions' | 'Accounts' | 'Management' | 'Resources' | 'Search';
export const legacyTabs: LegacyTab[] = ['Overview', 'Contacts', 'Inventory', 'Transactions', 'Accounts', 'Management', 'Resources', 'Search'];

const views: Record<LegacyRecordKind, {title: string; headers: [string, string][]}> = {
  people: {title: 'People', headers: [['name', 'Name'], ['mobile', 'Mobile'], ['date', 'Date']]},
  books: {title: 'Books', headers: [['bookNo', 'Book Number'], ['type', 'Type'], ['status', 'Status'], ['issuedToName', 'Issued To'], ['issueDate', 'Issue Date']]},
  boxes: {title: 'Box', headers: [['boxNo', 'Box Number'], ['type', 'Type'], ['status', 'Status']]},
  bills: {title: 'Bill History', headers: [['billNo', 'Bill No'], ['date', 'Date'], ['billType', 'Type'], ['profileName', 'Profile Name'], ['totalAmount', 'Total Amount']]},
  archivedBills: {title: 'Archive', headers: [['billNo', 'Bill No'], ['date', 'Date'], ['profileName', 'Profile Name'], ['archiveDate', 'Archive Date']]},
  payments: {title: 'Payments', headers: [['date', 'Date'], ['name', 'Name'], ['category', 'Category'], ['direction', 'Direction'], ['cashAmount', 'Cash'], ['voucherAmount', 'Voucher'], ['amount', 'Amount']]},
  paymentsProfileSheet: {title: 'Profile Payments Sheet', headers: [['date', 'Date'], ['name', 'Name'], ['advance', 'Advance'], ['note', 'Note']]},
  bookIssues: {title: 'Books Issue', headers: [['date', 'Date'], ['name', 'Name'], ['booksCount', 'Books']]},
  pressOrders: {title: 'Press Order', headers: [['orderDate', 'Order Date'], ['pressName', 'Press Name'], ['mode', 'Mode'], ['bookType', 'Book Type'], ['bookSerial', 'Serial'], ['received', 'Received']]},
  handovers: {title: 'Handover', headers: [['date', 'Date'], ['by', 'By'], ['to', 'To'], ['cash', 'Cash'], ['voucher', 'Voucher'], ['bank', 'Bank']]},
  officeStocks220: {title: 'Resources', headers: [['title', 'Name'], ['qty', 'Quantity'], ['kind', 'Kind']]},
};

function RecordTable({kind}: {kind: LegacyRecordKind}) {
  const [q, setQuery] = useState('');
  const {data = [], isFetching, error} = useLegacyRecordsQuery({kind, q});
  const view = views[kind];
  return <section className="prof-subcontent-box"><div className="prof-sub-toolbar"><strong className="prof-sub-title">{view.title}</strong>
    <input className="prof-search-input legacy-filter" aria-label={`Search ${view.title}`} placeholder={`Search ${view.title}...`} value={q} onChange={e => setQuery(e.target.value)}/></div>
    {error && <p role="alert">Unable to load {view.title}.</p>}
    {isFetching && <p role="status">Loading…</p>}
    <div className="pl-table-wrap"><table className="pl-table"><thead><tr>{view.headers.map(([, label]) => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>{data.map((row, i) => <tr key={`${row.id}-${i}`}>{view.headers.map(([key]) => <td key={key}>{row[key] || '—'}</td>)}</tr>)}
        {!data.length && !error && <tr><td colSpan={view.headers.length} className="legacy-empty">No records</td></tr>}</tbody></table></div>
  </section>;
}

function Subtabs<T extends string>({items, selected, onSelect, className}: {items: readonly {key: T; label: string}[]; selected: T; onSelect: (key: T) => void; className: string}) {
  return <div className="prof-subtabs-bar">{items.map(({key, label}) => <button type="button" key={key} className={`${className} ${selected === key ? 'active' : ''}`} onClick={() => onSelect(key)}>{label}</button>)}</div>;
}

function Overview() {
  const {data, error} = useLegacySummaryQuery();
  if (error) return <p role="alert">Unable to load the original overview.</p>;
  return <div className="ov-grid">{([
    ['Profile', data?.profiles, 'ov-profile'], ['People', data?.people, 'ov-people'], ['Books', data?.books, 'ov-books'],
    ['Box', data?.boxes, 'ov-box'], ['Handover', data?.handovers, 'ov-handover'],
  ] as const).map(([title, count, className]) => <div key={title} className={`ov-card static-card ${className}`}><span className="ov-title">{title}</span><div className="ov-big-num">{count ?? '—'}</div></div>)}</div>;
}

function Contacts({profiles}: {profiles: ReactNode}) {
  const [part, setPart] = useState<'Profile' | 'People'>('Profile');
  return <><Subtabs items={[{key: 'Profile', label: 'Profile'}, {key: 'People', label: 'People'}]} selected={part} onSelect={setPart} className="people-subtab-btn"/>
    {part === 'Profile' ? profiles : <section className="prof-panel people-panel"><RecordTable kind="people"/></section>}</>;
}

function Inventory() {
  const [part, setPart] = useState<LegacyRecordKind>('books');
  return <section className="prof-panel bk-panel"><Subtabs items={[
    {key: 'pressOrders', label: 'Press Order'}, {key: 'books', label: 'Books'}, {key: 'bookIssues', label: 'Books Issue'}, {key: 'boxes', label: 'Box'},
  ]} selected={part} onSelect={setPart} className="bk-subtab-btn"/><RecordTable key={part} kind={part}/></section>;
}

function Transactions() {
  const [part, setPart] = useState<LegacyRecordKind>('bills');
  return <section className="prof-panel pay-panel"><Subtabs items={[
    {key: 'bills', label: 'History'}, {key: 'archivedBills', label: 'Archive'}, {key: 'payments', label: 'Payments'}, {key: 'paymentsProfileSheet', label: 'Profile Payments Sheet'},
  ]} selected={part} onSelect={setPart} className="pay-subtab-btn"/><RecordTable key={part} kind={part}/></section>;
}

function Management() {
  const [status, setStatus] = useState<'Active' | 'Closed' | 'Archive' | 'All'>('Active');
  const {data: profiles = [], error} = useProfilesQuery('');
  const shown = profiles.filter(profile => status === 'All' || profile.status === status);
  return <section className="prof-panel sts-panel"><Subtabs items={(['Active', 'Closed', 'Archive', 'All'] as const).map(key => ({key, label: key}))} selected={status} onSelect={setStatus} className="sts-pill-btn"/>
    {error && <p role="alert">Unable to load profile statuses.</p>}<div className="pl-table-wrap"><table className="pl-table"><thead><tr><th>Name</th><th>Mobile</th><th>Status</th></tr></thead>
      <tbody>{shown.map(profile => <tr key={profile.id}><td>{profile.name}</td><td>{profile.mobile}</td><td>{profile.status}</td></tr>)}{!shown.length && <tr><td colSpan={3} className="legacy-empty">No records</td></tr>}</tbody></table></div></section>;
}

function Search() {
  const [kind, setKind] = useState<LegacySearchKind>('locations');
  const [q, setQuery] = useState('');
  const {data = [], error} = useLegacySearchQuery({kind, q}, {skip: !q.trim()});
  return <section className="card"><Subtabs items={[{key: 'locations', label: 'Locations'}, {key: 'book', label: 'Book Number'}, {key: 'leaf', label: 'Leaf Number'}]} selected={kind} onSelect={key => {setKind(key); setQuery('');}} className="prof-subtab-btn"/>
    <div className="prof-field legacy-search-field"><label htmlFor="legacySearch">{kind === 'locations' ? 'Location' : kind === 'book' ? 'Book Number' : 'Leaf Number'}</label>
      <input id="legacySearch" value={q} onChange={e => setQuery(e.target.value)} placeholder={`Enter ${kind === 'locations' ? 'location' : kind === 'book' ? 'book number' : 'leaf number'}`}/></div>
    {error && <p role="alert">Unable to search records.</p>}
    {!!q.trim() && <div className="pl-table-wrap"><table className="pl-table"><thead><tr>{(kind === 'locations' ? ['Name', 'Mobile', 'Place'] : ['Number', 'Type', 'Status']).map(label => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>{data.map((item, index) => <tr key={index}>{(kind === 'locations' ? [item.name, item.mobile, item.place] : [item.number, item.type, item.status]).map((value, i) => <td key={i}>{value || '—'}</td>)}</tr>)}
        {!data.length && !error && <tr><td colSpan={3} className="legacy-empty">No matching records</td></tr>}</tbody></table></div>}</section>;
}

export function LegacyScreens({tab, profiles}: {tab: LegacyTab; profiles: ReactNode}) {
  switch (tab) {
    case 'Overview': return <Overview/>;
    case 'Contacts': return <Contacts profiles={profiles}/>;
    case 'Inventory': return <Inventory/>;
    case 'Transactions': return <Transactions/>;
    case 'Accounts': return <section className="prof-panel cb-panel"><RecordTable kind="handovers"/></section>;
    case 'Management': return <Management/>;
    case 'Resources': return <section className="card v223resources"><h3>Resources</h3><RecordTable kind="officeStocks220"/></section>;
    case 'Search': return <Search/>;
  }
}
