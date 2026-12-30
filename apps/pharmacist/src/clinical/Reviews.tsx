import { useState, useEffect } from "react";
import { Clock3 } from "lucide-react";
import {
  medicineFields,
  type ReviewDetail,
  type ClinicalMetrics,
  type ReviewDecision,
  type ReviewRow,
  type Fields,
} from "@amicure/shared";
import {
  Badge,
  Empty,
  Field,
  Loading,
  ErrorNotice,
  label,
} from "../components";
import { command } from "../api";
import {
  base,
  useClinicalQuery,
  statusLabel,
  queueAge,
  clinicalDate,
} from "./api";
const filters = [
  "All",
  "New",
  "OCR running",
  "Ready for review",
  "Manual review",
  "Needs clarification",
  "Approved",
  "Rejected",
];
function matches(r: ReviewRow, f: string) {
  if (f === "All") return true;
  if (f === "New") return r.unread && r.status === "PENDING_REVIEW";
  if (f === "OCR running")
    return r.ocr === "PROCESSING" && r.status === "PENDING_REVIEW";
  if (f === "Ready for review")
    return r.ocr === "SUCCEEDED" && r.status === "PENDING_REVIEW";
  if (f === "Manual review")
    return r.ocr === "FAILED" && r.status === "PENDING_REVIEW";
  return statusLabel(r.status) === f;
}
export function Reviews({ incoming }: { incoming: boolean }) {
  const q = useClinicalQuery<ReviewRow[]>("/reviews");
  const metrics = useClinicalQuery<ClinicalMetrics>("/metrics");
  const [filter, setFilter] = useState("All"),
    [selected, select] = useState(""),
    [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false);
  async function open(r: ReviewRow) {
    setBusy(true);
    setError(null);
    try {
      await command(base + "/reviews/" + r.id + "/claim", {
        version: r.version,
      });
      select(r.id);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
      void q.refetch();
    }
  }
  if (q.error)
    return <ErrorNotice error={q.error} retry={() => void q.refetch()} />;
  if (!q.data) return <Loading />;
  const rows = q.data.filter(
    (r) => (!incoming || r.source === "Provider fixture") && matches(r, filter),
  );
  if (selected)
    return (
      <Review
        id={selected}
        close={() => {
          select("");
          void q.refetch();
        }}
      />
    );
  return (
    <div className="panel">
      <div className="clinical-toolbar">
        <h2>
          {incoming ? "Provider intake" : "Assigned prescriptions"}{" "}
          <small>{rows.length}</small>
        </h2>
        <Field label="Queue filter">
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            {filters.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </Field>
      </div>
      {!incoming && metrics.data && (
        <details>
          <summary>Queue metrics</summary>
          <p>
            {metrics.data.reviewed} reviewed · Average turnaround{" "}
            {metrics.data.meanReviewMinutes ?? "—"} min · OCR fields corrected{" "}
            {metrics.data.correctedFields}/{metrics.data.extractedFields} ·{" "}
            {metrics.data.unresolvedReviewedItems} unmatched at decision ·
            Average handoff pickup {metrics.data.meanPickupMinutes ?? "—"} min ·
            Dispatch telemetry unavailable
          </p>
        </details>
      )}
      <ErrorNotice error={error} />
      {rows.length === 0 ? (
        <Empty
          title="No matching prescriptions"
          detail="Choose another filter or check the queue again later."
        />
      ) : (
        rows.map((r) => (
          <article className="clinical-row" key={r.id}>
            <div>
              <strong>{r.id}</strong>
              <p>
                {r.leg} · {r.source} · {r.owner ?? "Unclaimed"}
              </p>
            </div>
            <div>
              <Badge value={r.status} />
              <p>
                OCR {statusLabel(r.ocr)} · {queueAge(r.created)}
              </p>
            </div>
            <button
              className="button"
              disabled={
                busy ||
                r.status !== "PENDING_REVIEW" ||
                r.owner === "Another reviewer"
              }
              onClick={() => void open(r)}
            >
              {r.owner === "You" ? "Reopen review" : "Claim & review"}
            </button>
          </article>
        ))
      )}
    </div>
  );
}

function Review({ id, close }: { id: string; close: () => void }) {
  const q = useClinicalQuery<ReviewDetail>("/reviews/" + id);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (q.error || (q.data && q.data.leaseUntil <= now))
    return (
      <>
        <ErrorNotice
          error={
            q.error ??
            new Error("Your claim expired. Reopen the current queue.")
          }
        />
        <button className="button" onClick={close}>
          Back to queue
        </button>
      </>
    );
  return q.data ? (
    <ReviewForm key={id + ":" + q.data.version} item={q.data} close={close} />
  ) : (
    <Loading />
  );
}
function ReviewForm({
  item: r,
  close,
}: {
  item: ReviewDetail;
  close: () => void;
}) {
  const [fields, setFields] = useState<Fields>(r.raw),
    [candidate, choose] = useState(""),
    [search, setSearch] = useState(""),
    [reason, note] = useState(""),
    [confirmed, confirm] = useState(false),
    [ddi, check] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(),
    [showContext, show] = useState(false),
    [done, setDone] = useState("");
  const ctx = useClinicalQuery<{
    scope: string;
    note: string;
    purpose: string;
    provenance: string;
    expiresAt: number;
  }>("/reviews/" + r.id + "/context", showContext);
  async function decide(decision: ReviewDecision["decision"]) {
    setBusy(true);
    setError(null);
    try {
      const result = await command<ReviewRow>(
        base + "/reviews/" + r.id + "/decision",
        {
          version: r.version,
          decision,
          fields,
          candidate,
          reason,
          confirmed,
          ddiChecked: ddi,
          dataset: r.dataset,
        },
      );
      setDone(statusLabel(result.status));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  if (done)
    return (
      <div className="panel">
        <h2>
          {done} · {r.id}
        </h2>
        <p>Training decision recorded for revision {r.sourceRevision}.</p>
        <button className="button" onClick={close}>
          Back to queue
        </button>
      </div>
    );
  return (
    <>
      <div className="clinical-toolbar">
        <button className="text-button" onClick={close}>
          ← Queue
        </button>
        <span>
          <Clock3 size={14} /> Claim ends {clinicalDate(r.leaseUntil)}
        </span>
      </div>
      <div className="clinical-grid">
        <div>
          <section className="panel">
            <h2>Original document</h2>
            <p>
              {r.patient} · {r.leg} · Revision {r.sourceRevision}
            </p>
            <div className="training-document">
              <small>TRAINING DOCUMENT</small>
              <h3>Prescription {r.id}</h3>
              <pre>{r.original}</pre>
            </div>
            {r.provider && (
              <p>
                <strong>{r.provider.issuer}</strong>
                <br />
                {r.provider.consultation} · {clinicalDate(r.provider.issued)}
                <br />
                Source verification · {r.provider.verification}
              </p>
            )}
          </section>
          <section className="panel">
            <h2>Patient context</h2>
            <button className="button" onClick={() => show(!showContext)}>
              {showContext ? "Hide context" : "Check consent & view"}
            </button>
            {showContext &&
              (ctx.error ? (
                <ErrorNotice error={ctx.error} />
              ) : ctx.data && Date.now() < ctx.data.expiresAt ? (
                <p>
                  <strong>{ctx.data.scope}</strong>
                  <br />
                  {ctx.data.note}
                  <br />
                  {ctx.data.provenance} · {ctx.data.purpose}
                </p>
              ) : (
                <p>Checking current access…</p>
              ))}
          </section>
        </div>
        <section className="panel">
          <h2>Dispensing interpretation</h2>
          <p>
            {r.confidence === null
              ? "OCR " + label(r.ocr) + ". Transcribe the original manually."
              : "OCR confidence " +
                Math.round(r.confidence * 100) +
                "% · Confirm each field against the original."}
          </p>
          <details>
            <summary>Raw OCR text</summary>
            <pre>
              {Object.values(r.raw).filter(Boolean).join(" · ") ||
                "No extraction available."}
            </pre>
          </details>
          <div className="form-grid">
            {medicineFields.map((k) => (
              <Field key={k} label={statusLabel(k)}>
                <input
                  value={fields[k]}
                  maxLength={160}
                  onChange={(e) =>
                    setFields({ ...fields, [k]: e.target.value })
                  }
                />
              </Field>
            ))}
          </div>
          <Field label="Search training catalog">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name, strength or form"
            />
          </Field>
          <Field label="Catalog match">
            <select value={candidate} onChange={(e) => choose(e.target.value)}>
              <option value="">Unmatched</option>
              {r.candidates
                .filter(
                  (c) =>
                    c.id === candidate ||
                    c.label.toLowerCase().includes(search.toLowerCase()),
                )
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Correction or patient-facing reason">
            <textarea
              maxLength={400}
              value={reason}
              onChange={(e) => note(e.target.value)}
            />
          </Field>
          <p>
            Interaction coverage <strong>{r.ddi}</strong> · {r.dataset}
          </p>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={ddi}
              onChange={(e) => check(e.target.checked)}
            />
            I independently checked interactions, including gaps in coverage.
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => confirm(e.target.checked)}
            />
            I checked the exact item and directions against the original.
          </label>
          <ErrorNotice error={error} />
          <div className="clinical-actions">
            <button
              className="button primary"
              disabled={busy || !confirmed || !ddi || !candidate}
              onClick={() => void decide("APPROVED")}
            >
              Approve revision
            </button>
            <button
              className="button"
              disabled={busy || reason.trim().length < 8}
              onClick={() => void decide("NEEDS_CLARIFICATION")}
            >
              Request clarification
            </button>
            <button
              className="button"
              disabled={busy || reason.trim().length < 8}
              onClick={() => void decide("REJECTED")}
            >
              Reject
            </button>
          </div>
        </section>
      </div>
    </>
  );
}
