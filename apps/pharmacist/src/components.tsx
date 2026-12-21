import {
  useEffect,
  useRef,
  useId,
  type ReactNode,
  type FormEvent,
} from "react";
import { AlertCircle, ArrowRight, Inbox, Loader2, X } from "lucide-react";

export const money = (value = 0) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(value / 100);
export const date = (value?: string) =>
  value
    ? new Intl.DateTimeFormat("en-IN", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Kolkata",
      }).format(new Date(value))
    : "—";
export const label = (value = "") => value.toLowerCase().replaceAll("_", " ");
export function Badge({ value }: { value: string }) {
  const tone = /active|delivered|captured|approved|enabled|verified/.test(
    value.toLowerCase(),
  )
    ? "green"
    : /suspended|failed|rejected|expired|blocked/.test(value.toLowerCase())
      ? "red"
      : /pending|review|invited|partial/.test(value.toLowerCase())
        ? "amber"
        : "neutral";
  return (
    <span className={`badge ${tone}`}>
      <span className="status-dot" />
      {label(value)}
    </span>
  );
}
export function ErrorNotice({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  if (!error) return null;
  return (
    <div className="error-notice" role="alert">
      <AlertCircle size={18} />
      <span>{error instanceof Error ? error.message : String(error)}</span>
      {retry && (
        <button className="text-button" onClick={retry}>
          Retry
        </button>
      )}
    </div>
  );
}
export function Loading() {
  return (
    <div className="empty" role="status">
      <Loader2 className="spin" size={22} />
      <p>Loading current records…</p>
    </div>
  );
}
export function Empty({
  title = "No records yet",
  detail = "New records will appear here when they are available.",
}: {
  title?: string;
  detail?: string;
}) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Inbox size={25} />
      </span>
      <h3>{title}</h3>
      <p>{detail}</p>
    </div>
  );
}
export function PageHeading({
  eyebrow = "WORKSPACE",
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      <div className="actions">{actions}</div>
    </div>
  );
}
export function Field({
  label: title,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span>{title}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function Dialog({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onCancel={close} aria-labelledby={titleId}>
      <div className="dialog-head">
        <h2 id={titleId}>{title}</h2>
        <button
          className="icon-button"
          aria-label="Close dialog"
          onClick={close}
        >
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function ActionForm({
  onSubmit,
  busy,
  disabled = false,
  children,
  submit = "Save changes",
  error,
}: {
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  busy: boolean;
  disabled?: boolean;
  children: ReactNode;
  submit?: string;
  error?: unknown;
}) {
  return (
    <form onSubmit={onSubmit}>
      <div className="form-fields">{children}</div>
      <ErrorNotice error={error} />
      <div className="dialog-footer">
        <button className="button primary" disabled={busy || disabled}>
          {busy ? (
            <Loader2 size={16} className="spin" />
          ) : (
            <ArrowRight size={16} />
          )}{" "}
          {busy ? "Saving…" : submit}
        </button>
      </div>
    </form>
  );
}
export function Pager({
  cursor,
  nextCursor,
  more,
  setCursor,
}: {
  cursor: string;
  nextCursor?: string | null;
  more?: boolean;
  setCursor: (value: string) => void;
}) {
  return (
    <div className="pager">
      <button
        className="button"
        disabled={!cursor}
        onClick={() => setCursor("")}
      >
        First page
      </button>
      <button
        className="button"
        disabled={!more || !nextCursor}
        onClick={() => setCursor(nextCursor!)}
      >
        Next page <ArrowRight size={14} />
      </button>
    </div>
  );
}
