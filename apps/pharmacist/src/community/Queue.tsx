import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { type QueueKind, type CommunityRow } from "@amicure/shared";
import { useCommunity, useCommunityCommand, useCommunityStatus } from "./api";
import "./queue.css";
const sections: [QueueKind, string][] = [
  ["work-items", "Incoming prescriptions"],
  ["donation-reviews", "Donation screening"],
  ["ayush", "AYUSH review"],
  ["evidence-requests", "Evidence requests"],
];
export function CommunityQueue() {
  const status = useCommunityStatus(),
    [tab, set] = useState<QueueKind>("work-items"),
    [filter, search] = useState(""),
    [selected, select] = useState(""),
    ref = useRef<HTMLInputElement>(null);
  const allowed =
    status.data?.permissions.includes("community.review") &&
    status.data.mode === "local_simulation";
  const q = useCommunity<CommunityRow[]>(tab, Boolean(allowed)),
    a = useCommunityCommand();
  const rows = (q.data ?? []).filter((r) =>
      (r.title + " " + r.id + " " + r.state)
        .toLowerCase()
        .includes(filter.toLowerCase()),
    ),
    row = rows.find((r) => r.id === selected);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        /INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement)?.tagName)
      )
        return;
      if (e.key === "/") {
        e.preventDefault();
        ref.current?.focus();
      }
      if (e.key === "Escape") select("");
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  async function decide(e: FormEvent<HTMLFormElement>, r: CommunityRow) {
    e.preventDefault();
    const f = e.currentTarget,
      x = Object.fromEntries(new FormData(f)) as Record<string, string>,
      claim = x.action === "claim";
    let body: Record<string, unknown> = {
      reason: x.reason,
      expectedRevision: r.revision,
    };
    if (!claim && tab === "donation-reviews")
      body = {
        ...body,
        decision: x.action.toUpperCase(),
        policy: "donation-pack/1",
        provenanceChecked: x.provenance === "on",
        recallChecked: x.recall === "on",
        storageChecked: x.storage === "on",
        permittedPack: x.permitted === "on",
      };
    else if (!claim) body.decision = x.action;
    if (
      await a.run(tab + "/" + r.id + "/" + (claim ? "claim" : "decision"), body)
    )
      f.reset();
  }
  async function propose(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = e.currentTarget,
      x = Object.fromEntries(new FormData(f)) as Record<string, string>;
    if (
      await a.run("ayush", {
        ...x,
        pricePaise: Number(x.pricePaise),
        expiry: new Date(x.expiry).toISOString(),
      })
    )
      f.reset();
  }
  return (
    <section className="pilot-queue">
      <h1>Community work queue</h1>
      {status.error ? (
        <p role="alert">{status.error.message}</p>
      ) : !status.data ? (
        <p>Checking credentials…</p>
      ) : !allowed ? (
        <p>
          A current governed pharmacist credential and an enabled pilot
          environment are required.
        </p>
      ) : (
        <>
          <p className="pilot-mode">Local simulation · Synthetic cases</p>
          <nav aria-label="Community queues">
            {sections.map(([key, label]) => (
              <button
                aria-pressed={tab === key}
                key={key}
                onClick={() => {
                  set(key);
                  select("");
                  search("");
                  a.setMessage("");
                }}
              >
                {label}
              </button>
            ))}
          </nav>
          {tab === "ayush" && (
            <details>
              <summary>Propose a listing</summary>
              <form onSubmit={propose}>
                {[
                  ["zone", "Zone PIN"],
                  ["code", "Listing code"],
                  ["name", "Listing name"],
                  ["manufacturer", "Manufacturer"],
                  ["pack", "Pack size"],
                  ["batch", "Batch"],
                  ["expiry", "Expiry"],
                  ["pricePaise", "Price in paise"],
                  ["evidence", "Evidence reference"],
                  ["reason", "Review reason"],
                ].map(([key, label]) => (
                  <label key={key}>
                    {label}
                    <input
                      name={key}
                      required
                      type={
                        key === "expiry"
                          ? "date"
                          : key === "pricePaise"
                            ? "number"
                            : "text"
                      }
                    />
                  </label>
                ))}
                <button disabled={a.busy}>Submit for review</button>
              </form>
            </details>
          )}
          <label>
            Filter queue
            <input
              ref={ref}
              type="search"
              value={filter}
              onChange={(e) => search(e.target.value)}
              placeholder="Name, reference or status"
            />
          </label>
          <small>/ to search · Esc to close details</small>
          <div role="status">{a.message}</div>
          {q.error && (
            <p role="alert">
              {q.error.message}{" "}
              <button onClick={() => q.refetch()}>Retry</button>
            </p>
          )}
          {!q.data && q.isFetching && <p>Loading work queue…</p>}
          <div className="pilot-columns">
            <div>
              {q.data && !rows.length && (
                <p>No matching work items for this store.</p>
              )}
              {rows.map((r) => (
                <button
                  className="pilot-card"
                  aria-pressed={r.id === selected}
                  key={r.id}
                  onClick={() => select(r.id)}
                >
                  <strong>{r.title}</strong>
                  <span>
                    {r.state.replaceAll("_", " ")} · {r.owner ?? r.origin}
                  </span>
                </button>
              ))}
            </div>
            {row && (
              <article key={row.id + ":" + row.revision}>
                <h2>{row.title}</h2>
                <p>{row.detail}</p>
                <dl>
                  {Object.entries({
                    Reference: row.id,
                    Store: row.store,
                    Source:
                      row.origin ?? sections.find((s) => s[0] === tab)?.[1],
                    Reviewer: row.owner ?? "Claim in prescription review",
                    Revision: row.revision,
                    Received: row.createdAt
                      ? new Date(row.createdAt).toLocaleString()
                      : "—",
                  }).map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
                {row.orderId ? (
                  <Link to={"/orders/" + row.orderId}>
                    Open governed order review
                  </Link>
                ) : (
                  !!row.actions?.length && (
                    <form onSubmit={(e) => void decide(e, row)}>
                      <label>
                        Next action
                        <select name="action">
                          {row.actions.map((action) => (
                            <option key={action}>{action}</option>
                          ))}
                        </select>
                      </label>
                      {tab === "donation-reviews" &&
                        row.actions.includes("approve") && (
                          <fieldset>
                            <legend>Collection policy · donation-pack/1</legend>
                            {[
                              ["provenance", "Provenance and batch verified"],
                              [
                                "recall",
                                "Checked recall and restriction status",
                              ],
                              ["storage", "Storage declaration reviewed"],
                              ["permitted", "Pack and seal meet NGO policy"],
                            ].map(([id, label]) => (
                              <label key={id}>
                                <input type="checkbox" name={id} />
                                {label}
                              </label>
                            ))}
                          </fieldset>
                        )}
                      <label>
                        Decision reason
                        <input
                          name="reason"
                          required
                          minLength={8}
                          maxLength={240}
                        />
                      </label>
                      <button disabled={a.busy}>Record action</button>
                    </form>
                  )
                )}
              </article>
            )}
          </div>
        </>
      )}
    </section>
  );
}
