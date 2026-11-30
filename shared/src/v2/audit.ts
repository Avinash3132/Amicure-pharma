import { z } from "zod";
import { MongoIdSchema } from "./base";
import { PortalSchema } from "./portal";

/**
 * Audit and idempotency contracts.
 *
 * Contract owner: Consumer (V2-C-02). Frozen after Phase 2.
 */

// ─── Audit ───────────────────────────────────────────────────────────────────

export const AuditActionSchema = z.enum([
  "order.created",
  "order.state_changed",
  "order.cancelled",
  "order.reroute_confirmed",
  "order.partial_consent",
  "order.expired",
  "payment.intent_created",
  "payment.webhook_processed",
  "payment.webhook_duplicate",
  "payment.captured_after_expiry",
  "refund.issued",
  "prescription.uploaded",
  "prescription.signed_url_issued",
  "prescription.reviewed",
  "inventory.reserved",
  "inventory.committed",
  "inventory.released",
  "auth.login",
  "auth.logout",
  "auth.refresh_reuse_detected",
  "admin.access_denied",
  "flag.read",
]);
export type AuditAction = z.infer<typeof AuditActionSchema>;

export const AuditResourceSchema = z.enum([
  "order",
  "payment",
  "refund",
  "prescription",
  "inventory",
  "session",
  "zone",
  "user",
]);
export type AuditResource = z.infer<typeof AuditResourceSchema>;

/**
 * Append-only audit record. Fields are the minimum needed to answer "who did what to
 * what, why, when" without storing secrets, codes, personal data, prescription content,
 * health templates or location trails.
 */
export const AuditRecordSchema = z.object({
  portal: PortalSchema,
  actorId: MongoIdSchema.nullable(),
  actorRole: z.string(),
  action: AuditActionSchema,
  resource: AuditResourceSchema,
  resourceId: MongoIdSchema.nullable(),
  /** Free-text reason, already redacted by the writer. */
  reason: z.string().nullable(),
  /** Correlation id — the same value as the request id. */
  correlationId: z.string(),
  at: z.string(),
  /** Non-identifying extras only. */
  meta: z.object({}).passthrough().optional(),
});
export type AuditRecord = z.infer<typeof AuditRecordSchema>;

/** Keys that must be stripped before anything reaches an audit record or a log line. */
export const REDACTED_FIELD_NAMES = [
  "otp",
  "otpHash",
  "code",
  "password",
  "secret",
  "token",
  "refreshToken",
  "accessToken",
  "authorization",
  "cookie",
  "phone",
  "cardNumber",
  "upiId",
  "prescriptionContent",
  "signedUrl",
  "templateItems",
  "locationTrail",
  "lat",
  "lng",
] as const;

export const REDACTION_PLACEHOLDER = "[redacted]";

/**
 * Recursively replaces sensitive fields with a placeholder. Used by the logger and by
 * the audit writer so redaction cannot be forgotten at a call site.
 */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((entry) => redact(entry, depth + 1));

  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    result[key] = (REDACTED_FIELD_NAMES as readonly string[]).includes(key)
      ? REDACTION_PLACEHOLDER
      : redact(entry, depth + 1);
  }
  return result;
}

// ─── Idempotency ─────────────────────────────────────────────────────────────

/**
 * Retried mutations must carry an idempotency key bound to the actor and the resource,
 * so a key cannot be replayed by a different actor or against a different resource.
 */
export const IdempotencyKeySchema = z.string().min(8).max(200);

export const IDEMPOTENCY_HEADER = "idempotency-key";

export const IdempotencyRecordSchema = z.object({
  key: IdempotencyKeySchema,
  actorId: MongoIdSchema,
  resource: AuditResourceSchema,
  /** Hash of the request body, so a reused key with a different body is a conflict. */
  requestHash: z.string(),
  state: z.enum(["IN_PROGRESS", "COMPLETED"]),
  statusCode: z.number().int().min(100).max(599).nullable(),
  responseBody: z.unknown().nullable(),
  expiresAt: z.string(),
});
export type IdempotencyRecord = z.infer<typeof IdempotencyRecordSchema>;

/** Idempotency records are retained long enough to cover realistic retry windows. */
export const IDEMPOTENCY_TTL_HOURS = 24;

export function scopeIdempotencyKey(actorId: string, resource: string, key: string): string {
  return `${resource}:${actorId}:${key}`;
}
