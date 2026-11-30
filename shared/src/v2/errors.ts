import { z } from "zod";

/**
 * V2 error contract.
 *
 * Every V2 response that fails returns:
 *   { error: { code, message, details, requestId? } }
 *
 * `code` is a stable machine-readable token; `message` is human-readable and safe to
 * surface; `details` carries field-level validation paths only (never secrets, personal
 * data, prescription content or location trails).
 *
 * Contract owner: Consumer (V2-C-02). Frozen after Phase 2.
 */

export const ApiErrorCodeSchema = z.enum([
  "VALIDATION_ERROR",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "PORTAL_MISMATCH",
  "NOT_FOUND",
  "CONFLICT",
  "IDEMPOTENCY_CONFLICT",
  "IDEMPOTENCY_IN_PROGRESS",
  "VERSION_CONFLICT",
  "STOCK_INSUFFICIENT",
  "STOCK_BELOW_RESERVED",
  "SLOT_UNAVAILABLE",
  "RX_REVIEW_REQUIRED",
  "RX_NOT_APPROVED",
  "PAYMENT_NOT_CAPTURED",
  "PAYMENT_HOLD_EXPIRED",
  "REFUND_EXCEEDS_CAPTURE",
  "STATE_TRANSITION_INVALID",
  "FLAG_DISABLED",
  "PROVIDER_NOT_CONFIGURED",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
]);
export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

export const ApiErrorDetailSchema = z.object({
  path: z.string(),
  message: z.string(),
});
export type ApiErrorDetail = z.infer<typeof ApiErrorDetailSchema>;

export const ApiErrorSchema = z.object({
  error: z.object({
    code: ApiErrorCodeSchema,
    message: z.string(),
    details: z.array(ApiErrorDetailSchema),
    requestId: z.string().optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorSchema>;

const HTTP_STATUS_BY_CODE: Record<ApiErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  PORTAL_MISMATCH: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  IDEMPOTENCY_CONFLICT: 409,
  IDEMPOTENCY_IN_PROGRESS: 409,
  VERSION_CONFLICT: 409,
  STOCK_INSUFFICIENT: 409,
  STOCK_BELOW_RESERVED: 409,
  SLOT_UNAVAILABLE: 409,
  RX_REVIEW_REQUIRED: 409,
  RX_NOT_APPROVED: 409,
  PAYMENT_NOT_CAPTURED: 409,
  PAYMENT_HOLD_EXPIRED: 410,
  REFUND_EXCEEDS_CAPTURE: 409,
  STATE_TRANSITION_INVALID: 409,
  FLAG_DISABLED: 403,
  PROVIDER_NOT_CONFIGURED: 503,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
};

export function httpStatusForCode(code: ApiErrorCode): number {
  return HTTP_STATUS_BY_CODE[code];
}

/**
 * The only error type domain code should throw for expected failures. Anything else
 * reaching the error middleware is treated as INTERNAL_ERROR and logged with correlation.
 */
export class PortalError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly details: ApiErrorDetail[];

  constructor(code: ApiErrorCode, message: string, details: ApiErrorDetail[] = []) {
    super(message);
    this.name = "PortalError";
    this.code = code;
    this.status = httpStatusForCode(code);
    this.details = details;
  }
}

export function isPortalError(error: unknown): error is PortalError {
  return error instanceof PortalError;
}

export function toErrorBody(error: unknown, requestId?: string): ApiErrorBody {
  if (isPortalError(error)) {
    return {
      error: {
        code: error.code,
        message: error.message,
        details: error.details,
        ...(requestId ? { requestId } : {}),
      },
    };
  }

  return {
    error: {
      code: "INTERNAL_ERROR",
      message: "Something went wrong. Please try again.",
      details: [],
      ...(requestId ? { requestId } : {}),
    },
  };
}
