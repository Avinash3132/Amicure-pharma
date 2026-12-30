import { useState } from "react";
import { Field, Badge } from "../components";
import { Resource, short, useAction, human } from "./common";
type Metrics = {
  available: number;
  days: number;
  conversion: {
    numerator: number;
    denominator: number;
    rate: number | null;
    exclusions: string;
  };
  safety: {
    locale: string;
    correct: number;
    total: number;
    critical: number;
    passed: boolean;
  }[];
  dispatch: {
    observed: number;
    unknown: number;
    violations: number;
    bypasses: number;
  };
  handoffs: {
    queued: number;
    requested: number;
    accepted: number;
    resolved: number;
    meanPickupSeconds: number | null;
  };
  ocr: Record<string, number>;
  reviewMeanSeconds: number | null;
  noShows: number;
  failed: number;
  callbackFailures: number;
  deflections: number;
};
type Job = {
  _id: string;
  state: string;
  disposition: string;
  extraction: number;
  attempts: number;
  failure?: string;
  version: number;
};
export function Overview() {
  const [days, setDays] = useState("30"),
    [attribution, attr] = useState("7");
  return (
    <>
      <div className="health-toolbar">
        <Field label="Cohort window">
          <select value={days} onChange={(e) => setDays(e.target.value)}>
            {[7, 30, 90].map((d) => (
              <option key={d} value={d}>
                {d} days
              </option>
            ))}
          </select>
        </Field>
        <Field label="Order attribution window">
          <select value={attribution} onChange={(e) => attr(e.target.value)}>
            {[3, 7, 14].map((d) => (
              <option key={d} value={d}>
                {d} days
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Resource<Metrics>
        path={"/overview?days=" + days + "&attribution=" + attribution}
      >
        {(m) => (
          <>
            <div className="health-stats">
              {[
                [
                  "OCR backlog",
                  m.ocr.QUEUED ?? 0,
                  (m.ocr.FAILED ?? 0) + " failed jobs",
                ],
                [
                  "Handoffs waiting",
                  m.handoffs.queued,
                  m.handoffs.accepted + " accepted in cohort",
                ],
                [
                  "Review turnaround",
                  m.reviewMeanSeconds === null
                    ? "—"
                    : Math.round(m.reviewMeanSeconds / 60) + " min",
                  "Mean signed review time",
                ],
                [
                  "Consultation conversion",
                  m.conversion.rate === null
                    ? "—"
                    : Math.round(m.conversion.rate * 100) + "%",
                  m.conversion.numerator +
                    " of " +
                    m.conversion.denominator +
                    " matured consultations",
                ],
              ].map(([name, value, detail]) => (
                <div key={name} className="health-card">
                  <span>{name}</span>
                  <strong>{value}</strong>
                  <small>{detail}</small>
                </div>
              ))}
            </div>
            <div className="health-columns">
              <section className="health-panel">
                <h2>Escalation safety by language</h2>
                <p>
                  Target ≥95% of adjudicated escalation cases and zero
                  unresolved critical failures.
                </p>
                <table>
                  <thead>
                    <tr>
                      <th>Locale</th>
                      <th>Correct / total</th>
                      <th>Critical</th>
                      <th>Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.safety.map((l) => (
                      <tr key={l.locale}>
                        <td>
                          {new Intl.DisplayNames(["en"], {
                            type: "language",
                          }).of(l.locale)}
                        </td>
                        <td>
                          {l.correct} / {l.total}
                        </td>
                        <td>{l.critical}</td>
                        <td>
                          {l.total
                            ? l.passed
                              ? "Passed"
                              : "Below target"
                            : "No cases"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
              <section className="health-panel">
                <h2>Dispatch evidence</h2>
                <p>Rider transition coverage is unverified.</p>
                <dl>
                  {Object.entries({
                    Observed: m.dispatch.observed,
                    Violations: m.dispatch.violations,
                    "Unknown evidence": m.dispatch.unknown,
                    "Blocked attempts": m.dispatch.bypasses,
                  }).map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            </div>
            <section className="health-panel">
              <h2>Care operations</h2>
              <dl>
                {Object.entries({
                  "Pharmacists reporting availability": m.available,
                  "Handoffs requested": m.handoffs.requested,
                  "Handoffs resolved": m.handoffs.resolved,
                  "Mean pickup":
                    m.handoffs.meanPickupSeconds === null
                      ? "—"
                      : Math.round(m.handoffs.meanPickupSeconds) + " sec",
                  "Booking failures": m.failed,
                  "No-shows": m.noShows,
                  "Callback errors": m.callbackFailures,
                  "Assistant deflections": m.deflections,
                }).map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </>
        )}
      </Resource>
    </>
  );
}
export function Jobs() {
  const a = useAction(),
    [reason, setReason] = useState("");
  return (
    <section className="health-panel">
      <h2>Extraction queue</h2>
      <Field label="Reason for queue action">
        <input
          value={reason}
          maxLength={300}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      {a.feedback}
      <Resource<Job[]> path="/jobs">
        {(rows) =>
          rows.length ? (
            rows.map((j) => (
              <article className="health-row" key={j._id}>
                <div>
                  <strong>Job {short(j._id)}</strong>
                  <p>
                    Extraction {j.extraction} · {j.attempts} attempts{" "}
                    {j.failure ? "· " + human(j.failure) : ""}
                  </p>
                </div>
                <Badge value={j.state} />
                <span>{human(j.disposition)}</span>
                <div className="health-actions">
                  {["retry", "quarantine", "escalate"].map((action) => (
                    <button
                      className="button"
                      key={action}
                      disabled={
                        a.busy ||
                        reason.trim().length < 8 ||
                        j.state === "SUCCEEDED" ||
                        j.disposition === "QUARANTINED" ||
                        (action === "retry" && j.state !== "FAILED")
                      }
                      onClick={() =>
                        void a.submit(
                          "/jobs/" + j._id,
                          { version: j.version, action, reason },
                          "Queue updated.",
                        )
                      }
                    >
                      {human(action)}
                    </button>
                  ))}
                </div>
              </article>
            ))
          ) : (
            <p>No extraction jobs are recorded.</p>
          )
        }
      </Resource>
    </section>
  );
}
