import { useRef, useState, type FormEvent } from "react";
import { useDispatch } from "react-redux";
import {
  api,
  useCreateProfileMutation,
  useDepartmentsQuery,
  useLoginMutation,
  useLogoutMutation,
  useMeQuery,
  usePaymentsQuery,
  usePermissionsQuery,
  useProfilesQuery,
  useProfileCountQuery,
  useReceiveMutation,
  useSwitchDepartmentMutation,
  type Permissions,
  type Profile,
} from "../store";
import { LegacyScreens, legacyTabs, type LegacyTab } from "./LegacyScreens";
import { AdminPanel } from "./AdminPanel";
import { OwnProfile, ProfileWorkspace, SlrPanel } from "./Part02";
import { BookIssuePanel } from "./Part03";
import { FinancePanel, NonFieldBillPanel } from "./Part04";
import { SearchPanel } from "./Part02";
import { DigitalBookInventoryPanel, DigitalPaymentPanel } from "./Part07";
import { HandoverPanel } from "./Part09";
import { InventoryBoxesPanel } from "./Part05";
import { errorMessage } from "../utils/errors";

type Tab =
  | LegacyTab
  | "Profile"
  | "Inventory"
  | "Book Issue"
  | "Bills"
  | "Search"
  | "Digital Payment"
  | "Payments"
  | "Handover";
const displayMoney = (paise: number) =>
  (paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
const today = () =>
  new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date());
