import { createHash } from "crypto";
import type { NextFunction, Request, Response } from "express";
import {
  IDEMPOTENCY_HEADER,
  IdempotencyKeySchema,
  PortalError,
  scopeIdempotencyKey,
  type AuditResource,
} from "@amicure/shared";
import { IdempotencyRecord, IDEMPOTENCY_TTL_SECONDS } from "./model";
import { logger } from "../../utils/logger";

/**
 * Idempotency for retried mutations.
 *
 * `withIdempotency` claims the key before running the handler, so a concurrent retry is rejected
 * as IN_PROGRESS rather than executing twice. A key reused with a different body is a conflict,
 * not a replay, because the request hash is compared.
 */

export interface IdempotencyContext {
  actorId: string;
  resource: AuditResource;
  key: string;
  requestHash: string;
}

export interface HandlerResult<T> {
  statusCode: number;
  body: T;
}

export type IdempotentOutcome<T> = {
  replayed: boolean;
  statusCode: number;
  body: T;
};

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

export function hashRequest(body: unknown): string {
  return createHash("sha256").update(stableStringify(body)).digest("hex");
}

export async function withIdempotency<T>(
  context: IdempotencyContext,
  handler: () => Promise<HandlerResult<T>>,
): Promise<IdempotentOutcome<T>> {
  const scopedKey = scopeIdempotencyKey(context.actorId, context.resource, context.key);
  const expiresAt = new Date(Date.now() + IDEMPOTENCY_TTL_SECONDS * 1000);

  // Atomic claim. `new: false` returns the *pre-existing* document, or null when this call
  // created the claim — so a null result means "we own the execution".
  const existing = await IdempotencyRecord.findOneAndUpdate(
    { key: scopedKey },
    {
      $setOnInsert: {
        key: scopedKey,
        actorId: context.actorId,
        resource: context.resource,
        requestHash: context.requestHash,
        state: "IN_PROGRESS",
        statusCode: null,
        responseBody: null,
        expiresAt,
      },
    },
    { upsert: true, new: false },
  );

  if (existing) {
    if (existing.requestHash !== context.requestHash) {
      throw new PortalError(
        "IDEMPOTENCY_CONFLICT",
        "This idempotency key was already used with a different request body.",
      );
    }
    if (existing.state === "IN_PROGRESS") {
      throw new PortalError(
        "IDEMPOTENCY_IN_PROGRESS",
        "An identical request is still being processed. Retry shortly.",
      );
    }
    return {
      replayed: true,
      statusCode: existing.statusCode ?? 200,
      body: existing.responseBody as T,
    };
  }

  try {
    const result = await handler();
    await IdempotencyRecord.updateOne(
      { key: scopedKey },
      { $set: { state: "COMPLETED", statusCode: result.statusCode, responseBody: result.body } },
    );
    return { replayed: false, statusCode: result.statusCode, body: result.body };
  } catch (error) {
    // The attempt left no committed effect, so release the key and let the caller retry.
    try {
      await IdempotencyRecord.deleteOne({ key: scopedKey });
    } catch (cleanupError) {
      logger.error({ err: cleanupError, key: scopedKey }, "Failed to release idempotency claim");
    }
    throw error;
  }
}

/** Reads and validates the `Idempotency-Key` header. Throws VALIDATION_ERROR when absent. */
export function readIdempotencyKey(req: Request): string {
  const raw = req.header(IDEMPOTENCY_HEADER);
  const parsed = IdempotencyKeySchema.safeParse(raw);
  if (!parsed.success) {
    throw new PortalError(
      "VALIDATION_ERROR",
      `A valid ${IDEMPOTENCY_HEADER} header is required for this request.`,
      [{ path: IDEMPOTENCY_HEADER, message: "Must be between 8 and 200 characters." }],
    );
  }
  return parsed.data;
}

/**
 * Express guard for idempotent mutations. Attaches the parsed key to `res.locals` so the
 * handler can consume it without re-reading the header.
 */
export function requireIdempotencyKey(req: Request, res: Response, next: NextFunction): void {
  try {
    res.locals.idempotencyKey = readIdempotencyKey(req);
    next();
  } catch (error) {
    next(error);
  }
}
