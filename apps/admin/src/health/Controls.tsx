import { useState } from "react";
import { Badge, Field, ErrorNotice, date } from "../components";
import { api } from "../api";
import { Input, Resource, entries, root, useAction, human } from "./common";
type Service = {
  key: string;
  mode: string;
  version: number;
  dependency: string;
};
export function Services({
  rollout,
  mode,
}: {
  rollout: boolean;
  mode: string;
}) {
  const [reason, setReason] = useState("");
  const a = useAction();
  return (
    <section className="health-panel">
      <h2>Service rollout</h2>
      <p>Environment · {mode}</p>
      {rollout && (
        <Field label="Rollout reason">
          <input
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      )}
      {a.feedback}
      <Resource<{
        provider: string;
        webhook: string;
        applied: number;
        quarantined: number;
        lastReceivedAt: string | null;
      }> path="/provider-status">
        {(p) => (
          <aside>
            <h3>Consultation provider</h3>
            <p>
              {p.provider} · Webhook {p.webhook.toLowerCase()}
            </p>
            <p>
              Last 24 hours · {p.applied} applied · {p.quarantined} quarantined
              · Last receipt {date(p.lastReceivedAt ?? undefined)}
            </p>
          </aside>
        )}
      </Resource>
      <Resource<Service[]> path="/services">
        {(items) =>
          items.map((s) => (
            <article key={s.key} className="health-row">
              <div>
                <strong>{s.key.toUpperCase()}</strong>
                <p>{s.dependency}</p>
              </div>
              <Badge value={s.mode} />
              {rollout &&
                (s.mode !== "disabled" ||
                  (mode === "development-demo" &&
                    ["records", "ocr", "assistant", "handoffs"].includes(
                      s.key,
                    ))) && (
                  <button
                    className="button"
                    disabled={a.busy || reason.trim().length < 8}
                    onClick={() =>
                      void a.submit(
                        "/services/" + s.key,
                        {
                          version: s.version,
                          mode:
                            s.mode === "disabled"
                              ? "development-demo"
                              : "disabled",
                          reason,
                        },
                        "Rollout setting saved.",
                      )
                    }
                  >
                    {s.mode === "disabled" ? "Enable demo" : "Disable"}
                  </button>
                )}
            </article>
          ))
        }
      </Resource>
    </section>
  );
}
type PrivacyRow = {
  _id: string;
  requestRef: string;
  category: string;
  state: string;
  version: number;
};
type Entry = { at: string; grantee: string; purpose: string; outcome: string };
function Case({ row: c }: { row: PrivacyRow }) {
  const [reason, setReason] = useState(""),
    [rows, setRows] = useState<Entry[] | null>(null),
    [error, setError] = useState<unknown>();
  const a = useAction();
  async function load(download: boolean) {
    setError(null);
    try {
      const data = await api<Entry[]>(root + "/privacy/" + c._id + "/audit", {
        method: "POST",
        body: JSON.stringify({ export: download }),
      });
      if (download) {
        const url = URL.createObjectURL(
          new Blob([JSON.stringify(data, null, 2)], {
            type: "application/json",
          }),
        );
        const link = document.createElement("a");
        link.href = url;
        link.download = "case-access.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else setRows(data);
    } catch (e) {
      setRows(null);
      setError(e);
    }
  }
  return (
    <details className="health-detail">
      <summary>
        <strong>{c.requestRef}</strong>
        <span>{human(c.category)}</span>
        <Badge value={c.state} />
      </summary>
      <div className="health-body">
        <div className="health-actions">
          <button className="button" onClick={() => void load(false)}>
            Inspect access audit
          </button>
          <button className="button" onClick={() => void load(true)}>
            Export this case
          </button>
        </div>
        <ErrorNotice error={error} />
        {rows &&
          (rows.length ? (
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Grantee</th>
                  <th>Purpose</th>
                  <th>Outcome</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td>{date(r.at)}</td>
                    <td>{r.grantee}</td>
                    <td>{human(r.purpose)}</td>
                    <td>{r.outcome}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>No access events match this request reference.</p>
          ))}
        {c.state !== "CLOSED" && (
          <>
            <Field label="Privacy case reason">
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            <button
              className="button"
              disabled={a.busy || reason.trim().length < 8}
              onClick={() =>
                void a.submit(
                  "/privacy/" + c._id,
                  {
                    version: c.version,
                    state: c.state === "OPEN" ? "IN_REVIEW" : "CLOSED",
                    reason,
                  },
                  "Case updated.",
                )
              }
            >
              {c.state === "OPEN" ? "Start review" : "Close case"}
            </button>
          </>
        )}
        {a.feedback}
      </div>
    </details>
  );
}
export function Privacy() {
  const a = useAction();
  return (
    <>
      <details className="health-panel">
        <summary>Open a privacy case</summary>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const f = e.currentTarget;
            if (await a.submit("/privacy", entries(f), "Case recorded."))
              f.reset();
          }}
        >
          <div className="health-form">
            <Input label="Request reference" name="requestRef" />
            <Field label="Request category">
              <select name="category">
                <option value="ACCESS_INCIDENT">Access incident</option>
                <option value="RETENTION">Retention</option>
                <option value="DELETION">Deletion request</option>
              </select>
            </Field>
            <Input label="Operational reason" name="reason" maxLength={300} />
          </div>
          <button className="button primary" disabled={a.busy}>
            Open case
          </button>
          {a.feedback}
        </form>
      </details>
      <section className="health-panel">
        <h2>Privacy cases</h2>
        <Resource<PrivacyRow[]> path="/privacy">
          {(items) =>
            items.length ? (
              items.map((c) => <Case key={c._id + ":" + c.version} row={c} />)
            ) : (
              <p>No open or historical cases.</p>
            )
          }
        </Resource>
      </section>
    </>
  );
}