export function App() {
  const { data: user, isLoading } = useMeQuery();
  const [tab, setTab] = useState<Tab>("Overview");
  const [adminOpen, setAdminOpen] = useState(false);
  const [logout] = useLogoutMutation();
  const [switchDepartment] = useSwitchDepartmentMutation();
  const dispatch = useDispatch();
  const readOnly = user?.mode === "legacy-readonly";
  const { data: permissions } = usePermissionsQuery(undefined, {
    skip: !user || readOnly,
  });
  const { data: departments = [], isLoading: departmentsLoading } = useDepartmentsQuery(undefined, {
    skip: !user || readOnly || !user?.departmentIds?.length,
  });
  if (isLoading)
    return <main className="main-container">Loading saved data…</main>;
  if (!user) return <Login />;
  if (!readOnly && user.role !== 'admin' && !user.activeDepartmentId)
    return departmentsLoading ? <main className="main-container">Loading Departments…</main> : <DepartmentSelection departments={departments.filter(item => user.departmentIds?.includes(item.id))} onSelect={async id => {
      await switchDepartment(id).unwrap();
      dispatch(api.util.resetApiState());
    }} onLogout={async () => {await logout().unwrap(); dispatch(api.util.resetApiState());}}/>;
  const effectivePermissions: Permissions = {
    activeDepartmentId: permissions?.activeDepartmentId ?? null,
    profileId: permissions?.profileId ?? null,
    category: permissions?.category ?? null,
    isAdmin: permissions?.isAdmin ?? false,
    restrictedProfileOnly: permissions?.restrictedProfileOnly ?? false,
    visible: permissions?.visible ?? [],
    operable: permissions?.operable ?? [],
  };
  const visibleFor = (node: string) =>
    effectivePermissions.visible.includes(node) ||
    effectivePermissions.visible.some((value) => value.startsWith(`${node}.`));
  const standardTabs = (
    [
      ["Overview", "overview"],
      ["Profile", "contacts.profile"],
      ["Inventory", "inventory"],
      ["Book Issue", "inventory.bookIssues"],
      ["Bills", "transactions.bills"],
      ["Digital Payment", "transactions.digitalPayment"],
      ["Search", "search"],
      ["Payments", "transactions.payments"],
      ["Handover", "accounts.handovers"],
    ] as const
  )
    .filter(([name, node]) => {
      if (!visibleFor(node)) return false;
      if (effectivePermissions.category === "cashier")
        return name === "Handover";
      if (
        name === "Digital Payment" &&
        effectivePermissions.category === "other"
      )
        return false;
      return true;
    })
    .map(([name]) => name);
  const selectedTab = readOnly
    ? tab
    : standardTabs.includes(tab as (typeof standardTabs)[number])
      ? tab
      : standardTabs[0];
  const showAdmin =
    adminOpen || (!readOnly && !standardTabs.length && user.role === "admin");
  return (
    <>
      <header className="app-header">
        <div className="header-inner">
          <div>
            <h1 className="header-title brand-serif">
              CM Memorial Centre Madavoor
            </h1>
            <p className="header-sub">Accounts And Receipt Management</p>
          </div>
          <div className="clock-box">
            {user.role === "admin" && (
              <button
                type="button"
                aria-label="Administration"
                onClick={() => setAdminOpen((value) => !value)}
              >
                Administration
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                void logout()
                  .unwrap()
                  .then(() => {
                    dispatch(api.util.resetApiState());
                    setAdminOpen(false);
                  })
              }
            >
              Logout
            </button>
            {!readOnly && (user.departmentIds?.length ?? 0) > 1 && (
              <select
                aria-label="Active Department"
                value={user.activeDepartmentId ?? ""}
                onChange={(e) => {
                  if (e.target.value)
                    void switchDepartment(e.target.value)
                      .unwrap()
                      .then(() => dispatch(api.util.resetApiState()));
                }}
              >
                <option value="">Select Department</option>
                {departments
                  .filter((item) => user.departmentIds?.includes(item.id))
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </select>
            )}
            <div className="clock-time">{user.username}</div>
            {!readOnly && user.activeDepartmentId && <div>{departments.find(item => item.id === user.activeDepartmentId)?.name ?? 'Active Department'}</div>}
            <div className="clock-date">{today()}</div>
          </div>
        </div>
        <div className="nav-wrap">
          <nav className="nav-bar" aria-label="Main navigation">
            {(readOnly ? legacyTabs : standardTabs).map((name) => (
              <button
                className={`tab-btn ${selectedTab === name && !showAdmin ? "active" : ""}`}
                key={name}
                type="button"
                onClick={() => {
                  setTab(name);
                  setAdminOpen(false);
                }}
              >
                {name}
              </button>
            ))}
          </nav>
        </div>
      </header>
      <main className="main-container">
        {readOnly && (
          <p className="legacy-readonly-notice" role="status">
            Original database — read-only access. Saving and payments require
            the verified migration.
          </p>
        )}
        {showAdmin ? (
          <AdminPanel readOnly={readOnly} />
        ) : readOnly ? (
          <LegacyScreens
            tab={
              legacyTabs.includes(tab as LegacyTab)
                ? (tab as LegacyTab)
                : "Overview"
            }
            profiles={<Profiles readOnly />}
          />
        ) : selectedTab === "Overview" ? (
          <Overview />
        ) : selectedTab === "Profile" ? (
          <Profiles readOnly={false} permissions={effectivePermissions} />
        ) : selectedTab === "Inventory" ? (
          <InventoryPanel permissions={effectivePermissions} />
        ) : selectedTab === "Book Issue" ? (
          <BookIssuePanel permissions={effectivePermissions} />
        ) : selectedTab === "Bills" ? (
          <BillsPanel permissions={effectivePermissions} />
        ) : selectedTab === "Search" ? (
          <SearchPanel permissions={effectivePermissions} />
        ) : selectedTab === "Digital Payment" ? (
          <DigitalPaymentPanel permissions={effectivePermissions} />
        ) : selectedTab === "Payments" ? (
          <Payments />
        ) : selectedTab === "Handover" ? (
          <HandoverPanel />
        ) : (
          <p>No access has been configured for this Department.</p>
        )}
      </main>
    </>
  );
}

function DepartmentSelection({departments, onSelect, onLogout}: {departments: {id: string; name: string}[];
  onSelect: (id: string) => Promise<void>; onLogout: () => Promise<void>}) {
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setLoading(true);
    try {await onSelect(selected); setError('');} catch (reason) {setError(errorMessage(reason));}
    finally {setLoading(false);}
  }
  return <main className="main-container"><section className="prof-panel login-panel">
    <h1>Select Department</h1>
    {departments.length ? <form onSubmit={e => void submit(e)}>
      <label className="prof-field">Your authorized Department<select aria-label="Select Department" value={selected} onChange={e => setSelected(e.target.value)} required>
        <option value="">Select Department</option>{departments.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label><button className="prof-save-btn" disabled={!selected || loading}>Open Department</button>
    </form> : <p>No authorized active Department is available. Ask an administrator to assign one.</p>}
    <button type="button" onClick={() => void onLogout()}>Logout</button>
    {error && <p role="alert">{error}</p>}
  </section></main>;
}

function Login() {
  const [login, { isLoading }] = useLoginMutation();
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    try {
      await login({
        username: String(values.get("username")),
        password: String(values.get("password")),
      }).unwrap();
      setError("");
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }
  return (
    <main className="main-container">
      <section className="prof-panel login-panel">
        <h1>CM Memorial Centre Madavoor</h1>
        <p>Accounts And Receipt Management</p>
        <form onSubmit={(e) => void submit(e)}>
          <div className="prof-field">
            <label htmlFor="username">Email or username</label>
            <input
              id="username"
              name="username"
              required
              autoComplete="username"
            />
          </div>
          <div className="prof-field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
            />
          </div>
          <button className="prof-save-btn" disabled={isLoading}>
            Login
          </button>
          {error && <p role="alert">{error}</p>}
        </form>
      </section>
    </main>
  );
}

function Overview() {
  const { data } = useProfileCountQuery();
  return (
    <section className="ov-section-wrap">
      <div className="ov-grid">
        <div className="ov-card ov-profile static-card">
          <div className="ov-title">Profile</div>
          <div className="ov-big-num">{data?.count ?? "—"}</div>
        </div>
      </div>
    </section>
  );
}

function BillsPanel({ permissions }: { permissions: Permissions }) {
  const canBills =
    permissions.visible.includes("transactions.bills") ||
    permissions.visible.some((node) => node.startsWith("transactions.bills."));
  const [mode, setMode] = useState<"field" | "nonfield">("field");
  if (!canBills)
    return (
      <section className="prof-panel">
        <p role="alert">Bill access is not configured for this Department.</p>
      </section>
    );
  return (
    <section className="prof-panel">
      <div className="prof-top-bar">
        <strong>Create Bill</strong>
      </div>
      <div className="prof-subtabs-bar">
        <button
          type="button"
          className={`prof-subtab-btn ${mode === "field" ? "active" : ""}`}
          onClick={() => setMode("field")}
        >
          Field / Field Executive
        </button>
        {permissions.isAdmin && (
          <button
            type="button"
            className={`prof-subtab-btn ${mode === "nonfield" ? "active" : ""}`}
            onClick={() => setMode("nonfield")}
          >
            Non Field / Other Departments
          </button>
        )}
      </div>
      {mode === "field" || !permissions.isAdmin ? (
        <FinancePanel permissions={permissions} />
      ) : (
        <NonFieldBillPanel permissions={permissions} />
      )}
    </section>
  );
}
function InventoryPanel({ permissions }: { permissions: Permissions }) {
  const boxes = permissions.visible.some(
    (node) => node === "inventory.boxes" || node.startsWith("inventory.boxes."),
  );
  const digital =
    permissions.isAdmin &&
    permissions.visible.some(
      (node) =>
        node === "inventory.digitalBooks" ||
        node.startsWith("inventory.digitalBooks."),
    );
  const [section, setSection] = useState<"boxes" | "digital">("boxes");
  return (
    <section className="prof-panel">
      <div className="prof-subtabs-bar">
        {boxes && (
          <button type="button" onClick={() => setSection("boxes")}>
            Boxes
          </button>
        )}
        {digital && (
          <button type="button" onClick={() => setSection("digital")}>
            Digital Books
          </button>
        )}
      </div>
      {(section === "boxes" && boxes) || !digital ? (
        <InventoryBoxesPanel permissions={permissions} />
      ) : (
        <DigitalBookInventoryPanel />
      )}
    </section>
  );
}
function Profiles({
  readOnly,
  permissions,
}: {
  readOnly: boolean;
  permissions?: Permissions;
}) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const ownOnly = !!permissions?.restrictedProfileOnly;
  const { data: profiles = [] } = useProfilesQuery(search, { skip: ownOnly });
  const { data: departments = [] } = useDepartmentsQuery(undefined, {
    skip: readOnly,
  });
  const { data: currentPermissions } = usePermissionsQuery(undefined, {
    skip: readOnly,
  });
  const [create, { isLoading }] = useCreateProfileMutation();
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    try {
      await create({
        name: String(values.get("name")),
        mobile: String(values.get("mobile")),
        departmentId: String(values.get("departmentId")),
      }).unwrap();
      form.reset();
      setError("");
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }
  if (ownOnly && permissions) return <OwnProfile permissions={permissions} />;
  if (selected && permissions)
    return (
      <ProfileWorkspace
        profileId={selected}
        permissions={permissions}
        onBack={() => setSelected(null)}
      />
    );
  return (
    <section className="prof-panel">
      <div className="prof-top-bar">
        <strong>Profile</strong>
      </div>
      <div className="prof-search-row">
        <div className="prof-search-wrap">
          <input
            className="prof-search-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search profile name..."
            aria-label="Search profiles"
          />
        </div>
      </div>
      <div className="prof-all-grid">
        {profiles.map((p) =>
          permissions &&
          currentPermissions?.visible.includes("contacts.profile") ? (
            <button
              type="button"
              className="prof-mini-card"
              key={p.id}
              onClick={() => setSelected(p.id)}
            >
              <div className="prof-mini-name">{p.name}</div>
              <div className="prof-mini-mob">
                {p.mobile} · {p.status}
              </div>
            </button>
          ) : (
            <div className="prof-mini-card" key={p.id}>
              <div className="prof-mini-name">{p.name}</div>
              <div className="prof-mini-mob">
                {p.mobile} · {p.status}
              </div>
            </div>
          ),
        )}
      </div>
      {!readOnly &&
        permissions?.visible.includes("contacts.profile.create") && (
          <form
            className="prof-subcontent-box"
            onSubmit={(e) => void submit(e)}
          >
            <div className="prof-sub-toolbar">
              <strong>New Profile</strong>
            </div>
            <div className="prof-form-grid">
              <div className="prof-field">
                <label htmlFor="newName">Name *</label>
                <input name="name" id="newName" required />
              </div>
              <div className="prof-field">
                <label htmlFor="newMobile">Mobile *</label>
                <input name="mobile" id="newMobile" required />
              </div>
              <div className="prof-field">
                <label htmlFor="profileDepartment">Department *</label>
                <select name="departmentId" id="profileDepartment" required>
                  <option value="">Select</option>
                  {departments.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <button className="prof-save-btn" disabled={isLoading}>
              Save
            </button>
            {error && <p role="alert">{error}</p>}
          </form>
        )}
    </section>
  );
}

function Payments() {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Profile | null>(null);
  const { data: profiles = [] } = useProfilesQuery(search);
  const { data: rows = [] } = usePaymentsQuery(selected?.id ?? "", {
    skip: !selected,
  });
  const [receive, { isLoading }] = useReceiveMutation();
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const pending = useRef<{ fingerprint: string; id: string } | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) {
      setError("Select an active Profile from the name list.");
      return;
    }
    const form = event.currentTarget;
    const values = new FormData(form);
    const payload = {
      profileId: selected.id,
      date: String(values.get("date")),
      cashAmount: String(values.get("cashAmount")),
      voucherAmount: String(values.get("voucherAmount")),
      note: String(values.get("note")),
      description: String(values.get("description")),
    };
    const fingerprint = JSON.stringify(payload);
    if (pending.current?.fingerprint !== fingerprint)
      pending.current = { fingerprint, id: crypto.randomUUID() };
    try {
      await receive({ operationId: pending.current.id, ...payload }).unwrap();
      pending.current = null;
      setError("");
      setSuccess(`Payment added for ${selected.name}. Partner Ledger updated.`);
      form.reset();
    } catch (reason) {
      setSuccess("");
      setError(errorMessage(reason));
    }
  }
  return (
    <section className="prof-panel pay-panel">
      <div className="prof-subtabs-bar">
        <button type="button" className="pay-subtab-btn active">
          Receive
        </button>
      </div>
      <form className="prof-subcontent-box" onSubmit={(e) => void submit(e)}>
        <h2>Receive</h2>
        <div className="prof-form-grid">
          <div className="prof-field">
            <label htmlFor="paymentDate">Date</label>
            <input
              id="paymentDate"
              name="date"
              defaultValue={today()}
              placeholder="DD/MM/YYYY"
              required
            />
          </div>
          <div className="prof-field">
            <label htmlFor="profileSearch">Profile Name *</label>
            <input
              id="profileSearch"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setSelected(null);
              }}
              placeholder="Search profile name..."
              autoComplete="off"
            />
            {search && !selected && (
              <div className="prof-dropdown">
                {profiles
                  .filter((p) => p.status !== "Archive")
                  .map((p) => (
                    <button
                      className="prof-dd-item"
                      type="button"
                      key={p.id}
                      onClick={() => {
                        setSelected(p);
                        setSearch(p.name);
                      }}
                    >
                      {p.name} · {p.mobile}
                    </button>
                  ))}
              </div>
            )}
          </div>
          <div className="prof-field">
            <label>Mobile Number *</label>
            <input value={selected?.mobile ?? ""} readOnly />
          </div>
          <div className="prof-field">
            <label htmlFor="description">Description</label>
            <input id="description" name="description" />
          </div>
          <div className="prof-field">
            <label htmlFor="cashAmount">Cash</label>
            <input id="cashAmount" name="cashAmount" inputMode="decimal" />
          </div>
          <div className="prof-field">
            <label htmlFor="voucherAmount">Voucher</label>
            <input
              id="voucherAmount"
              name="voucherAmount"
              inputMode="decimal"
            />
          </div>
        </div>
        <div className="prof-field">
          <label htmlFor="paymentNote">Note (Optional)</label>
          <textarea id="paymentNote" name="note" />
        </div>
        <button type="submit" className="prof-save-btn" disabled={isLoading}>
          Add Payment
        </button>
        {error && <p role="alert">{error}</p>}
        {success && <p role="status">{success}</p>}
      </form>
      {selected && (
        <section className="pl-sheet-box">
          <h3>Profile Payments Sheet</h3>
          <div className="pl-table-wrap">
            <table className="pl-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Name</th>
                  <th>Advance</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>{row.date}</td>
                    <td>{row.name}</td>
                    <td>{displayMoney(row.totalAdvancePaise)}</td>
                    <td>{row.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </section>
  );
}
