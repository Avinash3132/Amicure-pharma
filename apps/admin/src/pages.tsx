import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  ArrowRight,
  RefreshCw,
  Plus,
  Search,
  Download,
  ShieldCheck,
  Store,
  Package,
  Clock3,
  Wallet,
  CheckCircle2,
  AlertCircle,
  Upload,
  LockKeyhole,
} from "lucide-react";
import type { AdminIdentity, AdminOverview } from "@amicure/shared";
import { api, command, exportAudit } from "./api";
import {
  ActionForm,
  Badge,
  date,
  Dialog,
  Empty,
  ErrorNotice,
  Field,
  label,
  Loading,
  money,
  PageHeading,
  Pager,
} from "./components";

function useData<T = any>(path: string) {
  return useQuery<T>({
    queryKey: [path],
    queryFn: () => api<T>(path),
    refetchInterval: 60_000,
  });
}
function useAction() {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(null),
    [notice, setNotice] = useState("");
  async function execute(fn: () => Promise<any>, message = "Changes saved.") {
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      const result = await fn();
      setNotice(message);
      await client.invalidateQueries();
      return result;
    } catch (e) {
      setError(e);
      throw e;
    } finally {
      setBusy(false);
    }
  }
  return {
    busy,
    error,
    notice,
    execute,
    clear: () => {
      setError(null);
      setNotice("");
    },
  };
}
function Notice({ children }: { children: ReactNode }) {
  return children ? (
    <div className="success-notice" role="status">
      <CheckCircle2 size={17} />
      {children}
    </div>
  ) : null;
}
function Toolbar({
  q,
  setQ,
  children,
}: {
  q?: string;
  setQ?: (s: string) => void;
  children?: ReactNode;
}) {
  return (
    <div className="toolbar">
      {setQ && (
        <label className="search">
          <Search size={17} />
          <input
            aria-label="Search records"
            placeholder="Search records…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
      )}
      <div className="toolbar-controls">{children}</div>
    </div>
  );
}
function DataPanel({
  query,
  children,
  empty = "No records found",
}: {
  query: any;
  children: ReactNode;
  empty?: string;
}) {
  if (query.isPending) return <Loading />;
  if (query.error)
    return <ErrorNotice error={query.error} retry={() => query.refetch()} />;
  if (!query.data?.data?.length) return <Empty title={empty} />;
  return <>{children}</>;
}
const short = (id: string) => `#${id.slice(-8).toUpperCase()}`;

