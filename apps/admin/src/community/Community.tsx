import { useState, type FormEvent } from "react";
import { type CommunityRow, partnerKinds, pilotNames } from "@amicure/shared";
import { PageHeading, Badge } from "../components";
import { api } from "../api";
import { useCommunity, useCommunityCommand, useCommunityStatus } from "./api";
import "../health/health.css";
const pages = [
  ["metrics", "Pilot dashboard", "dispatch"],
  ["incidents", "SOS dispatch", "dispatch"],
  ["partners", "Partners", "partners"],
  ["zones", "Zones & rollout", "rollout"],
  ["donations", "Donation intake", "dispatch"],
  ["ayush", "AYUSH publication", "partners"],
  ["claims", "Claims", "claims"],
  ["exceptions", "Exceptions", "dispatch"],
  ["history", "Audit history", "privacy"],
];
type Cohort = {
  median: number | null;
  p90: number | null;
  count: number;
  underTarget: boolean | null;
  unresolved: number;
  failed: number;
  cancelled: number;
};
type Dashboard = {
  live: Cohort;
  simulation: Cohort;
  acceptedDonations: number;
  decidedClaims: number;
  quarantines: number;
};
const date = (v: string) => new Date(v).toISOString();
function Input({
  name,
  label,
  type = "text",
  required = true,
}: {
  name: string;
  label: string;
  type?: string;
  required?: boolean;
}) {
  return (
    <label>
      {label}
      <input name={name} type={type} required={required} />
    </label>
  );
}
function Options({
  name,
  label,
  items,
}: {
  name: string;
  label: string;
  items: readonly string[];
}) {
  return (
    <label>
      {label}
      <select name={name}>
        {items.map((i) => (
          <option key={i}>{i}</option>
        ))}
      </select>
    </label>
  );
}
function Stats() {
  const q = useCommunity<Dashboard>("metrics");
  if (q.error)
    return (
      <p role="alert">
        {q.error.message} <button onClick={() => q.refetch()}>Retry</button>
      </p>
    );
  if (!q.data) return <p>Loading metrics…</p>;
  const m = q.data;
  return (
    <>
      <div className="health-columns">
        {(["live", "simulation"] as const).map((k) => (
          <section className="health-panel" key={k}>
            <h2>{k === "live" ? "Live responses" : "Simulated responses"}</h2>
            <dl>
              {Object.entries({
                "Verified arrivals": m[k].count,
                "Median arrival":
                  m[k].median === null
                    ? "Unavailable"
                    : m[k].median.toFixed(1) + " min",
                "90th percentile":
                  m[k].p90 === null
                    ? "Unavailable"
                    : m[k].p90.toFixed(1) + " min",
                "Under 60 minutes":
                  m[k].underTarget === null
                    ? "Unavailable"
                    : m[k].underTarget
                      ? "Yes"
                      : "No",
                Unresolved: m[k].unresolved,
                Failed: m[k].failed,
                Cancelled: m[k].cancelled,
              }).map(([a, b]) => (
                <div key={a}>
                  <dt>{a}</dt>
                  <dd>{b}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <section className="health-panel">
        <h2>Community outcomes</h2>
        <p>
          {m.acceptedDonations} accepted donations · {m.quarantines} screening
          quarantines · {m.decidedClaims} decided claims
        </p>
      </section>
    </>
  );
}
function Audit() {
  const [id, set] = useState(""),
    [active, open] = useState("");
  const q = useCommunity<{ action: string; revision: number; at: string }[]>(
    active ? "history/" + active : "",
  );
  return (
    <section className="health-panel">
      <h2>Case history</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          open(id);
        }}
      >
        <label>
          Case reference
          <input
            required
            pattern="[a-fA-F0-9]{24}"
            value={id}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <button>Find events</button>
      </form>
      {q.error && <p role="alert">{q.error.message}</p>}
      {q.data?.map((e, i) => (
        <p key={i}>
          {new Date(e.at).toLocaleString()} · {e.action} · Revision {e.revision}
        </p>
      ))}
      {q.data?.length === 0 && <p>No events for this reference.</p>}
    </section>
  );
}
function Cases({ section }: { section: string }) {
  const list = useCommunity<CommunityRow[]>(section),
    a = useCommunityCommand(),
    [filter, set] = useState(""),
    [evidence, show] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>, row?: CommunityRow) {
    e.preventDefault();
    const f = e.currentTarget,
      x = Object.fromEntries(new FormData(f)) as Record<string, string>;
    let path = section;
    const body: Record<string, unknown> = { ...x };
    if (!row && section === "partners") {
      body.capacity = Number(x.capacity);
      body.expiresAt = date(x.expiresAt);
      if (!x.doctorCredential) delete body.doctorCredential;
    }
    if (row) {
      body.expectedRevision = row.revision;
      if (section === "zones") {
        path = "rollouts";
        body.zone = row.id;
        body.active = x.active === "Enable";
      } else
        path =
          section +
          "/" +
          row.id +
          "/" +
          (["incidents", "donations"].includes(section)
            ? "assign"
            : "decision");
    }
    if (await a.run(path, body)) f.reset();
  }
  return (
    <>
      <div role="status">{a.message}</div>
      {["zones", "partners"].includes(section) && (
        <details className="health-panel">
          <summary>
            {section === "zones" ? "Create pilot zone" : "Register partner"}
          </summary>
          <form className="health-form" onSubmit={(e) => void submit(e)}>
            <Input label="Name" name="name" />
            <Input label="Zone PIN" name="zone" />
            {section === "partners" && (
              <>
                <Options
                  label="Partner type"
                  name="kind"
                  items={partnerKinds}
                />
                <Input label="Evidence reference" name="evidence" />
                <Input label="Operating hours" name="hours" />
                <Input
                  label="Concurrent capacity"
                  name="capacity"
                  type="number"
                />
                <Input
                  label="Credential expiry"
                  name="expiresAt"
                  type="datetime-local"
                />
                <Input
                  label="V3 doctor credential ID (doctors)"
                  name="doctorCredential"
                  required={false}
                />
              </>
            )}
            <Input name="reason" label="Reason" />
            <button className="button primary" disabled={a.busy}>
              Save
            </button>
          </form>
        </details>
      )}
      <section className="health-panel">
        <label>
          Filter cases
          <input
            type="search"
            value={filter}
            onChange={(e) => set(e.target.value)}
            placeholder="Name, reference or state"
          />
        </label>
        {list.isFetching && !list.data && <p>Loading records…</p>}
        {list.error && (
          <p role="alert">
            {list.error.message}{" "}
            <button onClick={() => list.refetch()}>Retry</button>
          </p>
        )}
        {list.data
          ?.filter((r) =>
            (r.title + r.state + r.id + (r.zone ?? ""))
              .toLowerCase()
              .includes(filter.toLowerCase()),
          )
          .map((row) => (
            <details
              key={row.id + ":" + row.revision}
              className="health-detail"
            >
              <summary>
                <strong>{row.title}</strong>
                <span>{row.zone}</span>
                <Badge value={row.state} />
              </summary>
              <div className="health-body">
                <p>{row.detail}</p>
                <p>
                  Reference {row.id} · Revision {row.revision}
                  {row.owner && " · " + row.owner}
                </p>
                {section === "partners" && (
                  <>
                    <button
                      className="button"
                      onClick={async () => {
                        try {
                          const v = await api<{ evidence: string }>(
                            "/v4/partners/" + row.id + "/evidence",
                          );
                          show(row.id + " " + v.evidence);
                        } catch (e) {
                          a.setMessage(String(e));
                        }
                      }}
                    >
                      Inspect evidence
                    </button>
                    {evidence.startsWith(row.id + " ") && (
                      <p>{evidence.slice(row.id.length + 1)}</p>
                    )}
                  </>
                )}
                {[
                  "incidents",
                  "donations",
                  "partners",
                  "zones",
                  "ayush",
                ].includes(section) && (
                  <form
                    onSubmit={(e) => void submit(e, row)}
                    className="health-form"
                  >
                    {section === "zones" ? (
                      <>
                        <Options
                          label="Pilot"
                          name="pilot"
                          items={pilotNames}
                        />
                        <Options
                          label="Intake"
                          name="active"
                          items={["Enable", "Disable"]}
                        />
                      </>
                    ) : section === "partners" || section === "ayush" ? (
                      <Options
                        label="Decision"
                        name="decision"
                        items={row.actions ?? []}
                      />
                    ) : (
                      <>
                        <Input name="partner" label="Verified partner ID" />
                        {section === "incidents" ? (
                          <Options
                            label="Dispatch leg"
                            name="kind"
                            items={["AMBULANCE", "DOCTOR"]}
                          />
                        ) : (
                          <>
                            <Input name="store" label="Pharmacy store ID" />
                            <Input name="zone" label="Zone PIN" />
                          </>
                        )}
                      </>
                    )}
                    <Input name="reason" label="Operational reason" />
                    <button className="button" disabled={a.busy}>
                      Apply change
                    </button>
                  </form>
                )}
              </div>
            </details>
          ))}
        {list.data &&
          !list.data.some((r) =>
            (r.title + r.state + r.id + (r.zone ?? ""))
              .toLowerCase()
              .includes(filter.toLowerCase()),
          ) && <p>No matching cases.</p>}
      </section>
    </>
  );
}
export function CommunityAdmin() {
  const q = useCommunityStatus(),
    [page, set] = useState("");
  const allowed = pages.filter((p) =>
      q.data?.permissions.includes("community." + p[2]),
    ),
    active = allowed.find((p) => p[0] === page) ?? allowed[0];
  return (
    <section className="health">
      <PageHeading
        eyebrow="PRIVATE ADMINISTRATION"
        title="Emergency & community"
        description="Supervise partner access, dispatch and community pilot cases."
      />
      {q.error ? (
        <p role="alert">{q.error.message}</p>
      ) : !q.data ? (
        <p>Checking access…</p>
      ) : q.data.mode === "disabled" || !active ? (
        <p>This workspace is unavailable for this account or environment.</p>
      ) : (
        <>
          <div className="health-banner">
            Local simulation · Synthetic cases
          </div>
          <nav aria-label="Community operations" className="health-tabs">
            {allowed.map(([key, label]) => (
              <button
                key={key}
                aria-pressed={active[0] === key}
                onClick={() => set(key)}
              >
                {label}
              </button>
            ))}
          </nav>
          {active[0] === "metrics" ? (
            <Stats />
          ) : active[0] === "history" ? (
            <Audit />
          ) : (
            <Cases key={active[0]} section={active[0]} />
          )}
        </>
      )}
    </section>
  );
}
