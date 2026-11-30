import { z } from "zod";
import { MongoIdSchema } from "./base";

/**
 * Payment contract.
 *
 * Truth rule: Razorpay raw-body signature verification plus deduplicated webhook
 * processing determines online payment state. The browser callback only ever shows
 * "Confirming payment".
 *
 * Contract owner: Consumer (V2-C-02). Frozen after Phase 2.
 */

export const PaymentMethodSchema = z.enum(["cod", "razorpay"]);
export type PaymentMethod = z.infer<typeof PaymentMethodSchema>;

export const PaymentIntentRequestSchema = z.object({
  orderId: MongoIdSchema,
  /** Optimistic version of the order the customer is paying for. */
  orderVersion: z.number().int().positive(),
});
export type PaymentIntentRequest = z.infer<typeof PaymentIntentRequestSchema>;

export const PaymentIntentResponseDtoSchema = z.object({
  orderId: MongoIdSchema,
  provider: z.literal("razorpay"),
  providerOrderId: z.string(),
  /** Public key id is safe to expose; the secret never leaves the server. */
  publicKeyId: z.string(),
  amountPaise: z.number().int().positive(),
  currency: z.literal("INR"),
  expiresAt: z.string(),
});
export type PaymentIntentResponseDto = z.infer<typeof PaymentIntentResponseDtoSchema>;

export const PaymentStatusDtoSchema = z.object({
  orderId: MongoIdSchema,
  method: PaymentMethodSchema,
  state: z.enum([
    "NOT_REQUIRED",
    "PENDING",
    "AUTHORIZED",
    "CAPTURED",
    "FAILED",
    "REFUNDED",
    "PARTIALLY_REFUNDED",
  ]),
  capturedPaise: z.number().int().nonnegative(),
  refundedPaise: z.number().int().nonnegative(),
  /** True while the customer should see "Confirming payment". */
  confirming: z.boolean(),
});
export type PaymentStatusDto = z.infer<typeof PaymentStatusDtoSchema>;

// ─── Razorpay webhook contract ───────────────────────────────────────────────

/** Events we act on. Anything else is acknowledged and ignored. */
export const RAZORPAY_HANDLED_EVENTS = [
  "payment.captured",
  "payment.failed",
  "payment.authorized",
  "refund.processed",
  "refund.failed",
] as const;
export type RazorpayHandledEvent = (typeof RAZORPAY_HANDLED_EVENTS)[number];

export const RazorpayWebhookSchema = z.object({
  event: z.string(),
  /** Razorpay event id — the deduplication key. */
  id: z.string().optional(),
  payload: z.object({
    payment: z
      .object({
        entity: z.object({
          id: z.string(),
          order_id: z.string().optional(),
          amount: z.number().int().nonnegative(),
          status: z.string(),
        }),
      })
      .optional(),
    refund: z
      .object({
        entity: z.object({
          id: z.string(),
          payment_id: z.string(),
          amount: z.number().int().nonnegative(),
          status: z.string(),
        }),
      })
      .optional(),
  }),
});
export type RazorpayWebhook = z.infer<typeof RazorpayWebhookSchema>;

/**
 * Deduplication identity for a webhook delivery.
 * Prefers the provider event id; falls back to a deterministic composition so a retried
 * delivery without an id is still deduplicated.
 */
export function webhookDedupeKey(webhook: RazorpayWebhook): string {
  if (webhook.id && webhook.id.trim().length > 0) return `event:${webhook.id}`;

  const payment = webhook.payload.payment?.entity;
  const refund = webhook.payload.refund?.entity;
  if (refund) return `refund:${refund.id}:${webhook.event}`;
  if (payment) return `payment:${payment.id}:${webhook.event}`;
  return `unknown:${webhook.event}`;
}

/** Total refunds may never exceed the captured amount. */
export function assertRefundWithinCapture(capturedPaise: number, refundedPaise: number, requestedPaise: number): void {
  if (!Number.isSafeInteger(requestedPaise) || requestedPaise <= 0) {
    throw new TypeError("Refund amount must be a positive integer number of paise");
  }
  if (refundedPaise + requestedPaise > capturedPaise) {
    throw new TypeError(
      `Refund of ${requestedPaise} paise would exceed capture: captured ${capturedPaise}, already refunded ${refundedPaise}`,
    );
  }
}