export function Overview({ name }: { name: string }) {
  const q = useData<AdminOverview>("/overview"),
    recent = useData("/orders?limit=5");
  if (q.isPending) return <Loading />;
  if (q.error || !q.data)
    return <ErrorNotice error={q.error} retry={() => q.refetch()} />;
  const { counts, finance, series } = q.data;
  const stats = [
    {
      title: "Active orders",
      value: counts.activeOrders.toLocaleString("en-IN"),
      note: "Across all fulfilment stages",
      icon: Package,
    },
    {
      title: "Completed orders",
      value: counts.delivered.toLocaleString("en-IN"),
      note: "Delivered to customers",
      icon: CheckCircle2,
    },
    {
      title: "Pending partners",
      value: counts.pendingStores.toLocaleString("en-IN"),
      note: "Awaiting licence review",
      icon: Store,
    },
    {
      title: "Net captured",
      value: money(finance.netPaise),
      note: "Online captures less refunds",
      icon: Wallet,
    },
  ];
  const max = Math.max(1, ...series.map((x) => x.orders));
  return (
    <>
      <PageHeading
        eyebrow="YOUR OPERATIONS, AT A GLANCE"
        title={`Hello, ${name.split(" ")[0]}.`}
        description="A clear view of the care moving through your network."
        actions={
          <button className="button" onClick={() => q.refetch()}>
            <RefreshCw size={15} />
            Refresh
          </button>
        }
      />
      <div className="overview-top">
        <section className="welcome-panel">
          <div>
            <span className="hero-tag">
              <span />
              AMICURE OPERATIONS
            </span>
            <h2>
              Small details.
              <br />
              Better care.
            </h2>
            <p>
              Keep partners verified, orders moving
              <br />
              and every decision accountable.
            </p>
            <Link className="hero-link" to="/orders">
              Open order workspace <ArrowUpRight size={17} />
            </Link>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="orbit orbit-one" />
            <div className="orbit orbit-two" />
            <div className="care-cross">+</div>
            <span className="art-pill one" />
            <span className="art-pill two" />
            <div className="art-seal">
              <ShieldCheck size={23} />
            </div>
          </div>
        </section>
        <section className="panel attention">
          <div className="panel-heading">
            <h2>Needs your attention</h2>
            <span className="count-chip">
              {counts.pendingStores + counts.refundDue + counts.reviewRequests}
            </span>
          </div>
          <Link to="/pharmacies">
            <span className="attention-icon">
              <Store size={18} />
            </span>
            <div>
              <strong>Partner approvals</strong>
              <small>Verify applications before activation</small>
            </div>
            <b>{counts.pendingStores}</b>
            <Chevron />
          </Link>
          <Link to="/orders?exception=refund_due">
            <span className="attention-icon amber">
              <Wallet size={18} />
            </span>
            <div>
              <strong>Refunds to investigate</strong>
              <small>Captured after a payment hold ended</small>
            </div>
            <b>{counts.refundDue}</b>
            <Chevron />
          </Link>
          <Link to="/payments">
            <span className="attention-icon">
              <Clock3 size={18} />
            </span>
            <div>
              <strong>Review requests</strong>
              <small>Operator decisions awaiting follow-up</small>
            </div>
            <b>{counts.reviewRequests}</b>
            <Chevron />
          </Link>
        </section>
      </div>
      <div className="stats-grid">
        {stats.map(({ title, value, note, icon: Icon }) => (
          <section className="stat-card" key={title}>
            <div>
              <span>{title}</span>
              <Icon size={18} />
            </div>
            <strong>{value}</strong>
            <small>{note}</small>
          </section>
        ))}
      </div>
      <div className="dashboard-grid">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Order activity</h2>
              <p>Last 14 days · IST</p>
            </div>
            <span className="chart-key">
              <span />
              Orders created
            </span>
          </div>
          <div
            className="bar-chart"
            role="img"
            aria-label={series
              .map((x) => `${x.day}: ${x.orders} orders`)
              .join("; ")}
          >
            {series.map((x, i) => (
              <div className="bar-group" key={x.day}>
                <span className="bar-value">{x.orders || ""}</span>
                <div
                  className="bar"
                  style={{
                    height: `${Math.max(x.orders ? 4 : 0, (x.orders / max) * 130)}px`,
                  }}
                  title={`${x.day}: ${x.orders}`}
                />
                <small>{i % 2 === 0 ? x.day.slice(-2) : ""}</small>
              </div>
            ))}
          </div>
          {!series.some((x) => x.orders) && (
            <p className="chart-empty">No orders recorded in this period.</p>
          )}
        </section>
        <section className="panel network">
          <div className="panel-heading">
            <h2>Workspace readiness</h2>
            <ShieldCheck size={19} />
          </div>
          <p>
            Live records come from the shared backend. Dependent modules stay
            closed until ready.
          </p>
          {q.data.capabilities.slice(0, 5).map((c) => (
            <div key={c.id}>
              <span>{c.label}</span>
              <Badge value={c.available ? "available" : "pending"} />
            </div>
          ))}
          <Link to="/operations" className="text-link">
            View dependencies <ArrowRight size={15} />
          </Link>
        </section>
      </div>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Recent orders</h2>
            <p>Latest activity across partner pharmacies</p>
          </div>
          <Link to="/orders" className="text-link">
            View all orders <ArrowUpRight size={15} />
          </Link>
        </div>
        <DataPanel query={recent} empty="Your first orders will appear here">
          <OrderTable rows={recent.data?.data ?? []} />
        </DataPanel>
      </section>
      <p className="updated">
        Updated {date(q.data.generatedAt)} · Figures reflect recorded data, not
        projected revenue.
      </p>
    </>
  );
}
function Chevron() {
  return <ArrowUpRight size={15} className="muted" />;
}
function OrderTable({ rows }: { rows: any[] }) {
  return (
    <div
      className="table-wrap"
      tabIndex={0}
      role="region"
      aria-label="Scrollable records"
    >
      <table>
        <thead>
          <tr>
            <th>Order</th>
            <th>Pharmacy</th>
            <th>Status</th>
            <th>Payment</th>
            <th>Total</th>
            <th>Created</th>
            <th>
              <span className="sr-only">Open</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row._id}>
              <td>
                <Link className="record-link" to={`/orders/${row._id}`}>
                  {short(row._id)}
                </Link>
              </td>
              <td>{row.storeName}</td>
              <td>
                <Badge value={row.state} />
              </td>
              <td>
                <Badge value={row.paymentState} />
              </td>
              <td className="numeric">{money(row.totals?.payablePaise)}</td>
              <td className="muted">{date(row.createdAt)}</td>
              <td>
                <Link
                  aria-label={`Open order ${short(row._id)}`}
                  to={`/orders/${row._id}`}
                >
                  <ArrowUpRight size={16} />
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function Orders() {
  const location = useLocation();
  const id = location.pathname.split("/")[2];
  const [q, setQ] = useState(""),
    [status, setStatus] = useState(""),
    [exception, setException] = useState(
      new URLSearchParams(location.search).get("exception") ?? "",
    ),
    [cursor, setCursor] = useState("");
  const path = `/orders?${new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}), ...(exception ? { exception } : {}), ...(cursor ? { cursor } : {}) })}`;
  const data = useData(path);
  if (id) return <OrderDetail id={id} />;
  return (
    <>
      <PageHeading
        title="Orders"
        description="Review fulfilment, payment status and exceptions in one place."
      />
      <section className="panel">
        <Toolbar
          q={q}
          setQ={(s) => {
            setQ(s);
            setCursor("");
          }}
        >
          <select
            aria-label="Order status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setCursor("");
            }}
          >
            <option value="">All statuses</option>
            {[
              "PENDING_PRESCRIPTION",
              "PENDING_PAYMENT",
              "PLACED",
              "ACCEPTED",
              "PACKED",
              "OUT_FOR_DELIVERY",
              "DELIVERED",
              "CANCELLED",
              "EXPIRED",
            ].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <select
            aria-label="Exception filter"
            value={exception}
            onChange={(e) => {
              setException(e.target.value);
              setCursor("");
            }}
          >
            <option value="">All orders</option>
            <option value="stuck">No progress for 15 minutes</option>
            <option value="refund_due">Refund due</option>
          </select>
        </Toolbar>
        <small className="table-hint">
          Search by full order ID. All times are IST.
        </small>
        <DataPanel query={data}>
          <OrderTable rows={data.data?.data ?? []} />
        </DataPanel>
        <Pager
          cursor={cursor}
          nextCursor={data.data?.meta.nextCursor}
          more={data.data?.meta.hasMore}
          setCursor={setCursor}
        />
      </section>
    </>
  );
}
function OrderDetail({ id }: { id: string }) {
  const data = useData(`/orders/${id}`),
    action = useAction();
  const [kind, setKind] = useState("");
  if (data.isPending) return <Loading />;
  if (!data.data || data.error) return <ErrorNotice error={data.error} />;
  const row = data.data;
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await action.execute(
        () =>
          command(`/orders/${id}/requests`, {
            kind,
            reason: f.get("reason"),
            version: row.version,
            ...(kind === "REFUND"
              ? { amountPaise: Math.round(Number(f.get("amount")) * 100) }
              : {}),
          }),
        "Request recorded for review. No financial or fulfilment change has been executed.",
      );
      setKind("");
    } catch {
      /* shown inline */
    }
  };
  return (
    <>
      <Link className="text-link" to="/orders">
        ← Back to orders
      </Link>
      <PageHeading
        eyebrow="ORDER WORKSPACE"
        title={short(id)}
        description={`${row.storeName} · Created ${date(row.createdAt)}`}
        actions={<Badge value={row.state} />}
      />
      <Notice>{action.notice}</Notice>
      <div className="detail-grid">
        <section className="panel">
          <div className="panel-heading">
            <h2>Order items</h2>
            <Badge
              value={
                row.requiresPrescription
                  ? "Prescription required"
                  : "No prescription flag"
              }
            />
          </div>
          <div
            className="table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Scrollable records"
          >
            <table>
              <thead>
                <tr>
                  <th>Medicine</th>
                  <th>Quantity</th>
                  <th>Line total</th>
                </tr>
              </thead>
              <tbody>
                {row.items.map((x: any) => (
                  <tr key={x.medicineId}>
                    <td>{x.name}</td>
                    <td>{x.quantity}</td>
                    <td>{money(x.linePaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="totals">
            <span>Order total</span>
            <strong>{money(row.totals.payablePaise)}</strong>
          </div>
        </section>
        <section className="panel padded">
          <h2>Payment summary</h2>
          <Badge value={row.paymentState} />
          <dl>
            <dt>Captured</dt>
            <dd>{money(row.payment?.capturedPaise)}</dd>
            <dt>Refunded</dt>
            <dd>{money(row.payment?.refundedPaise)}</dd>
            <dt>Refund due</dt>
            <dd>{money(row.refundDuePaise)}</dd>
          </dl>
          <p className="hint">
            Actions below create audited review requests. They do not bypass the
            order service or issue money.
          </p>
          <div className="stack-buttons">
            <button
              className="button"
              onClick={() => {
                action.clear();
                setKind("REFUND");
              }}
            >
              Request refund review
            </button>
            <button
              className="button"
              onClick={() => {
                action.clear();
                setKind("CANCEL");
              }}
            >
              Request cancellation review
            </button>
            <button
              className="button"
              onClick={() => {
                action.clear();
                setKind("ESCALATE");
              }}
            >
              Escalate an exception
            </button>
          </div>
        </section>
      </div>
      <section className="panel padded">
        <h2>Order timeline</h2>
        <ol className="timeline">
          {row.timeline.map((x: any, i: number) => (
            <li key={i}>
              <span />
              <div>
                <strong>{label(x.state)}</strong>
                <small>{date(x.at)}</small>
              </div>
            </li>
          ))}
        </ol>
      </section>
      <section className="panel padded">
        <h2>Review requests</h2>
        {row.requests.length ? (
          row.requests.map((x: any) => (
            <div className="record-row" key={x._id}>
              <strong>{label(x.kind)}</strong>
              <span>{x.reason}</span>
              <Badge value={x.status} />
            </div>
          ))
        ) : (
          <Empty title="No review requests" />
        )}
      </section>
      {kind && (
        <Dialog title={label(kind) + " review"} close={() => setKind("")}>
          <ActionForm
            onSubmit={submit}
            busy={action.busy}
            error={action.error}
            submit="Record review request"
          >
            {kind === "REFUND" && (
              <Field label="Amount in rupees">
                <input
                  name="amount"
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                />
              </Field>
            )}
            <Field
              label="Reason"
              hint="Keep patient details out of operational notes."
            >
              <textarea name="reason" minLength={8} maxLength={300} required />
            </Field>
            <p className="hint">
              The shared order/payment state remains unchanged until the owning
              workflow executes an authorized command.
            </p>
          </ActionForm>
        </Dialog>
      )}
    </>
  );
}

export function Pharmacies() {
  const [q, setQ] = useState(""),
    [status, setStatus] = useState(""),
    [cursor, setCursor] = useState(""),
    [selected, setSelected] = useState<any>(null);
  const data = useData(
      `/pharmacies?${new URLSearchParams({ q, ...(status ? { status } : {}), ...(cursor ? { cursor } : {}) })}`,
    ),
    action = useAction();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await action.execute(() =>
        command(
          `/pharmacies/${selected._id}/status`,
          {
            status: selected.next,
            version: selected.__v ?? 0,
            reason: f.get("reason"),
            licenceVerified: f.get("verified") === "on",
          },
          "PATCH",
        ),
      );
      setSelected(null);
    } catch {
      /* shown inline */
    }
  }
  return (
    <>
      <PageHeading
        title="Partner pharmacies"
        description="Review licences and manage the stores serving your customers."
      />
      <Notice>{action.notice}</Notice>
      <section className="panel">
        <Toolbar
          q={q}
          setQ={(s) => {
            setQ(s);
            setCursor("");
          }}
        >
          <select
            value={status}
            aria-label="Pharmacy status"
            onChange={(e) => {
              setStatus(e.target.value);
              setCursor("");
            }}
          >
            <option value="">All pharmacies</option>
            <option value="pending">Pending review</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>
        </Toolbar>
        <DataPanel query={data}>
          <div
            className="table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Scrollable records"
          >
            <table>
              <thead>
                <tr>
                  <th>Pharmacy</th>
                  <th>Licence</th>
                  <th>Area</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {data.data?.data.map((x: any) => (
                  <tr key={x._id}>
                    <td>
                      <strong>{x.name}</strong>
                      <small className="cell-sub">{short(x._id)}</small>
                    </td>
                    <td>{x.licenseNumber}</td>
                    <td>
                      {x.address?.city}
                      <small className="cell-sub">{x.address?.zipCode}</small>
                    </td>
                    <td>
                      <Badge value={x.status} />
                    </td>
                    <td>
                      <button
                        className="button compact"
                        onClick={() => {
                          action.clear();
                          setSelected({
                            ...x,
                            next:
                              x.status === "active" ? "suspended" : "active",
                          });
                        }}
                      >
                        {x.status === "active" ? "Suspend" : "Review & approve"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataPanel>
        <Pager
          cursor={cursor}
          nextCursor={data.data?.meta.nextCursor}
          more={data.data?.meta.hasMore}
          setCursor={setCursor}
        />
      </section>
      {selected && (
        <Dialog
          title={`${selected.next === "active" ? "Approve" : "Suspend"} ${selected.name}`}
          close={() => setSelected(null)}
        >
          <ActionForm
            onSubmit={submit}
            busy={action.busy}
            error={action.error}
            submit="Confirm decision"
          >
            {selected.next === "active" && (
              <label className="checkbox">
                <input name="verified" type="checkbox" required />I have
                independently verified this pharmacy’s licence and approval
                evidence.
              </label>
            )}
            <Field label="Decision reason">
              <textarea name="reason" minLength={8} maxLength={300} required />
            </Field>
            {selected.next === "suspended" && (
              <p className="hint">
                Associated pharmacy staff will be suspended. Active orders still
                need operational follow-up.
              </p>
            )}
          </ActionForm>
        </Dialog>
      )}
    </>
  );
}

function medicineInput(f: FormData) {
  return {
    name: String(f.get("name")),
    genericName: String(f.get("genericName")),
    manufacturer: String(f.get("manufacturer")),
    packSize: String(f.get("packSize")),
    composition: String(f.get("composition"))
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean),
    mrpPaise: Math.round(Number(f.get("mrp")) * 100),
    rxRequired: f.get("rxRequired") === "on",
    ddiCovered: f.get("ddiCovered") === "on",
    status: String(f.get("status")),
    provenance: String(f.get("provenance")),
    isTestData: false,
  };
}
export function Catalog() {
  const [q, setQ] = useState(""),
    [cursor, setCursor] = useState(""),
    [selected, setSelected] = useState<any>(null),
    [importing, setImporting] = useState(false);
  const data = useData(
      `/medicines?${new URLSearchParams({ q, ...(cursor ? { cursor } : {}) })}`,
    ),
    action = useAction();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = medicineInput(new FormData(e.currentTarget));
    try {
      await action.execute(() =>
        selected._id
          ? command(
              `/medicines/${selected._id}`,
              { medicine: input, version: selected.__v ?? 0 },
              "PATCH",
            )
          : command("/medicines", input),
      );
      setSelected(null);
    } catch {
      /* shown inline */
    }
  }
  return (
    <>
      <PageHeading
        title="Medicine catalog"
        description="Maintain a reviewed, consistent catalog across the consumer portal."
        actions={
          <>
            <button className="button" onClick={() => setImporting(true)}>
              <Upload size={15} />
              Import CSV
            </button>
            <button
              className="button primary"
              onClick={() => {
                action.clear();
                setSelected({});
              }}
            >
              <Plus size={16} />
              Add medicine
            </button>
          </>
        }
      />
      <Notice>{action.notice}</Notice>
      <section className="panel">
        <Toolbar
          q={q}
          setQ={(s) => {
            setQ(s);
            setCursor("");
          }}
        />
        <DataPanel query={data}>
          <div
            className="table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Scrollable records"
          >
            <table>
              <thead>
                <tr>
                  <th>Medicine</th>
                  <th>Pack</th>
                  <th>MRP</th>
                  <th>Review flags</th>
                  <th>Status</th>
                  <th>Edit</th>
                </tr>
              </thead>
              <tbody>
                {data.data?.data.map((x: any) => (
                  <tr key={x._id}>
                    <td>
                      <strong>{x.name}</strong>
                      <small className="cell-sub">
                        {x.manufacturer || x.genericName}
                      </small>
                    </td>
                    <td>{x.packSize || "—"}</td>
                    <td>{money(Math.round((x.mrp ?? 0) * 100))}</td>
                    <td>
                      {x.rxRequired && <Badge value="Rx required" />}
                      {x.isTestData && <Badge value="Test data" />}
                      {!x.ddiCovered && (
                        <small className="cell-sub">DDI review required</small>
                      )}
                    </td>
                    <td>
                      <Badge value={x.status} />
                    </td>
                    <td>
                      <button
                        className="button compact"
                        onClick={() => {
                          action.clear();
                          setSelected(x);
                        }}
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataPanel>
        <Pager
          cursor={cursor}
          nextCursor={data.data?.meta.nextCursor}
          more={data.data?.meta.hasMore}
          setCursor={setCursor}
        />
      </section>
      {selected && (
        <Dialog
          title={selected._id ? "Edit medicine" : "Add medicine"}
          close={() => setSelected(null)}
        >
          <ActionForm onSubmit={submit} busy={action.busy} error={action.error}>
            <Field label="Medicine name">
              <input
                name="name"
                defaultValue={selected.name}
                minLength={2}
                maxLength={150}
                required
              />
            </Field>
            <div className="form-grid">
              <Field label="Generic name">
                <input
                  name="genericName"
                  defaultValue={selected.genericName ?? ""}
                />
              </Field>
              <Field label="Manufacturer">
                <input
                  name="manufacturer"
                  defaultValue={selected.manufacturer ?? ""}
                />
              </Field>
              <Field label="Pack size">
                <input name="packSize" defaultValue={selected.packSize ?? ""} />
              </Field>
              <Field label="MRP in rupees">
                <input
                  name="mrp"
                  type="number"
                  min="0"
                  step="0.01"
                  defaultValue={selected.mrp ?? 0}
                  required
                />
              </Field>
            </div>
            <Field label="Composition, separated by commas">
              <input
                name="composition"
                defaultValue={selected.composition?.join(", ") ?? ""}
              />
            </Field>
            <div className="check-row">
              <label className="checkbox">
                <input
                  name="rxRequired"
                  type="checkbox"
                  defaultChecked={selected.rxRequired}
                />
                Prescription required
              </label>
              <label className="checkbox">
                <input
                  name="ddiCovered"
                  type="checkbox"
                  defaultChecked={selected.ddiCovered}
                />
                Licensed DDI coverage
              </label>
            </div>
            <Field label="Catalog status">
              <select name="status" defaultValue={selected.status ?? "active"}>
                <option value="active">Active</option>
                <option value="retired">Retired</option>
              </select>
            </Field>
            <Field
              label="Verified source / change reason"
              hint="A coverage flag cannot substitute for a licensed interaction dataset."
            >
              <textarea
                name="provenance"
                defaultValue={selected.adminProvenance ?? ""}
                minLength={5}
                maxLength={300}
                required
              />
            </Field>
          </ActionForm>
        </Dialog>
      )}
      {importing && <ImportDialog close={() => setImporting(false)} />}
    </>
  );
}

// Quote-aware CSV parser; headers are explicit to avoid locale-dependent medicine/price guessing.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" && !quoted) {
      row.push(cell.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (quoted) throw new Error("Unclosed quote in CSV.");
  if (cell || row.length) {
    row.push(cell.replace(/\r$/, ""));
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim()));
}
function ImportDialog({ close }: { close: () => void }) {
  const action = useAction(),
    [rows, setRows] = useState<any[]>([]),
    [preview, setPreview] = useState<any[]>([]),
    [fileError, setFileError] = useState<unknown>(null);
  async function fileChanged(file?: File) {
    setRows([]);
    setPreview([]);
    setFileError(null);
    try {
      if (!file) return;
      if (file.size > 1_000_000)
        throw new Error("CSV must be smaller than 1 MB.");
      const [headers, ...body] = parseCsv(
        (await file.text()).replace(/^\uFEFF/, ""),
      );
      const required = [
        "name",
        "genericName",
        "manufacturer",
        "packSize",
        "composition",
        "mrpPaise",
        "rxRequired",
        "ddiCovered",
        "provenance",
      ];
      if (
        !headers ||
        required.some((h) => !headers.includes(h)) ||
        new Set(headers).size !== headers.length
      )
        throw new Error(
          "Use the exact CSV headers shown below, without duplicates.",
        );
      const parsed = body.map((r) => {
        const o = Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ""]));
        return {
          ...o,
          mrpPaise: Number(o.mrpPaise),
          composition: o.composition.split(";").filter(Boolean),
          rxRequired:
            o.rxRequired === "true"
              ? true
              : o.rxRequired === "false"
                ? false
                : o.rxRequired,
          ddiCovered:
            o.ddiCovered === "true"
              ? true
              : o.ddiCovered === "false"
                ? false
                : o.ddiCovered,
          isTestData: false,
          status: o.status || "active",
        };
      });
      const result = await api("/medicines/import/preview", {
        method: "POST",
        body: JSON.stringify({ rows: parsed }),
      });
      setRows(parsed);
      setPreview(result.rows);
    } catch (e) {
      setFileError(e);
    }
  }
  return (
    <Dialog title="Preview a medicine CSV" close={close}>
      <div className="form-fields">
        <p className="hint">
          Up to 500 records. Prices are integer paise. Composition uses
          semicolons. Boolean cells must be true or false. The full batch is
          validated before saving.
        </p>
        <code className="csv-headers">
          name,genericName,manufacturer,packSize,composition,mrpPaise,rxRequired,ddiCovered,provenance
        </code>
        <Field label="Choose CSV">
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => fileChanged(e.target.files?.[0])}
          />
        </Field>
        <ErrorNotice error={fileError ?? action.error} />
        {preview.length > 0 && (
          <>
            <p>
              {preview.filter((x) => x.valid).length} of {preview.length} rows
              valid
            </p>
            <div className="import-results">
              {preview.map((x) => (
                <div key={x.row}>
                  <strong>Row {x.row}</strong>
                  <span>{x.valid ? "Ready" : x.errors.join(" · ")}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="dialog-footer">
        <button
          className="button primary"
          disabled={
            action.busy || !preview.length || preview.some((x) => !x.valid)
          }
          onClick={async () => {
            try {
              await action.execute(() =>
                command("/medicines/import", { rows }),
              );
              close();
            } catch {
              /* inline */
            }
          }}
        >
          Import validated records
        </button>
      </div>
    </Dialog>
  );
}

export function Payments() {
  const [cursor, setCursor] = useState(""),
    [result, setResult] = useState<any>(null);
  const data = useData(
      `/payments?${new URLSearchParams(cursor ? { cursor } : {})}`,
    ),
    requests = useData("/requests"),
    action = useAction();
  return (
    <>
      <PageHeading
        title="Payments & reviews"
        description="Inspect the shared ledger and compare recorded payments with the provider."
      />
      <ErrorNotice error={action.error} />
      {result && (
        <Notice>
          {result.matches
            ? "Provider and ledger match."
            : `Mismatch: ledger ${result.ledgerState}, provider ${result.providerState}. The ledger has not been overwritten.`}
        </Notice>
      )}
      <section className="panel">
        <div className="panel-heading">
          <h2>Payment ledger</h2>
          <span className="muted">Amounts in INR</span>
        </div>
        <DataPanel query={data}>
          <div
            className="table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Scrollable records"
          >
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Method</th>
                  <th>Status</th>
                  <th>Amount</th>
                  <th>Captured</th>
                  <th>Refunded</th>
                  <th>Verify</th>
                </tr>
              </thead>
              <tbody>
                {data.data?.data.map((x: any) => (
                  <tr key={x._id}>
                    <td>
                      <Link to={`/orders/${x.orderId}`} className="record-link">
                        {short(x.orderId)}
                      </Link>
                    </td>
                    <td>{x.method}</td>
                    <td>
                      <Badge value={x.state} />
                    </td>
                    <td>{money(x.amountPaise)}</td>
                    <td>{money(x.capturedPaise)}</td>
                    <td>{money(x.refundedPaise)}</td>
                    <td>
                      <button
                        className="button compact"
                        disabled={action.busy || x.method === "COD"}
                        onClick={async () => {
                          try {
                            setResult(
                              await action.execute(() =>
                                command(`/payments/${x._id}/reconcile`, {}),
                              ),
                            );
                          } catch {
                            /* inline */
                          }
                        }}
                      >
                        Compare provider
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataPanel>
        <Pager
          cursor={cursor}
          nextCursor={data.data?.meta.nextCursor}
          more={data.data?.meta.hasMore}
          setCursor={setCursor}
        />
      </section>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Review requests</h2>
            <p>These requests do not execute refunds or order changes.</p>
          </div>
          <Clock3 size={19} />
        </div>
        <DataPanel query={requests}>
          <div
            className="table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Scrollable records"
          >
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Request</th>
                  <th>Reason</th>
                  <th>Status</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {requests.data?.data.map((x: any) => (
                  <tr key={x._id}>
                    <td>
                      <Link to={`/orders/${x.orderId}`}>
                        {short(x.orderId)}
                      </Link>
                    </td>
                    <td>
                      {label(x.kind)}
                      {x.amountPaise ? ` · ${money(x.amountPaise)}` : ""}
                    </td>
                    <td>{x.reason}</td>
                    <td>
                      <Badge value={x.status} />
                    </td>
                    <td>{date(x.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataPanel>
      </section>
    </>
  );
}

export function Audit() {
  const [cursor, setCursor] = useState(""),
    [actionFilter, setActionFilter] = useState(""),
    [portal, setPortal] = useState("");
  const action = useAction();
  const params = new URLSearchParams({
    ...(cursor ? { cursor } : {}),
    ...(actionFilter ? { action: actionFilter } : {}),
    ...(portal ? { portal } : {}),
  });
  const data = useData(`/audit?${params}`);
  return (
    <>
      <PageHeading
        title="Audit trail"
        description="An append-only record of who changed what, when and why."
        actions={
          <button
            className="button"
            disabled={action.busy}
            onClick={() =>
              action
                .execute(
                  () => exportAudit(`?${params}`),
                  "CSV exported (up to 5,000 matching records).",
                )
                .catch(() => {})
            }
          >
            <Download size={15} />
            Export CSV
          </button>
        }
      />
      <Notice>{action.notice}</Notice>
      <ErrorNotice error={action.error} />
      <section className="panel">
        <Toolbar
          q={actionFilter}
          setQ={(s) => {
            setActionFilter(s);
            setCursor("");
          }}
        >
          <select
            aria-label="Portal filter"
            value={portal}
            onChange={(e) => {
              setPortal(e.target.value);
              setCursor("");
            }}
          >
            <option value="">All portals</option>
            {["customer", "pharmacist", "rider", "admin"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </Toolbar>
        <small className="table-hint">
          Search by exact action name, for example admin.sign_in.
        </small>
        <DataPanel query={data}>
          <div
            className="table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Scrollable records"
          >
            <table>
              <thead>
                <tr>
                  <th>Time (IST)</th>
                  <th>Action</th>
                  <th>Actor / portal</th>
                  <th>Record</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {data.data?.data.map((x: any) => (
                  <tr key={x._id}>
                    <td>{date(x.at)}</td>
                    <td>
                      <code>{x.action}</code>
                    </td>
                    <td>
                      {label(x.actorRole)}
                      <small className="cell-sub">{x.portal}</small>
                    </td>
                    <td>{x.resourceId ? short(x.resourceId) : "System"}</td>
                    <td>{x.reason || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataPanel>
        <Pager
          cursor={cursor}
          nextCursor={data.data?.meta.nextCursor}
          more={data.data?.meta.hasMore}
          setCursor={setCursor}
        />
      </section>
    </>
  );
}

export function Zones({ account }: { account: AdminIdentity }) {
  const data = useData("/zones"),
    action = useAction();
  const [selected, setSelected] = useState<any>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const flags = Object.fromEntries(
      Object.keys(selected.flags).map((k) => [k, f.get(k) === "on"]),
    );
    try {
      await action.execute(() =>
        command(
          `/zones/${selected.id}/flags`,
          { version: selected.version, flags, reason: f.get("reason") },
          "PATCH",
        ),
      );
      setSelected(null);
    } catch {
      /* inline */
    }
  }
  return (
    <>
      <PageHeading
        title="Zone controls"
        description="Manage rollout flags without bypassing unresolved release requirements."
      />
      <Notice>{action.notice}</Notice>
      <DataPanel query={data} empty="No zone has been configured">
        {data.data?.data.map((x: any) => (
          <section className="panel padded" key={x.id}>
            <div className="panel-heading">
              <div>
                <h2>{x.name}</h2>
                <p>Zone {x.zoneId}</p>
              </div>
              <button
                className="button"
                disabled={account.role !== "super_admin"}
                onClick={() => {
                  action.clear();
                  setSelected(x);
                }}
              >
                Review flag changes
              </button>
            </div>
            {Object.entries(x.flags).map(([flag, enabled]) => (
              <div className="flag-row" key={flag}>
                <div>
                  <strong>{label(flag.replace("FLAG_", ""))}</strong>
                  <small>
                    {x.blockers[flag] ?? "Eligible for a controlled rollout."}
                  </small>
                </div>
                <Badge value={enabled ? "enabled" : "disabled"} />
              </div>
            ))}
          </section>
        ))}
      </DataPanel>
      {selected && (
        <Dialog title="Review zone flags" close={() => setSelected(null)}>
          <ActionForm onSubmit={submit} busy={action.busy} error={action.error}>
            {Object.entries(selected.flags).map(([flag, enabled]) => (
              <label className="checkbox" key={flag}>
                <input
                  name={flag}
                  type="checkbox"
                  defaultChecked={Boolean(enabled)}
                  disabled={Boolean(selected.blockers[flag])}
                />
                {label(flag.replace("FLAG_", ""))}
                {selected.blockers[flag] && <LockKeyhole size={13} />}
              </label>
            ))}
            <Field label="Rollout reason">
              <textarea name="reason" minLength={8} maxLength={300} required />
            </Field>
          </ActionForm>
        </Dialog>
      )}
    </>
  );
}

export function Access({ account }: { account: AdminIdentity }) {
  const sessions = useData("/sessions"),
    accounts = useQuery<any>({
      queryKey: ["/accounts"],
      queryFn: () => api("/accounts"),
      enabled: account.role === "super_admin",
    });
  const recoveries = useQuery<any>({
    queryKey: ["/recovery-requests"],
    queryFn: () => api("/recovery-requests"),
    enabled: account.role === "super_admin",
  });
  const action = useAction(),
    [invite, setInvite] = useState(false),
    [link, setLink] = useState(""),
    [selected, setSelected] = useState<any>(null);
  const urlFor = (token: string) => `${location.origin}/#enroll=${token}`;
  async function inviteSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const result = await action.execute(() =>
        command("/accounts/invite", {
          name: f.get("name"),
          email: f.get("email"),
          role: f.get("role"),
        }),
      );
      setLink(urlFor(result.enrollmentToken));
      setInvite(false);
    } catch {
      /* inline */
    }
  }
  async function manageSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await action.execute(() =>
        selected.recovery
          ? command(`/accounts/${selected.id}/recovery`, {
              reason: f.get("reason"),
            })
          : command(
              `/accounts/${selected.id}/status`,
              {
                status: selected.status === "active" ? "suspended" : "active",
                version: selected.version,
                reason: f.get("reason"),
              },
              "PATCH",
            ),
      );
      setSelected(null);
    } catch {
      /* inline */
    }
  }
  return (
    <>
      <PageHeading
        title="Access & security"
        description="Invited accounts, verified sessions and two-person account recovery."
        actions={
          account.role === "super_admin" && (
            <button
              className="button primary"
              onClick={() => {
                action.clear();
                setInvite(true);
              }}
            >
              <Plus size={16} />
              Invite administrator
            </button>
          )
        }
      />
      <Notice>{action.notice}</Notice>
      <ErrorNotice error={!invite && !selected ? action.error : null} />
      <div className="security-banner">
        <ShieldCheck size={28} />
        <div>
          <strong>Protected by your authenticator</strong>
          <p>
            Sessions expire after 15 minutes of inactivity or 8 hours. Public
            registration is disabled.
          </p>
        </div>
        <Badge value="MFA enrolled" />
      </div>
      {link && (
        <section className="panel padded">
          <h2>Private enrollment link</h2>
          <p>
            Shown once in this session. Send it through an approved private
            channel; it expires automatically.
          </p>
          <input aria-label="Enrollment link" readOnly value={link} />
          <button className="button" onClick={() => setLink("")}>
            I have saved the link
          </button>
        </section>
      )}
      <section className="panel">
        <div className="panel-heading">
          <h2>Your active sessions</h2>
          <LockKeyhole size={18} />
        </div>
        <DataPanel query={sessions}>
          {sessions.data?.data.map((x: any) => (
            <div className="record-row" key={x._id}>
              <div>
                <strong>
                  {x.current ? "This session" : "Another session"}
                </strong>
                <small className="cell-sub">Started {date(x.createdAt)}</small>
              </div>
              <span className="muted">Last active {date(x.lastSeenAt)}</span>
              <button
                className="button compact"
                disabled={action.busy || x.current}
                onClick={() =>
                  action
                    .execute(
                      () => api(`/sessions/${x._id}`, { method: "DELETE" }),
                      "Session revoked.",
                    )
                    .catch(() => {})
                }
              >
                Revoke
              </button>
            </div>
          ))}
        </DataPanel>
      </section>
      {account.role === "super_admin" && (
        <>
          <section className="panel">
            <div className="panel-heading">
              <h2>Administrators</h2>
              <span className="muted">Invited access only</span>
            </div>
            <DataPanel query={accounts}>
              <div
                className="table-wrap"
                tabIndex={0}
                role="region"
                aria-label="Scrollable records"
              >
                <table>
                  <thead>
                    <tr>
                      <th>Administrator</th>
                      <th>Role</th>
                      <th>Status</th>
                      <th>Manage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {accounts.data?.data.map((x: any) => (
                      <tr key={x.id}>
                        <td>
                          <strong>{x.name}</strong>
                          <small className="cell-sub">{x.email}</small>
                        </td>
                        <td>{label(x.role)}</td>
                        <td>
                          <Badge value={x.status} />
                        </td>
                        <td>
                          <div className="actions">
                            <button
                              className="button compact"
                              disabled={
                                x.id === account.id || x.status === "invited"
                              }
                              onClick={() => {
                                action.clear();
                                setSelected(x);
                              }}
                            >
                              {x.status === "active" ? "Suspend" : "Reactivate"}
                            </button>
                            <button
                              className="button compact"
                              disabled={x.id === account.id}
                              onClick={() => {
                                action.clear();
                                setSelected({ ...x, recovery: true });
                              }}
                            >
                              Request recovery
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </DataPanel>
          </section>
          <section className="panel padded">
            <h2>Recovery approvals</h2>
            <p className="hint">
              The requester and approver must be different super admins. The
              target account cannot approve its own reset.
            </p>
            <DataPanel query={recoveries} empty="No pending recovery requests">
              {recoveries.data?.data.map((x: any) => (
                <div className="record-row" key={x._id}>
                  <div>
                    <strong>Account {short(x.accountId)}</strong>
                    <small className="cell-sub">{x.reason}</small>
                  </div>
                  <button
                    className="button"
                    disabled={
                      action.busy ||
                      x.requestedBy === account.id ||
                      x.accountId === account.id
                    }
                    onClick={async () => {
                      try {
                        const result = await action.execute(() =>
                          command(`/recovery-requests/${x._id}/approve`, {}),
                        );
                        setLink(urlFor(result.enrollmentToken));
                      } catch {
                        /* inline */
                      }
                    }}
                  >
                    Approve reset
                  </button>
                </div>
              ))}
            </DataPanel>
          </section>
        </>
      )}
      {invite && (
        <Dialog title="Invite an administrator" close={() => setInvite(false)}>
          <ActionForm
            onSubmit={inviteSubmit}
            busy={action.busy}
            error={action.error}
            submit="Create private invitation"
          >
            <Field label="Full name">
              <input name="name" minLength={2} maxLength={80} required />
            </Field>
            <Field label="Work email">
              <input name="email" type="email" required />
            </Field>
            <Field label="Access role">
              <select name="role">
                <option value="admin">Administrator</option>
                <option value="super_admin">Super administrator</option>
              </select>
            </Field>
            <p className="hint">
              Super admins can invite administrators, approve recovery and
              configure flags. Grant this role sparingly.
            </p>
          </ActionForm>
        </Dialog>
      )}
      {selected && (
        <Dialog
          title={
            selected.recovery
              ? `Request recovery for ${selected.name}`
              : `Change access for ${selected.name}`
          }
          close={() => setSelected(null)}
        >
          <ActionForm
            onSubmit={manageSubmit}
            busy={action.busy}
            error={action.error}
            submit="Confirm request"
          >
            <Field label="Reason">
              <textarea name="reason" minLength={8} maxLength={300} required />
            </Field>
            <p className="hint">
              {selected.recovery
                ? "A different super admin must approve before credentials can be reset."
                : "Existing sessions will be revoked. Reactivation does not restore old sessions."}
            </p>
          </ActionForm>
        </Dialog>
      )}
    </>
  );
}

export function Operations() {
  const data = useData("/readiness");
  if (data.isPending) return <Loading />;
  if (!data.data) return <ErrorNotice error={data.error} />;
  return (
    <>
      <PageHeading
        title="Operations readiness"
        description="A truthful view of what is connected and what still needs its owning service."
      />
      <div className="info-banner">
        <AlertCircle size={20} />
        <p>
          This workspace is an implementation candidate. Production deployment,
          private ingress verification and independent release checks remain
          separate steps.
        </p>
      </div>
      <section className="panel">
        <div className="panel-heading">
          <h2>Shared service connections</h2>
          <span className="muted">One backend · clear ownership</span>
        </div>
        {data.data.capabilities.map((x: any) => (
          <div className="readiness-row" key={x.id}>
            <span className={`readiness-icon ${x.available ? "ready" : ""}`}>
              {x.available ? <CheckCircle2 size={19} /> : <Clock3 size={19} />}
            </span>
            <div>
              <strong>{x.label}</strong>
              <p>{x.reason}</p>
            </div>
            <Badge value={x.available ? "available" : "blocked"} />
          </div>
        ))}
      </section>
      <div className="detail-grid">
        <section className="panel padded">
          <h2>Clinical dataset</h2>
          <Badge value={data.data.ddi.licensed ? "licensed" : "unavailable"} />
          <p>Version: {data.data.ddi.version}</p>
          <p className="hint">
            Unknown coverage continues to require pharmacist review. Catalog
            flags do not supply clinical evidence.
          </p>
        </section>
        <section className="panel padded">
          <h2>Release gates</h2>
          {data.data.limitations.map((x: string) => (
            <p className="gate-note" key={x}>
              <LockKeyhole size={15} />
              {x}
            </p>
          ))}
        </section>
      </div>
    </>
  );
}
