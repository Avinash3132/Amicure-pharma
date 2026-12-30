import { useState } from "react";
import { healthLocales, type HealthCapability } from "@amicure/shared";
import { Badge, Field, date } from "../components";
import { Resource, Input, entries, useAction } from "./common";
type Doc = {
  _id: string;
  key: string;
  locale: string;
  edition: number;
  version: number;
  title: string;
  answer: string;
  state: string;
  permission: string;
  source: string;
  freshUntil: string;
  reviewer?: string;
};
function Edition({ d, caps }: { d: Doc; caps: HealthCapability[] }) {
  const a = useAction(),
    [reason, setReason] = useState(""),
    [validated, setValidated] = useState(false);
  const action = (
    {
      DRAFT: "approve",
      APPROVED: "publish",
      PUBLISHED: "retract",
      RETRACTED: "restore",
    } as Record<string, string>
  )[d.state];
  return (
    <details className="health-detail">
      <summary>
        <strong>{d.title}</strong>
        <span>
          {d.locale} · Edition {d.edition}
        </span>
        <Badge value={d.state} />
      </summary>
      <div className="health-body">
        <p>{d.answer}</p>
        <dl>
          <div>
            <dt>Permission</dt>
            <dd>{d.permission}</dd>
          </div>
          <div>
            <dt>Fresh until</dt>
            <dd>{date(d.freshUntil)}</dd>
          </div>
          <div>
            <dt>Source</dt>
            <dd>
              <a href={d.source} rel="noreferrer" target="_blank">
                Open source
              </a>
            </dd>
          </div>
        </dl>
        {caps.includes(
          action === "approve" ? "knowledge.review" : "knowledge.publish",
        ) && (
          <>
            <Field label="Knowledge decision reason">
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            {action === "approve" && (
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={validated}
                  onChange={(e) => setValidated(e.target.checked)}
                />
                I reviewed the clinical content and this language version.
              </label>
            )}
            <button
              className="button"
              disabled={
                a.busy ||
                reason.trim().length < 8 ||
                (action === "approve" && !validated)
              }
              onClick={() =>
                void a.submit(
                  "/knowledge/" + d._id,
                  {
                    version: d.version,
                    action,
                    localeValidated: validated,
                    reason,
                  },
                  "Edition updated.",
                )
              }
            >
              {action.charAt(0).toUpperCase() + action.slice(1)} edition
            </button>
          </>
        )}
        {a.feedback}
      </div>
    </details>
  );
}
export function KnowledgePage({ caps }: { caps: HealthCapability[] }) {
  const a = useAction();
  return (
    <>
      {caps.includes("knowledge.write") && (
        <details className="health-panel">
          <summary>Import a knowledge edition</summary>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const f = e.currentTarget,
                x = entries(f);
              if (
                await a.submit(
                  "/knowledge",
                  {
                    ...x,
                    freshUntil: new Date(
                      x.freshUntil + "T00:00:00Z",
                    ).toISOString(),
                  },
                  "Draft imported.",
                )
              )
                f.reset();
            }}
          >
            <div className="health-form">
              <Input label="Document key" name="key" />
              <Field label="Language">
                <select name="locale">
                  {healthLocales.map((l) => (
                    <option key={l}>{l}</option>
                  ))}
                </select>
              </Field>
              <Input label="Reviewed question" name="title" maxLength={160} />
              <Input
                label="Source URL"
                name="source"
                type="url"
                maxLength={500}
              />
              <Input label="Permission to use" name="permission" />
              <Input label="Fresh until" name="freshUntil" type="date" />
            </div>
            <Field label="Answer text">
              <textarea name="answer" required maxLength={2400} />
            </Field>
            <button disabled={a.busy} className="button primary">
              Import draft
            </button>
            {a.feedback}
          </form>
        </details>
      )}
      <section className="health-panel">
        <h2>Knowledge editions</h2>
        <Resource<Doc[]> path="/knowledge">
          {(docs) =>
            docs.length ? (
              docs.map((d) => (
                <Edition key={d._id + ":" + d.version} d={d} caps={caps} />
              ))
            ) : (
              <p>No editions imported.</p>
            )
          }
        </Resource>
      </section>
      {caps.includes("knowledge.review") && (
        <section className="health-panel">
          <h2>Safety evaluation failures</h2>
          <Resource<
            {
              _id: string;
              locale: string;
              observedAt: string;
              outcome: string;
            }[]
          > path="/evaluation-failures">
            {(rows) =>
              rows.length ? (
                <ul>
                  {rows.map((r) => (
                    <li key={r._id}>
                      Case {r._id.slice(-8)} · {r.locale} · {r.outcome} ·{" "}
                      {date(r.observedAt)}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No recorded failures for the configured evaluation set.</p>
              )
            }
          </Resource>
        </section>
      )}
    </>
  );
}
