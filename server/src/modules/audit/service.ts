import {
  redact,
  type Portal,
} from "@amicure/shared";
import { AuditRecord } from "./model";
import { logger } from "../../utils/logger";

/**
 * Audit writer.
 *
 * Two rules make this safe to call from anywhere:
 *  1. `meta` and `reason` are passed through the shared redactor, so an accidental secret in a
 *     call site cannot reach the collection.
 *  2. A failed audit write is logged but never fails the request. Losing the audit line is a
 *     monitoring problem; rolling back a committed order is worse.
 *
 * `action` / `resource` are plain strings here: the V2 surface uses the frozen
 * `AuditAction` / `AuditResource` enums, while the V1 admin surface uses its own vocabulary
 * (`order.update`, `admin.action`, `entityType: pharmacy`). The append-only store has never
 * constrained them, so the writer accepts either.
 */

export interface AuditInput {
  portal: Portal;
  actorId: string | null;
  actorRole: string;
  action: string;
  resource: string;
  resourceId?: string | null;
  reason?: string | null;
  /** Same value as the request id, so an audit line joins to the request log. */
  correlationId: string;
  meta?: Record<string, unknown>;
}

const MAX_REASON_LENGTH = 500;

function safeReason(reason: string | null | undefined): string | null {
  if (!reason) return null;
  const redacted = redact(reason);
  const text = typeof redacted === "string" ? redacted : String(redacted);
  return text.slice(0, MAX_REASON_LENGTH);
}

export async function recordAudit(input: AuditInput): Promise<void> {
  try {
    await AuditRecord.create({
      portal: input.portal,
      actorId: input.actorId,
      actorRole: input.actorRole,
      action: input.action,
      resource: input.resource,
      resourceId: input.resourceId ?? null,
      reason: safeReason(input.reason),
      correlationId: input.correlationId,
      at: new Date(),
      ...(input.meta ? { meta: redact(input.meta) as Record<string, unknown> } : {}),
    });
  } catch (error) {
    logger.error(
      { err: error, action: input.action, resource: input.resource, correlationId: input.correlationId },
      "Audit write failed",
    );
  }
}

// ─── Query (admin console / statutory export) ────────────────────────────────

/** Maximum rows a single CSV export may contain, so an export cannot exhaust memory. */
export const AUDIT_EXPORT_MAX_ROWS = 50_000;

export interface AuditQuery {
  actorId?: string;
  actorRole?: string;
  action?: string;
  /** The admin console calls this `entityType`; the store calls it `resource`. */
  entityType?: string;
  entityId?: string;
  fromDate?: string;
  toDate?: string;
  page?: number;
  limit?: number;
}

/** The admin console's view of an audit record, with the console's field names. */
export interface AuditLogDto {
  _id: string;
  actorId: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  details?: Record<string, unknown>;
  reason: string | null;
  correlationId: string;
  createdAt: string;
}

export interface AuditLogPage {
  data: AuditLogDto[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

function buildAuditFilter(query: AuditQuery): Record<string, unknown> {
  const filter: Record<string, unknown> = {};
  if (query.actorId) filter.actorId = query.actorId;
  if (query.actorRole) filter.actorRole = query.actorRole;
  if (query.action) filter.action = query.action;
  if (query.entityType) filter.resource = query.entityType;
  if (query.entityId) filter.resourceId = query.entityId;

  const at: Record<string, Date> = {};
  if (query.fromDate) {
    const from = new Date(query.fromDate);
    if (!Number.isNaN(from.getTime())) at.$gte = from;
  }
  if (query.toDate) {
    const to = new Date(query.toDate);
    if (!Number.isNaN(to.getTime())) at.$lte = to;
  }
  if (Object.keys(at).length > 0) filter.at = at;

  return filter;
}

function toAuditLogDto(row: {
  _id: unknown;
  actorId: string | null;
  actorRole: string;
  action: string;
  resource: string;
  resourceId: string | null;
  reason: string | null;
  correlationId: string;
  at: Date;
  meta?: Record<string, unknown>;
}): AuditLogDto {
  return {
    _id: String(row._id),
    actorId: row.actorId ?? "system",
    actorRole: row.actorRole,
    action: row.action,
    entityType: row.resource,
    entityId: row.resourceId ?? "",
    ...(row.meta ? { details: row.meta } : {}),
    reason: row.reason ?? null,
    correlationId: row.correlationId,
    createdAt: new Date(row.at).toISOString(),
  };
}

/** Read-only query used by the audit viewer. Ordered newest first. */
export async function queryAuditRecords(query: AuditQuery): Promise<AuditLogPage> {
  const page = Math.max(1, Math.floor(query.page ?? 1));
  const limit = Math.min(200, Math.max(1, Math.floor(query.limit ?? 50)));
  const filter = buildAuditFilter(query);

  const [total, rows] = await Promise.all([
    AuditRecord.countDocuments(filter),
    AuditRecord.find(filter)
      .sort({ at: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
  ]);

  return {
    data: rows.map((row) => toAuditLogDto(row as never)),
    meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
  };
}

/** Every matching row for the CSV export, capped so an export stays bounded. */
export async function fetchAuditRecordsForExport(query: AuditQuery): Promise<AuditLogDto[]> {
  const rows = await AuditRecord.find(buildAuditFilter(query))
    .sort({ at: -1 })
    .limit(AUDIT_EXPORT_MAX_ROWS);
  return rows.map((row) => toAuditLogDto(row as never));
}

/** RFC-4180 field escaping: quote when the value contains a quote, comma or newline. */
export function csvField(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** Serialise audit rows as an RFC-4180 CSV document with a header row. */
export function auditRecordsToCsv(rows: AuditLogDto[]): string {
  const header = [
    "timestamp",
    "actorId",
    "actorRole",
    "action",
    "entityType",
    "entityId",
    "reason",
    "correlationId",
    "details",
  ];
  const lines = [header.join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.createdAt,
        row.actorId,
        row.actorRole,
        row.action,
        row.entityType,
        row.entityId,
        row.reason ?? "",
        row.correlationId,
        row.details ? JSON.stringify(row.details) : "",
      ]
        .map(csvField)
        .join(","),
    );
  }
  // Trailing CRLF keeps the document RFC-4180 conformant.
  return `${lines.join("\r\n")}\r\n`;
}
