import { useState } from "react";
import type { TicketRow, ThreadDetail } from "@amicure/shared";
import { Badge, Empty, Field, Loading, ErrorNotice } from "../components";
import { command } from "../api";
import { base, useClinicalQuery, queueAge, clinicalDate } from "./api";
export function Handoffs({ chats }: { chats: boolean }) {
  const q = useClinicalQuery<TicketRow[]>("/handoffs");
  const [active, setActive] = useState(""),
    [reason, setReason] = useState(""),
    [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false);
  const selected = q.data?.find(
    (t) => t.id === active && t.mine && t.state === "ASSIGNED",
  );
  async function act(t: TicketRow, action: "accept" | "requeue" | "resolve") {
    setBusy(true);
    setError(null);
    try {
      await command(base + "/handoffs/" + t.id, {
        version: t.version,
        action,
        reason: action === "accept" ? "" : reason,
      });
      setReason("");
      setActive(action === "accept" ? t.id : "");
    } catch (e) {
      setError(e);
    } finally {
      await q.refetch();
      setBusy(false);
    }
  }
  if (q.error)
    return <ErrorNotice error={q.error} retry={() => void q.refetch()} />;
  if (!q.data) return <Loading />;
  const list = q.data.filter(
    (t) => !chats || (t.mine && t.state === "ASSIGNED"),
  );
  return (
    <>
      <ErrorNotice error={error} />
      {selected ? (
        <>
          <button
            className="text-button"
            onClick={() => {
              setActive("");
              setReason("");
            }}
          >
            ← Back to inbox
          </button>
          <Thread key={selected.id} ticket={selected} />
          <section className="panel">
            <h2>Handoff outcome</h2>
            <Field label="Requeue reason or resolution category">
              <input
                value={reason}
                maxLength={200}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Document clarification requested"
              />
            </Field>
            <div className="clinical-actions">
              <button
                className="button"
                disabled={busy || reason.trim().length < 8}
                onClick={() => void act(selected, "requeue")}
              >
                Return to queue
              </button>
              <button
                className="button primary"
                disabled={busy || reason.trim().length < 8}
                onClick={() => void act(selected, "resolve")}
              >
                Resolve handoff
              </button>
            </div>
            <p>
              Doctor escalation requires a configured consultation provider.
            </p>
          </section>
        </>
      ) : (
        <section className="panel">
          <h2>
            {chats ? "Assigned conversations" : "Handoff inbox"}{" "}
            <small>{list.length}</small>
          </h2>
          {!list.length ? (
            <Empty
              title="No assigned conversations"
              detail="Accept a request in Handoffs to open its conversation."
            />
          ) : (
            list.map((t) => (
              <article className="clinical-row" key={t.id}>
                <div>
                  <strong>
                    {t.id} · {t.language}
                  </strong>
                  <p>
                    {t.priority} · Queued {queueAge(t.queued)} ago
                  </p>
                </div>
                <div>
                  <Badge value={t.state} />
                  {t.mine && <p>{t.unread} unread</p>}
                </div>
                {t.state === "QUEUED" ? (
                  <button
                    className="button"
                    disabled={
                      busy ||
                      q.data.some((x) => x.mine && x.state === "ASSIGNED")
                    }
                    onClick={() => void act(t, "accept")}
                  >
                    Accept handoff
                  </button>
                ) : t.state === "ASSIGNED" ? (
                  <button className="button" onClick={() => setActive(t.id)}>
                    Open conversation
                  </button>
                ) : null}
              </article>
            ))
          )}
        </section>
      )}
    </>
  );
}
function Thread({ ticket: t }: { ticket: TicketRow }) {
  const [before, page] = useState<number>(),
    [draft, setDraft] = useState(""),
    [requestKey, setKey] = useState(crypto.randomUUID()),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(),
    [view, setView] = useState(false);
  const root = "/threads/" + t.id;
  const q = useClinicalQuery<ThreadDetail>(
    root + (before ? "?before=" + before : ""),
  );
  const attachment = useClinicalQuery<{ text: string }>(
    root + "/attachment",
    view,
  );
  async function send() {
    setBusy(true);
    setError(null);
    try {
      await command(
        base + root + "/messages",
        { text: draft },
        "POST",
        requestKey,
      );
      setDraft("");
      setKey(crypto.randomUUID());
      page(undefined);
      await q.refetch();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  if (q.error)
    return <ErrorNotice error={q.error} retry={() => void q.refetch()} />;
  if (!q.data) return <Loading />;
  return (
    <section className="panel">
      <h2>Conversation {t.id}</h2>
      <p>{t.language} · Original messages</p>
      {q.data.summary && (
        <div className="clinical-banner">
          <strong>Unverified assistant summary</strong> {q.data.summary}
        </div>
      )}
      <div className="clinical-actions">
        {q.data.earlier !== null && (
          <button className="button" onClick={() => page(q.data!.earlier!)}>
            Earlier messages
          </button>
        )}
        {before && (
          <button className="button" onClick={() => page(undefined)}>
            Latest messages
          </button>
        )}
      </div>
      <ol className="clinical-messages">
        {q.data.messages.map((m) => (
          <li key={m.id}>
            <strong>{m.author}</strong> <small>{clinicalDate(m.at)}</small>
            <p>{m.text}</p>
          </li>
        ))}
      </ol>
      {q.data.attachment && (
        <button className="text-button" onClick={() => setView(!view)}>
          {view ? "Close attachment" : "View training attachment"}
        </button>
      )}
      {view &&
        (attachment.error ? (
          <ErrorNotice error={attachment.error} />
        ) : (
          attachment.data && <p>{attachment.data.text}</p>
        ))}
      <Field label="Message">
        <textarea
          value={draft}
          maxLength={1000}
          disabled={busy}
          onChange={(e) => {
            setDraft(e.target.value);
            setKey(crypto.randomUUID());
          }}
        />
      </Field>
      <ErrorNotice error={error} />
      <button
        className="button primary"
        disabled={!draft.trim() || busy}
        onClick={() => void send()}
      >
        Send message
      </button>
    </section>
  );
}
