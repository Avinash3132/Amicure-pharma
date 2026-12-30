import { useState } from "react";
import { Field, Badge, ErrorNotice, date } from "../components";
import { api } from "../api";
import { Input, Resource, entries, root, useAction } from "./common";
type Credential = {
  _id: string;
  professionalId: string;
  name: string;
  kind: string;
  specialty: string;
  source: string;
  version: number;
  state: string;
  expiresAt?: string;
};
function Case({ c }: { c: Credential }) {
  const [evidence, setEvidence] = useState<{
      registration: string;
      evidenceRef: string;
    } | null>(null),
    [error, setError] = useState<unknown>(),
    [checked, setChecked] = useState(false),
    [reason, setReason] = useState(""),
    [expiry, setExpiry] = useState("");
  const a = useAction();
  async function open() {
    try {
      setEvidence(await api(root + "/credentials/" + c._id + "/evidence"));
    } catch (e) {
      setEvidence(null);
      setError(e);
    }
  }
  return (
    <details className="health-detail">
      <summary>
        <strong>{c.name}</strong>
        <span>
          {c.kind} · {c.specialty || "General"}
        </span>
        <Badge value={c.state} />
      </summary>
      <div className="health-body">
        <p>
          {c.source} · Expires {date(c.expiresAt)}
        </p>
        <button className="button" onClick={() => void open()}>
          Inspect evidence reference
        </button>
        <ErrorNotice error={error} />
        {evidence && (
          <dl>
            <div>
              <dt>Registration</dt>
              <dd>{evidence.registration}</dd>
            </div>
            <div>
              <dt>Private evidence reference</dt>
              <dd>{evidence.evidenceRef}</dd>
            </div>
          </dl>
        )}
        <Field label="Decision reason">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={300}
          />
        </Field>
        <Field label="Credential expiry">
          <input
            type="date"
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
          />
        </Field>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={checked}
            disabled={!evidence}
            onChange={(e) => setChecked(e.target.checked)}
          />
          I checked the registration against its evidence source.
        </label>
        <div className="health-actions">
          {(c.state === "VERIFIED"
            ? ["SUSPENDED"]
            : c.state === "PENDING"
              ? ["VERIFIED", "REJECTED"]
              : ["VERIFIED"]
          ).map((state) => (
            <button
              className="button"
              key={state}
              disabled={
                a.busy ||
                reason.trim().length < 8 ||
                (state === "VERIFIED" && (!checked || !expiry))
              }
              onClick={() =>
                void a.submit(
                  "/credentials/" + c._id,
                  {
                    version: c.version,
                    state,
                    reason,
                    evidenceChecked: checked,
                    ...(state === "VERIFIED"
                      ? {
                          expiresAt: new Date(
                            expiry + "T00:00:00Z",
                          ).toISOString(),
                        }
                      : {}),
                  },
                  "Credential decision recorded.",
                )
              }
            >
              {state === "VERIFIED"
                ? "Verify"
                : state === "REJECTED"
                  ? "Reject"
                  : "Suspend"}
            </button>
          ))}
        </div>
        {a.feedback}
      </div>
    </details>
  );
}
export function Verification() {
  const a = useAction();
  return (
    <>
      <details className="health-panel">
        <summary>Submit a credential for review</summary>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const f = e.currentTarget;
            if (
              await a.submit(
                "/credentials",
                entries(f),
                "Submitted for independent verification.",
              )
            )
              f.reset();
          }}
        >
          <div className="health-form">
            <Field label="Profession">
              <select name="kind">
                <option value="doctor">Doctor</option>
                <option value="pharmacist">Pharmacist</option>
              </select>
            </Field>
            <Input name="name" label="Professional name" />
            <Input
              name="professionalId"
              label="Provider professional ID or pharmacy account ID"
            />
            <Input name="registration" label="Registration identifier" />
            <Input name="source" label="Verification source" />
            <Input name="evidenceRef" label="Private evidence reference" />
            <Input name="specialty" label="Specialty" required={false} />
          </div>
          <button className="button primary" disabled={a.busy}>
            Submit credential
          </button>
          {a.feedback}
        </form>
      </details>
      <section className="health-panel">
        <h2>Professional verification</h2>
        <Resource<Credential[]> path="/credentials">
          {(rows) =>
            rows.length ? (
              rows.map((c) => <Case key={c._id + ":" + c.version} c={c} />)
            ) : (
              <p>No credentials submitted.</p>
            )
          }
        </Resource>
      </section>
    </>
  );
}
