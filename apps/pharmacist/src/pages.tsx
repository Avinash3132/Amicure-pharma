import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  ArrowUpRight,
  RefreshCw,
  Plus,
  Package,
  FileCheck2,
  Clock3,
  ShieldCheck,
  Search,
  AlertCircle,
  CheckCircle2,
  Store,
  ExternalLink,
  Volume2,
} from "lucide-react";
import {
  PRESCRIPTION_REJECTION_REASONS,
  type PharmacyIdentity,
} from "@amicure/shared";
import { api, command } from "./api";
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
} from "./components";
function useData(path: string) {
  return useQuery<any>({
    queryKey: [path],
    queryFn: () => api(path),
    refetchInterval: 20000,
  });
}
function useAction() {
  const client = useQueryClient(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(null),
    [notice, setNotice] = useState("");
  async function run(fn: () => Promise<any>, message = "Changes saved.") {
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      const r = await fn();
      setNotice(message);
      await client.invalidateQueries();
      return r;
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
    run,
    clear: () => {
      setError(null);
      setNotice("");
    },
  };
}
function Notice({ children }: { children: ReactNode }) {
  return children ? (
    <div className="notice" role="status">
      <CheckCircle2 size={18} />
      {children}
    </div>
  ) : null;
}
function Data({ q, children }: { q: any; children: ReactNode }) {
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorNotice error={q.error} retry={() => q.refetch()} />;
  if (!q.data?.data?.length)
    return (
      <Empty
        title="Nothing here yet"
        detail="Current records will appear here as work reaches your store."
      />
    );
  return <>{children}</>;
}
function Table({ children }: { children: ReactNode }) {
  return (
    <div
      className="table-wrap"
      role="region"
      aria-label="Scrollable records"
      tabIndex={0}
    >
      <table>{children}</table>
    </div>
  );
}
function Next({
  cursor,
  next,
  set,
}: {
  cursor: string;
  next?: string | null;
  set: (s: string) => void;
}) {
  return (
    <div className="pager">
      <button className="button" disabled={!cursor} onClick={() => set("")}>
        First page
      </button>
      <button className="button" disabled={!next} onClick={() => set(next!)}>
        Next page <ArrowRight size={15} />
      </button>
    </div>
  );
}
const short = (id: string) => `#${id.slice(-7).toUpperCase()}`;
const age = (value: string) => {
  const mins = Math.max(
    0,
    Math.floor((Date.now() - new Date(value).getTime()) / 60000),
  );
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
};
export function Overview({ account }: { account: PharmacyIdentity }) {
  const q = useData("/overview"),
    orders = useData("/orders?state=PLACED");
  const [sound, setSound] = useState(false),
    [previous, setPrevious] = useState<number | null>(null);
  useEffect(() => {
    const current = q.data?.counts?.PLACED ?? 0;
    if (previous !== null && current > previous && sound) {
      try {
        const audio = new AudioContext(),
          osc = audio.createOscillator(),
          gain = audio.createGain();
        gain.gain.value = 0.05;
        osc.connect(gain).connect(audio.destination);
        osc.frequency.value = 660;
        osc.start();
        osc.stop(audio.currentTime + 0.16);
        osc.onended = () => void audio.close();
      } catch {
        /* Browser may require a fresh gesture. */
      }
    }
    setPrevious(current);
    if (current) document.title = `(${current}) Orders | Amicure Pharmacy`;
  }, [q.data, sound, previous]);
  if (q.isPending) return <Loading />;
  if (!q.data) return <ErrorNotice error={q.error} />;
  const { counts, inventory } = q.data;
  const cards = [
    {
      label: "New orders",
      value: counts.PLACED ?? 0,
      note: "Ready for your store",
      icon: Package,
    },
    {
      label: "Awaiting review",
      value: counts.PENDING_PRESCRIPTION ?? 0,
      note: "Licensed pharmacist action",
      icon: FileCheck2,
    },
    {
      label: "Ready for pickup",
      value: counts.PACKED ?? 0,
      note: "Waiting on delivery partner",
      icon: CheckCircle2,
    },
    {
      label: "Low-stock items",
      value: inventory.low,
      note: "Available quantity ≤ 5",
      icon: AlertCircle,
    },
  ];
  return (
    <>
      <PageHeading
        eyebrow="YOUR PHARMACY, IN FOCUS"
        title={`Good to see you, ${account.name.split(" ")[0]}.`}
        description="Review carefully. Keep stock current. Help each order move forward."
        actions={
          <button className="button" onClick={() => q.refetch()}>
            <RefreshCw size={16} />
            Refresh
          </button>
        }
      />
      <div className="overview-grid">
        <section className="welcome">
          <div>
            <span className="eyebrow">AT YOUR COUNTER</span>
            <h2>
              A clear desk.
              <br />A better day of care.
            </h2>
            <p>
              Start with the oldest orders, verify every prescription,
              <br className="desktop-break" />
              and pack only what your store can fulfil.
            </p>
            <Link to="/orders">
              Open order workspace <ArrowUpRight size={18} />
            </Link>
          </div>
          <div className="welcome-art" aria-hidden="true">
            <div className="cross">+</div>
            <div className="art-card">
              <FileCheck2 size={36} />
              <span />
              <span />
            </div>
          </div>
        </section>
        <section className="panel priorities">
          <div className="panel-heading">
            <h2>On your radar</h2>
            <Clock3 size={19} />
          </div>
          <Link
            to={account.role === "pharmacist" ? "/prescriptions" : "/orders"}
          >
            <span className="tile-icon">
              <FileCheck2 />
            </span>
            <div>
              <strong>Prescription queue</strong>
              <small>Oldest orders first</small>
            </div>
            <b>{counts.PENDING_PRESCRIPTION ?? 0}</b>
            <ArrowUpRight size={15} />
          </Link>
          <Link to="/inventory">
            <span className="tile-icon">
              <Package />
            </span>
            <div>
              <strong>Unverified stock</strong>
              <small>Confirm a physical count</small>
            </div>
            <b>{inventory.unverified}</b>
            <ArrowUpRight size={15} />
          </Link>
          <Link to="/operations">
            <span className="tile-icon">
              <ShieldCheck />
            </span>
            <div>
              <strong>Service readiness</strong>
              <small>See dependent integrations</small>
            </div>
            <ArrowUpRight size={15} />
          </Link>
        </section>
      </div>
      <div className="stats">
        {cards.map(({ label, value, note, icon: Icon }) => (
          <div className="stat" key={label}>
            <div>
              <span>{label}</span>
              <Icon size={19} />
            </div>
            <strong>{value}</strong>
            <small>{note}</small>
          </div>
        ))}
      </div>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>New orders</h2>
            <p>Current shared-backend records · updated every 20 seconds</p>
          </div>
          <label className="sound">
            <Volume2 size={16} />
            <input
              type="checkbox"
              checked={sound}
              onChange={(e) => setSound(e.target.checked)}
            />
            Queue sound
          </label>
        </div>
        <Data q={orders}>
          <OrderTable rows={orders.data?.data ?? []} />
        </Data>
      </section>
      <div className="guidance">
        <ShieldCheck size={23} />
        <p>
          <strong>Clinical decisions stay with approved pharmacists.</strong>{" "}
          Staff can manage stock and fulfilment. Delivery status and cash
          collection stay with the delivery service.
        </p>
        <Badge value={account.role} />
      </div>
    </>
  );
}
function OrderTable({ rows }: { rows: any[] }) {
  return (
    <Table>
      <thead>
        <tr>
          <th>Order</th>
          <th>Items</th>
          <th>Stage</th>
          <th>Payment</th>
          <th>Total</th>
          <th>Age</th>
          <th>Open</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((x) => (
          <tr key={x.id}>
            <td>
              <Link className="record-link" to={`/orders/${x.id}`}>
                {short(x.id)}
              </Link>
            </td>
            <td>{x.itemCount} items</td>
            <td>
              <Badge value={x.state} />
            </td>
            <td>
              <Badge value={x.paymentState} />
            </td>
            <td>{money(x.totalPaise)}</td>
            <td className="muted">{age(x.createdAt)}</td>
            <td>
              <Link
                className="icon-button"
                aria-label={`Open order ${short(x.id)}`}
                to={`/orders/${x.id}`}
              >
                <ArrowUpRight size={18} />
              </Link>
            </td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
export function Orders({
  account,
  review = false,
}: {
  account: PharmacyIdentity;
  review?: boolean;
}) {
  const location = useLocation(),
    id = location.pathname.split("/")[2];
  const [state, setState] = useState(review ? "PENDING_PRESCRIPTION" : ""),
    [cursor, setCursor] = useState("");
  useEffect(() => {
    setState(review ? "PENDING_PRESCRIPTION" : "");
    setCursor("");
  }, [review]);
  const q = useData(
    `/orders?${new URLSearchParams({ ...(review || state ? { state: review ? "PENDING_PRESCRIPTION" : state } : {}), ...(cursor ? { cursor } : {}) })}`,
  );
  if (id) return <OrderDetail id={id} account={account} />;
  return (
    <>
      <PageHeading
        eyebrow={review ? "CLINICAL WORKSPACE" : "FULFILMENT"}
        title={review ? "Prescription review" : "Order workspace"}
        description={
          review
            ? "Claim a review, open the prescription and verify each item before deciding."
            : "Move your store’s orders from acceptance to packing. Delivery is read-only."
        }
      />
      <section className="panel">
        <div className="toolbar">
          <span className="live-label">
            <span />
            REST refresh · 20 seconds
          </span>
          {!review && (
            <select
              aria-label="Order stage"
              value={state}
              onChange={(e) => {
                setState(e.target.value);
                setCursor("");
              }}
            >
              <option value="">All stages</option>
              {[
                "PENDING_PRESCRIPTION",
                "PENDING_PAYMENT",
                "PLACED",
                "ACCEPTED",
                "PACKED",
                "OUT_FOR_DELIVERY",
                "DELIVERED",
                "REJECTED",
                "CANCELLED",
                "EXPIRED",
              ].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          )}
        </div>
        <Data q={q}>
          <OrderTable rows={q.data?.data ?? []} />
        </Data>
        <Next cursor={cursor} next={q.data?.nextCursor} set={setCursor} />
      </section>
    </>
  );
}
function OrderDetail({
  id,
  account,
}: {
  id: string;
  account: PharmacyIdentity;
}) {
  const q = useData(`/orders/${id}`),
    action = useAction();
  const [lease, setLease] = useState<any>(null),
    [file, setFile] = useState<any>(null),
    [modal, setModal] = useState(""),
    [checked, setChecked] = useState<string[]>([]),
    [zoom, setZoom] = useState(100),
    [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (q.isPending) return <Loading />;
  if (!q.data) return <ErrorNotice error={q.error} />;
  const row = q.data;
  const expired = lease && new Date(lease.expiresAt).getTime() <= now;
  const canReview =
    account.role === "pharmacist" &&
    row.state === "PENDING_PRESCRIPTION" &&
    row.prescriptionId;
  async function claim() {
    try {
      const l = await action.run(
        () => command(`/orders/${id}/claim`, { version: row.version }),
        "Review claimed for five minutes.",
      );
      setLease(l);
      setFile(null);
      setChecked([]);
    } catch {
      /* inline */
    }
  }
  async function view() {
    try {
      setFile(
        await action.run(
          () =>
            command(`/prescriptions/${row.prescriptionId}/view`, {
              leaseToken: lease.leaseToken,
            }),
          "Prescription access audited. The link expires after five minutes.",
        ),
      );
    } catch {
      /* inline */
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      if (modal === "approve" || modal === "reject_rx") {
        await action.run(
          () =>
            command(`/orders/${id}/review`, {
              version: row.version,
              leaseToken: lease.leaseToken,
              decision: modal === "approve" ? "approve" : "reject",
              ...(modal === "reject_rx" ? { reason: f.get("reasonCode") } : {}),
              note: f.get("note") ?? "",
              checkedItemIds: checked,
              verificationConfirmed: f.get("verified") === "on",
              severeAcknowledged: f.get("severe") === "on",
              datasetVersion: row.ddi.datasetVersion,
            }),
          "Clinical decision committed to the shared order.",
        );
        setLease(null);
        setFile(null);
      } else if (modal === "unavailable") {
        await action.run(
          () =>
            command(`/orders/${id}/unavailable`, {
              version: row.version,
              medicineIds: f.getAll("medicineId"),
              reason: f.get("reason"),
            }),
          "Unavailable items reported. No partial fulfilment or substitution was executed.",
        );
      } else {
        await action.run(
          () =>
            command(`/orders/${id}/transition`, {
              version: row.version,
              action: modal,
              reason: f.get("reason"),
            }),
          modal === "pack"
            ? "Order packed. Reserved stock was committed once."
            : modal === "reject"
              ? "Order rejected. Any captured payment is recorded as refund due for finance follow-up."
              : "Order accepted.",
        );
      }
      setModal("");
    } catch {
      /* inline */
    }
  }
  return (
    <>
      <Link className="text-link" to="/orders">
        ← Back to orders
      </Link>
      <PageHeading
        title={short(id)}
        eyebrow="ORDER DETAILS"
        description={`${date(row.createdAt)} · ${age(row.createdAt)} old`}
        actions={<Badge value={row.state} />}
      />
      <Notice>{action.notice}</Notice>
      <ErrorNotice error={!modal ? action.error : null} />
      <div className="detail-grid">
        <section className="panel">
          <div className="panel-heading">
            <h2>Dispensing checklist</h2>
            <span className="muted">{row.items.length} items</span>
          </div>
          <Table>
            <thead>
              <tr>
                {canReview && <th>Verify</th>}
                <th>Medicine</th>
                <th>Quantity</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {row.items.map((x: any) => (
                <tr key={x.medicineId}>
                  {canReview && (
                    <td>
                      <label className="check-target">
                        <input
                          aria-label={`Verify ${x.name}, quantity ${x.quantity}`}
                          type="checkbox"
                          disabled={!file || expired}
                          checked={checked.includes(x.medicineId)}
                          onChange={(e) =>
                            setChecked(
                              e.target.checked
                                ? [...checked, x.medicineId]
                                : checked.filter((v) => v !== x.medicineId),
                            )
                          }
                        />
                      </label>
                    </td>
                  )}
                  <td>
                    <strong>{x.name}</strong>
                    <small className="cell-sub">
                      {x.rxRequired
                        ? "Prescription required"
                        : "Catalog medicine"}
                    </small>
                  </td>
                  <td>{x.quantity}</td>
                  <td>{money(x.linePaise)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <div className="total">
            <span>Order total</span>
            <strong>{money(row.totalPaise)}</strong>
          </div>
        </section>
        <section className="panel padded">
          <h2>Fulfilment controls</h2>
          <Badge value={row.paymentState} />
          <p className="hint">
            {row.paymentMethod === "cod"
              ? "Cash is collected by the delivery partner. No captured-payment webhook is required for COD."
              : "Online payment must be captured before acceptance or packing."}
          </p>
          <div className="stack">
            {row.allowedActions.map((x: string) => (
              <button
                className={`button ${x === "pack" ? "primary" : ""}`}
                key={x}
                disabled={action.busy}
                onClick={() => {
                  action.clear();
                  setModal(x);
                }}
              >
                {x === "accept"
                  ? "Accept order"
                  : x === "pack"
                    ? "Confirm packing"
                    : "Reject order"}
              </button>
            ))}
            {row.allowedActions.length > 0 && (
              <button
                className="button"
                onClick={() => {
                  action.clear();
                  setModal("unavailable");
                }}
              >
                Report unavailable items
              </button>
            )}
          </div>
          {!row.allowedActions.length && (
            <p className="hint">
              No store transition is available at this stage.
            </p>
          )}
          <p className="hint">
            Delivery: {label(row.deliveryState)}. Rider handover integration is
            pending.
          </p>
          {row.refundDuePaise > 0 && (
            <p className="warning">
              Refund due: {money(row.refundDuePaise)}. Finance follow-up
              required.
            </p>
          )}
        </section>
      </div>
      {canReview && (
        <section className="panel padded">
          <div className="panel-heading">
            <div>
              <h2>Prescription review</h2>
              <p>Only the assigned reviewer can submit a decision.</p>
            </div>
            <button className="button" disabled={action.busy} onClick={claim}>
              <FileCheck2 size={17} />
              {lease ? "Renew review claim" : "Claim review"}
            </button>
          </div>
          {lease && (
            <>
              <div className="review-banner">
                <span>
                  {expired
                    ? "Review lease expired. Claim again."
                    : `Review lease active until ${date(lease.expiresAt)}`}
                </span>
                <button
                  className="button"
                  disabled={expired || action.busy}
                  onClick={view}
                >
                  Open prescription <ExternalLink size={16} />
                </button>
              </div>
              {file && new Date(file.expiresAt).getTime() > now && (
                <div className="viewer">
                  <a
                    className="text-link"
                    href={file.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    View private file in a new tab <ExternalLink size={15} />
                  </a>
                  {file.mimeType.startsWith("image/") ? (
                    <>
                      <label className="zoom">
                        Image zoom
                        <input
                          aria-label="Prescription image zoom"
                          type="range"
                          min="50"
                          max="200"
                          value={zoom}
                          onChange={(e) => setZoom(Number(e.target.value))}
                        />
                        {zoom}%
                      </label>
                      <div className="image-scroll">
                        <img
                          src={file.url}
                          referrerPolicy="no-referrer"
                          alt="Private prescription for the current review"
                          style={{ width: `${zoom}%`, maxWidth: "none" }}
                        />
                      </div>
                    </>
                  ) : (
                    <p className="hint">
                      Open the private PDF using your browser’s document viewer
                      to zoom and inspect it.
                    </p>
                  )}
                </div>
              )}
              <div className="clinical-note">
                <AlertCircle size={20} />
                <div>
                  <strong>
                    {row.ddi.severity}: {row.ddi.message}
                  </strong>
                  <p>
                    Dataset: {row.ddi.datasetVersion}. Independently verify
                    incomplete coverage. No interaction found in our data does
                    not establish clinical suitability.
                  </p>
                  {row.ddi.findings.map((x: any, i: number) => (
                    <p key={i}>
                      {x.severity}: {x.summary}
                    </p>
                  ))}
                </div>
              </div>
              <div className="actions">
                <button
                  className="button primary"
                  disabled={
                    !file ||
                    expired ||
                    checked.length !== row.items.length ||
                    action.busy
                  }
                  onClick={() => {
                    action.clear();
                    setModal("approve");
                  }}
                >
                  Review approval
                </button>
                <button
                  className="button"
                  disabled={!file || expired || action.busy}
                  onClick={() => {
                    action.clear();
                    setModal("reject_rx");
                  }}
                >
                  Reject prescription
                </button>
              </div>
            </>
          )}
        </section>
      )}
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
      {modal && (
        <Dialog
          title={
            modal === "approve"
              ? "Confirm pharmacist approval"
              : modal === "reject_rx"
                ? "Reject prescription"
                : `${label(modal)} order`
          }
          close={() => setModal("")}
        >
          <ActionForm
            onSubmit={submit}
            busy={action.busy}
            error={action.error}
            submit="Confirm decision"
          >
            {modal === "approve" ? (
              <>
                <label className="checkbox">
                  <input name="verified" type="checkbox" required />I verified
                  the prescription, each item and quantity, and clinical
                  suitability including unknown DDI coverage.
                </label>
                {(row.ddi.severity === "SEVERE" ||
                  row.ddi.findings.some(
                    (x: any) => x.severity === "SEVERE",
                  )) && (
                  <label className="checkbox">
                    <input name="severe" type="checkbox" required />I explicitly
                    acknowledge the severe interaction and have completed the
                    required clinical verification.
                  </label>
                )}
                <Field label="Review note (optional)">
                  <textarea name="note" maxLength={300} />
                </Field>
              </>
            ) : modal === "reject_rx" ? (
              <>
                <Field label="Rejection reason">
                  <select name="reasonCode" required>
                    {PRESCRIPTION_REJECTION_REASONS.map((x) => (
                      <option key={x.code} value={x.code}>
                        {x.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Note">
                  <textarea name="note" maxLength={300} />
                </Field>
              </>
            ) : (
              <>
                {modal === "unavailable" &&
                  row.items.map((x: any) => (
                    <label className="checkbox" key={x.medicineId}>
                      <input
                        type="checkbox"
                        name="medicineId"
                        value={x.medicineId}
                      />
                      {x.name}
                    </label>
                  ))}
                <Field
                  label="Reason"
                  hint="Keep patient details out of operational notes."
                >
                  <textarea
                    name="reason"
                    minLength={8}
                    maxLength={300}
                    required
                  />
                </Field>
                {modal === "pack" && (
                  <p className="hint">
                    Confirm only after physically checking the items. Packing
                    deducts the reserved quantity once and cannot mark an order
                    delivered.
                  </p>
                )}
              </>
            )}
          </ActionForm>
        </Dialog>
      )}
    </>
  );
}
export function Inventory() {
  const [catalogSearch, setCatalogSearch] = useState(""),
    [search, setSearch] = useState(""),
    [cursor, setCursor] = useState(""),
    [selected, setSelected] = useState<any>(null),
    [mode, setMode] = useState("edit");
  const q = useData(
      `/inventory?${new URLSearchParams({ q: search, ...(cursor ? { cursor } : {}) })}`,
    ),
    catalog = useData(`/catalog?q=${encodeURIComponent(catalogSearch)}`),
    action = useAction();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await action.run(
        () =>
          mode === "confirm"
            ? command(`/inventory/${selected.id}/confirm`, {
                version: selected.version,
                reason: f.get("reason"),
              })
            : command("/inventory", {
                medicineId: selected.medicineId ?? f.get("medicineId"),
                onHandQty: Number(f.get("quantity")),
                pricePaise: Math.round(Number(f.get("price")) * 100),
                ...(selected.id ? { version: selected.version } : {}),
                reason: f.get("reason"),
              }),
        mode === "confirm"
          ? "Physical stock confirmation recorded."
          : "Shared inventory updated.",
      );
      setSelected(null);
    } catch {
      /* inline */
    }
  }
  return (
    <>
      <PageHeading
        title="Inventory"
        eyebrow="SHELF TO SCREEN"
        description="Your real stock, current reservations and the last physical verification."
        actions={
          <button
            className="button primary"
            onClick={() => {
              setMode("edit");
              setSelected({});
              action.clear();
            }}
          >
            <Plus size={17} />
            Add catalog item
          </button>
        }
      />
      <Notice>{action.notice}</Notice>
      <section className="panel">
        <div className="toolbar">
          <label className="search">
            <Search size={18} />
            <input
              aria-label="Search inventory"
              placeholder="Search medicines…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setCursor("");
              }}
            />
          </label>
          <span className="hint">Reserved stock cannot be overwritten.</span>
        </div>
        <Data q={q}>
          <Table>
            <thead>
              <tr>
                <th>Medicine</th>
                <th>On hand</th>
                <th>Reserved</th>
                <th>Available</th>
                <th>Price</th>
                <th>Verified</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {q.data?.data.map((x: any) => (
                <tr key={x.id}>
                  <td>
                    <strong>{x.name}</strong>
                    <small className="cell-sub">
                      {x.packSize || "Catalog item"}
                    </small>
                  </td>
                  <td>{x.onHandQty}</td>
                  <td>{x.reservedQty}</td>
                  <td>
                    <Badge
                      value={
                        x.availableQty <= 5
                          ? `${x.availableQty} low stock`
                          : `${x.availableQty} available`
                      }
                    />
                  </td>
                  <td>{money(x.pricePaise)}</td>
                  <td>
                    {x.lastVerifiedAt
                      ? date(x.lastVerifiedAt)
                      : "Not yet verified"}
                    {x.stale && (
                      <small className="cell-sub">Physical check needed</small>
                    )}
                  </td>
                  <td>
                    <div className="actions">
                      <button
                        className="button compact"
                        onClick={() => {
                          setMode("edit");
                          setSelected(x);
                          action.clear();
                        }}
                      >
                        Edit
                      </button>
                      <button
                        className="button compact"
                        onClick={() => {
                          setMode("confirm");
                          setSelected(x);
                          action.clear();
                        }}
                      >
                        Confirm stock
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Data>
        <Next cursor={cursor} next={q.data?.nextCursor} set={setCursor} />
      </section>
      <p className="hint">
        Low stock uses the existing V1 threshold of five available units.{" "}
        {q.data?.policy?.staleHours
          ? `Freshness policy: ${q.data.policy.staleHours} hours.`
          : "A time-based freshness threshold has not been configured; never-verified items are flagged."}
      </p>
      {selected && (
        <Dialog
          title={
            mode === "confirm"
              ? `Confirm stock · ${selected.name}`
              : selected.id
                ? `Edit ${selected.name}`
                : "Add inventory item"
          }
          close={() => setSelected(null)}
        >
          <ActionForm busy={action.busy} error={action.error} onSubmit={submit}>
            {mode === "confirm" ? (
              <p>
                Confirm only after checking the physical stock. This records the
                verification time without changing quantities.
              </p>
            ) : (
              <>
                {!selected.id && (
                  <>
                    <Field label="Search shared catalog">
                      <input
                        value={catalogSearch}
                        onChange={(e) => setCatalogSearch(e.target.value)}
                        placeholder="Medicine name"
                      />
                    </Field>
                    <Field label="Medicine">
                      <select name="medicineId" required>
                        <option value="">Select from the shared catalog</option>
                        {catalog.data?.data.map((x: any) => (
                          <option key={x._id} value={x._id}>
                            {x.name} · {x.packSize}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <ErrorNotice error={catalog.error} />
                  </>
                )}
                <div className="form-grid">
                  <Field label="On-hand quantity">
                    <input
                      name="quantity"
                      type="number"
                      min={selected.reservedQty ?? 0}
                      max="1000000"
                      step="1"
                      defaultValue={selected.onHandQty ?? 0}
                      required
                    />
                  </Field>
                  <Field label="Selling price in rupees">
                    <input
                      name="price"
                      type="number"
                      min="0.01"
                      step="0.01"
                      defaultValue={(selected.pricePaise ?? 100) / 100}
                      required
                    />
                  </Field>
                </div>
                <p className="hint">
                  Current reservations: {selected.reservedQty ?? 0}. Stock
                  changes do not confirm a physical verification automatically.
                </p>
              </>
            )}
            <Field label="Reason">
              <textarea name="reason" minLength={8} maxLength={300} required />
            </Field>
          </ActionForm>
        </Dialog>
      )}
    </>
  );
}
export function Team() {
  const q = useData("/staff"),
    action = useAction(),
    [invite, setInvite] = useState(false),
    [selected, setSelected] = useState<any>(null),
    [link, setLink] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      if (invite) {
        const r = await action.run(
          () =>
            command("/staff/invite", {
              name: f.get("name"),
              phone: f.get("phone"),
            }),
          "Invitation created. It grants operational staff access only.",
        );
        if (r.token) setLink(`${location.origin}/#invite=${r.token}`);
        setInvite(false);
      } else {
        await action.run(
          () =>
            command(`/staff/${selected.id}/suspend`, {
              version: selected.version,
              reason: f.get("reason"),
            }),
          "Staff access suspended and sessions revoked.",
        );
        setSelected(null);
      }
    } catch {
      /* inline */
    }
  }
  return (
    <>
      <PageHeading
        title="Store team"
        description="Invite operational staff. Pharmacist credentials are approved independently by administration."
        actions={
          <button
            className="button primary"
            onClick={() => {
              action.clear();
              setInvite(true);
            }}
          >
            <Plus size={17} />
            Invite staff
          </button>
        }
      />
      <Notice>{action.notice}</Notice>
      {link && (
        <section className="panel padded">
          <h2>Private invitation link</h2>
          <p>
            Share through an approved private channel. The invite expires in 24
            hours and requires verification of the invited mobile number.
          </p>
          <input aria-label="Staff invitation link" readOnly value={link} />
          <button className="button" onClick={() => setLink("")}>
            I saved the link
          </button>
        </section>
      )}
      <section className="panel">
        <Data q={q}>
          <Table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Clinical access</th>
                <th>Status</th>
                <th>Manage</th>
              </tr>
            </thead>
            <tbody>
              {q.data?.data.map((x: any) => (
                <tr key={x.id}>
                  <td>
                    <strong>{x.name}</strong>
                    {x.owner && <small className="cell-sub">Store owner</small>}
                  </td>
                  <td>{label(x.role)}</td>
                  <td>
                    {x.clinicalApproved
                      ? "Independently approved"
                      : "Not granted"}
                  </td>
                  <td>
                    <Badge value={x.status} />
                  </td>
                  <td>
                    <button
                      className="button"
                      disabled={x.owner || x.status === "suspended"}
                      onClick={() => {
                        action.clear();
                        setSelected(x);
                      }}
                    >
                      Suspend
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Data>
      </section>
      {(invite || selected) && (
        <Dialog
          title={invite ? "Invite store staff" : `Suspend ${selected.name}`}
          close={() => {
            setInvite(false);
            setSelected(null);
          }}
        >
          <ActionForm onSubmit={submit} busy={action.busy} error={action.error}>
            {invite ? (
              <>
                <Field label="Full name">
                  <input name="name" minLength={2} maxLength={80} required />
                </Field>
                <Field label="Mobile number">
                  <input
                    name="phone"
                    type="tel"
                    pattern="\+91[6-9][0-9]{9}"
                    placeholder="+91…"
                    required
                  />
                </Field>
                <p className="hint">
                  This invitation cannot grant prescription review or other
                  clinical permissions.
                </p>
              </>
            ) : (
              <Field label="Suspension reason">
                <textarea
                  name="reason"
                  minLength={8}
                  maxLength={300}
                  required
                />
              </Field>
            )}
          </ActionForm>
        </Dialog>
      )}
    </>
  );
}
export function History() {
  const q = useData("/history");
  return (
    <>
      <PageHeading
        title="Activity log"
        description="Recent audited activity by members of your store. Times are shown in IST."
      />
      <section className="panel">
        <Data q={q}>
          <Table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Action</th>
                <th>Role</th>
                <th>Record</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {q.data?.data.map((x: any) => (
                <tr key={x._id}>
                  <td>{date(x.at)}</td>
                  <td>{label(x.action.replace("pharmacy.", ""))}</td>
                  <td>{label(x.actorRole)}</td>
                  <td>{short(x.resourceId)}</td>
                  <td className="reason-cell">{x.reason || "—"}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Data>
      </section>
    </>
  );
}
export function Operations() {
  const q = useData("/readiness");
  if (q.isPending) return <Loading />;
  if (!q.data) return <ErrorNotice error={q.error} />;
  return (
    <>
      <PageHeading
        title="Service readiness"
        description="Implemented operations and the shared integrations still awaiting their owners."
      />
      <div className="warning">
        <AlertCircle size={20} />
        <span>
          Emergency sourcing is not a medical emergency service. This workflow
          remains disabled pending approved rules and integrations.
        </span>
      </div>
      <section className="panel">
        {q.data.capabilities.map((x: any) => (
          <div className="readiness" key={x.id}>
            <span className="tile-icon">
              {x.available ? <CheckCircle2 /> : <Clock3 />}
            </span>
            <div>
              <strong>{x.label}</strong>
              <p>{x.reason ?? "Connected to shared backend records."}</p>
            </div>
            <Badge value={x.available ? "available" : "pending"} />
          </div>
        ))}
      </section>
      <section className="panel padded">
        <h2>Connection behavior</h2>
        <p>
          REST is authoritative. Queues refresh every 20 seconds and on
          reconnect or returning to the tab. Business actions require a server
          response; no offline clinical or financial mutations are cached.
        </p>
        <p>
          SMS verification and private file viewing require real configured
          providers. No demo OTP or public prescription link is supplied.
        </p>
      </section>
    </>
  );
}
export function Application({ account }: { account: PharmacyIdentity }) {
  const q = useData("/application"),
    action = useAction();
  async function upload(file?: File) {
    if (!file) return;
    try {
      if (file.size > 8 * 1024 * 1024 || file.size < 1024)
        throw new Error("Choose a PDF, PNG or JPEG between 1 KB and 8 MB.");
      const contentBase64 = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(",")[1]);
        r.onerror = reject;
        r.readAsDataURL(file);
      });
      await action.run(
        () =>
          command("/application/evidence", {
            contentBase64,
            mimeType: file.type,
          }),
        "Private verification document uploaded.",
      );
    } catch (e) {
      if (!(e instanceof Error)) return;
      try {
        await action.run(() => Promise.reject(e));
      } catch {
        /* inline */
      }
    }
  }
  return (
    <>
      <PageHeading
        title="Store & credentials"
        description="Store approval and pharmacist credential approval are separate decisions."
      />
      <Notice>{action.notice}</Notice>
      <ErrorNotice error={action.error} />
      <section className="panel padded">
        <div className="store-heading">
          <span className="tile-icon">
            <Store />
          </span>
          <div>
            <h2>{account.storeName}</h2>
            <Badge value={account.storeStatus} />
          </div>
        </div>
        <dl>
          <dt>Account</dt>
          <dd>{account.name}</dd>
          <dt>Mobile</dt>
          <dd>{account.phoneMasked}</dd>
          <dt>Store licence</dt>
          <dd>{q.data?.licenseNumber ?? "—"}</dd>
          <dt>Clinical registration</dt>
          <dd>{q.data?.registration || "Not submitted"}</dd>
          <dt>Clinical approval</dt>
          <dd>{q.data?.clinicalApproved ? "Approved" : "Not granted"}</dd>
          <dt>Evidence uploaded</dt>
          <dd>{date(q.data?.documentUploadedAt)}</dd>
        </dl>
        {account.storeStatus !== "active" && (
          <div className="warning">
            Operational access remains disabled until administration approves
            the pharmacy.
          </div>
        )}
        {account.owner && (
          <Field
            label="Upload private verification evidence"
            hint="PDF, PNG or JPEG; 1 KB to 8 MB. A configured private storage provider is required."
          >
            <input
              type="file"
              accept="application/pdf,image/png,image/jpeg"
              disabled={action.busy}
              onChange={(e) => upload(e.target.files?.[0])}
            />
          </Field>
        )}
        <p className="hint">
          Contact administration for credential verification or corrections. An
          owner invitation does not grant pharmacist status.
        </p>
        <ErrorNotice error={q.error} />
      </section>
    </>
  );
}
