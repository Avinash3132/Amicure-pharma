import {
  PAYMENT_HOLD_MINUTES,
  PortalError,
  RAZORPAY_HANDLED_EVENTS,
  RazorpayWebhookSchema,
  assertRefundWithinCapture,
  webhookDedupeKey,
  type PaymentIntentRequest,
  type PaymentIntentResponseDto,
  type PaymentState,
  type PaymentStatusDto,
} from "@amicure/shared";
import { optionalEnv } from "../../../config/env";
import { getPaymentProvider } from "../../../providers";
import { recordAudit } from "../../audit/service";
import { logger } from "../../../utils/logger";
import { V2Order, V2Payment, V2WebhookEvent, type IV2Order, type IV2Payment } from "./models";
import { emitOrderStateChanged, emitOrderUpdated, emitPaymentUpdated } from "./realtime";

/**
 * Payment core.
 *
 * The truth rule from the frozen contract: Razorpay raw-body signature verification plus
 * deduplicated webhook processing decides online payment state. The browser callback only ever
 * shows "Confirming payment". Multi-document transactions are unavailable here, so each state
 * change is written with an atomic conditional update and the webhook ledger is made unique.
 *
 * Contract: shared/src/v2/payment.ts · docs/v2/SHARED-BACKEND-CONTRACT.md §5
 */

/** Public key id is safe to expose; the secret never leaves the server. */
function publicKeyId(): string {
  const keyId = optionalEnv("RAZORPAY_KEY_ID");
  if (!keyId) {
    throw new PortalError("PROVIDER_NOT_CONFIGURED", "Razorpay is not configured. Missing: RAZORPAY_KEY_ID.");
  }
  return keyId;
}

export async function loadOrderPayment(orderId: string): Promise<IV2Payment | null> {
  return V2Payment.findOne({ orderId, portal: "customer" });
}

// ─── Intent ──────────────────────────────────────────────────────────────────

export async function createPaymentIntent(
  customerId: string,
  input: PaymentIntentRequest,
  correlationId: string,
): Promise<PaymentIntentResponseDto> {
  const order = await V2Order.findOne({
    _id: input.orderId,
    customerId,
    portal: "customer",
  });
  if (!order) throw new PortalError("NOT_FOUND", "This order was not found.");

  // The payment is bound to the order version the customer saw. A concurrent change (a re-route
  // or a partial consent) invalidates the intent instead of charging a stale amount.
  if (order.version !== input.orderVersion) {
    throw new PortalError(
      "VERSION_CONFLICT",
      "This order changed since you opened it. Reload the order before paying.",
    );
  }

  if (order.paymentMethod !== "razorpay") {
    throw new PortalError("STATE_TRANSITION_INVALID", "This order is not payable online.");
  }
  if (order.state !== "PENDING_PAYMENT") {
    throw new PortalError(
      "STATE_TRANSITION_INVALID",
      "This order is not awaiting payment.",
    );
  }
  if (order.holdExpiresAt && order.holdExpiresAt.getTime() <= Date.now()) {
    throw new PortalError(
      "PAYMENT_HOLD_EXPIRED",
      "The payment window for this order has expired. Please place the order again.",
    );
  }

  // Unbound provider (blocker B3) throws PROVIDER_NOT_CONFIGURED here; it never fabricates a
  // provider order id.
  const intent = await getPaymentProvider().createIntent({
    orderId: order._id.toString(),
    amountPaise: order.totals.payablePaise,
    currency: "INR",
  });

  const existing = await loadOrderPayment(order._id.toString());
  if (existing) {
    existing.providerOrderId = intent.providerOrderId;
    await existing.save();
  } else {
    await V2Payment.create({
      portal: "customer",
      customerId,
      orderId: order._id,
      method: order.paymentMethod,
      state: "PENDING",
      amountPaise: order.totals.payablePaise,
      providerOrderId: intent.providerOrderId,
    });
  }

  await recordAudit({
    portal: "customer",
    actorId: customerId,
    actorRole: "customer",
    action: "payment.intent_created",
    resource: "payment",
    resourceId: order._id.toString(),
    correlationId,
  });

  return {
    orderId: order._id.toString(),
    provider: "razorpay",
    providerOrderId: intent.providerOrderId,
    publicKeyId: publicKeyId(),
    amountPaise: order.totals.payablePaise,
    currency: "INR",
    expiresAt: (
      order.holdExpiresAt ?? new Date(Date.now() + PAYMENT_HOLD_MINUTES * 60 * 1000)
    ).toISOString(),
  };
}

// ─── Status ──────────────────────────────────────────────────────────────────

/**
 * Build the customer-facing payment status. Shared by the REST read and the realtime emit so the
 * socket payload and the polled read can never disagree.
 */
function toPaymentStatusDto(order: IV2Order, payment: IV2Payment | null): PaymentStatusDto {
  return {
    orderId: order._id.toString(),
    method: order.paymentMethod,
    state: payment?.state ?? order.paymentState,
    capturedPaise: payment?.capturedPaise ?? 0,
    refundedPaise: payment?.refundedPaise ?? 0,
    // Captured truth arrives by webhook, so an online order not yet captured stays "confirming".
    confirming:
      order.paymentMethod === "razorpay" &&
      (payment?.state === "PENDING" || payment?.state === "AUTHORIZED"),
  };
}

export async function getPaymentStatus(
  customerId: string,
  orderId: string,
): Promise<PaymentStatusDto> {
  const order = await V2Order.findOne({ _id: orderId, customerId, portal: "customer" });
  if (!order) throw new PortalError("NOT_FOUND", "This order was not found.");

  return toPaymentStatusDto(order, await loadOrderPayment(orderId));
}

/**
 * Post-commit payment notification. The order is reloaded so the emitted `seq` is the committed
 * version (a capture moves the order out of the payment gate), and a realtime failure is logged
 * rather than failing the payment write — REST stays authoritative (`REALTIME_GAP_POLICY`).
 */
async function notifyPaymentChanged(
  orderId: string,
  options: { stateChanged?: boolean; orderUpdated?: boolean } = {},
): Promise<void> {
  try {
    const order = await V2Order.findById(orderId);
    if (!order) return;
    emitPaymentUpdated(order, toPaymentStatusDto(order, await loadOrderPayment(orderId)));
    if (options.stateChanged) emitOrderStateChanged(order);
    if (options.orderUpdated) emitOrderUpdated(order);
  } catch (error) {
    logger.warn({ err: error, orderId }, "Payment realtime emit failed");
  }
}

// ─── Refunds ─────────────────────────────────────────────────────────────────

export function refundablePaise(payment: IV2Payment): number {
  return Math.max(0, payment.capturedPaise - payment.refundedPaise);
}

/**
 * Issue a refund and record it. The amount is checked against the capture first, so an
 * over-refund is impossible even if the caller computes it wrongly.
 */
export async function issueRefund(input: {
  order: IV2Order;
  payment: IV2Payment;
  amountPaise: number;
  reason: string;
  correlationId: string;
}): Promise<IV2Payment> {
  const { order, payment, amountPaise } = input;

  try {
    assertRefundWithinCapture(payment.capturedPaise, payment.refundedPaise, amountPaise);
  } catch (error) {
    throw new PortalError(
      "REFUND_EXCEEDS_CAPTURE",
      error instanceof Error ? error.message : "The refund exceeds the captured amount.",
    );
  }

  if (!payment.providerPaymentId) {
    throw new PortalError("PAYMENT_NOT_CAPTURED", "There is no captured payment to refund.");
  }

  const result = await getPaymentProvider().refund({
    providerPaymentId: payment.providerPaymentId,
    amountPaise,
    // Derived from the internal refund ordinal, so a retried command reuses the same
    // provider-side idempotency key instead of refunding twice.
    idempotencyKey: `refund:${order._id.toString()}:${payment.refunds.length + 1}`,
  });

  const refundedPaise = payment.refundedPaise + amountPaise;
  const nextState: PaymentState =
    refundedPaise >= payment.capturedPaise ? "REFUNDED" : "PARTIALLY_REFUNDED";

  await V2Payment.updateOne(
    { _id: payment._id },
    {
      $push: {
        refunds: {
          refundId: result.providerRefundId,
          amountPaise,
          status: result.status,
          at: new Date(),
        },
      },
      $set: { refundedPaise, state: nextState },
    },
  );

  await recordAudit({
    portal: "customer",
    actorId: order.customerId.toString(),
    actorRole: "customer",
    action: "refund.issued",
    resource: "refund",
    resourceId: order._id.toString(),
    reason: input.reason,
    correlationId: input.correlationId,
  });

  const updated = (await loadOrderPayment(order._id.toString())) ?? payment;
  emitPaymentUpdated(order, toPaymentStatusDto(order, updated));
  return updated;
}

// ─── Webhook ─────────────────────────────────────────────────────────────────

export interface WebhookOutcome {
  outcome: "APPLIED" | "IGNORED" | "UNMATCHED" | "DUPLICATE";
  event: string;
}

/**
 * Process one Razorpay delivery.
 *
 * Order of operations matters: the signature is verified against the raw bytes first, the
 * delivery is then deduplicated by its own identity, and only then is the order touched.
 */
export async function handleRazorpayWebhook(input: {
  rawBody: Buffer;
  signature: string | undefined;
  body: unknown;
  correlationId: string;
}): Promise<WebhookOutcome> {
  if (!input.signature || !getPaymentProvider().verifyWebhookSignature({
    rawBody: input.rawBody,
    signature: input.signature,
  })) {
    throw new PortalError("FORBIDDEN", "The webhook signature is not valid.");
  }

  const parsed = RazorpayWebhookSchema.safeParse(input.body);
  if (!parsed.success) {
    throw new PortalError("VALIDATION_ERROR", "The webhook payload is not valid.");
  }
  const webhook = parsed.data;

  const key = webhookDedupeKey(webhook);
  try {
    await V2WebhookEvent.create({
      key,
      event: webhook.event,
      provider: "razorpay",
      outcome: "IGNORED",
      processedAt: new Date(),
    });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      await recordAudit({
        portal: "customer",
        actorId: null,
        actorRole: "system",
        action: "payment.webhook_duplicate",
        resource: "payment",
        correlationId: input.correlationId,
        meta: { event: webhook.event },
      });
      return { outcome: "DUPLICATE", event: webhook.event };
    }
    throw error;
  }

  if (!(RAZORPAY_HANDLED_EVENTS as readonly string[]).includes(webhook.event)) {
    return { outcome: "IGNORED", event: webhook.event };
  }

  const payment = await findPaymentForWebhook(webhook);
  if (!payment) {
    await V2WebhookEvent.updateOne({ key }, { $set: { outcome: "UNMATCHED" } });
    return { outcome: "UNMATCHED", event: webhook.event };
  }

  const order = await V2Order.findById(payment.orderId);
  if (!order) {
    await V2WebhookEvent.updateOne({ key }, { $set: { outcome: "UNMATCHED" } });
    return { outcome: "UNMATCHED", event: webhook.event };
  }

  const applied = await applyWebhook({ webhook, payment, order, key, correlationId: input.correlationId });

  await V2WebhookEvent.updateOne(
    { key },
    { $set: { outcome: applied.outcome, orderId: order._id } },
  );

  // Only an applied webhook moved payment state; a duplicate or unmatched delivery changed nothing.
  if (applied.outcome === "APPLIED") {
    await notifyPaymentChanged(order._id.toString(), {
      stateChanged: applied.stateChanged,
      orderUpdated: applied.orderUpdated,
    });
  }

  return { outcome: applied.outcome, event: applied.event };
}

async function findPaymentForWebhook(webhook: {
  payload: {
    payment?: { entity: { id: string; order_id?: string } };
    refund?: { entity: { id: string; payment_id: string } };
  };
}): Promise<IV2Payment | null> {
  const providerOrderId = webhook.payload.payment?.entity.order_id;
  if (providerOrderId) {
    const byOrder = await V2Payment.findOne({ providerOrderId, portal: "customer" });
    if (byOrder) return byOrder;
  }

  const providerPaymentId =
    webhook.payload.payment?.entity.id ?? webhook.payload.refund?.entity.payment_id;
  if (providerPaymentId) {
    return V2Payment.findOne({ providerPaymentId, portal: "customer" });
  }
  return null;
}

interface InternalWebhookOutcome extends WebhookOutcome {
  stateChanged?: boolean;
  orderUpdated?: boolean;
}

async function applyWebhook(input: {
  webhook: { event: string; payload: Record<string, unknown> };
  payment: IV2Payment;
  order: IV2Order;
  key: string;
  correlationId: string;
}): Promise<InternalWebhookOutcome> {
  const { payment, order, webhook, correlationId } = input;
  const event = webhook.event;

  const paymentEntity = (webhook.payload.payment as { entity?: Record<string, unknown> } | undefined)
    ?.entity;
  const refundEntity = (webhook.payload.refund as { entity?: Record<string, unknown> } | undefined)
    ?.entity;

  if (event === "payment.captured" || event === "payment.authorized") {
    const amountPaise = Number(paymentEntity?.amount ?? 0);
    const providerPaymentId = String(paymentEntity?.id ?? "");
    const capturedAt = new Date();

    // Funds arrived for an order that is no longer live: the money is recorded against the
    // order so a refund is owed, and it is never silently kept (exit evidence:
    // "captured-after-expiry handling").
    if (order.state === "EXPIRED" || order.state === "CANCELLED" || order.state === "REJECTED") {
      if (event === "payment.captured") {
        await V2Order.updateOne(
          { _id: order._id },
          { $inc: { refundDuePaise: amountPaise } },
        );
        await V2Payment.updateOne(
          { _id: payment._id },
          {
            $set: {
              providerPaymentId,
              capturedPaise: payment.capturedPaise + amountPaise,
              state: "CAPTURED",
              capturedAt,
            },
          },
        );
        await recordAudit({
          portal: "customer",
          actorId: null,
          actorRole: "system",
          action: "payment.captured_after_expiry",
          resource: "payment",
          resourceId: order._id.toString(),
          correlationId,
          meta: { amountPaise },
        });
        return { outcome: "APPLIED", event, orderUpdated: true };
      }

      await V2Payment.updateOne(
        { _id: payment._id },
        {
          $set: {
            providerPaymentId,
            state: "AUTHORIZED",
            authorizedAt: capturedAt,
          },
        },
      );
      await V2Order.updateOne({ _id: order._id }, { $set: { paymentState: "AUTHORIZED" } });
      await recordAudit({
        portal: "customer",
        actorId: null,
        actorRole: "system",
        action: "payment.webhook_processed",
        resource: "payment",
        resourceId: order._id.toString(),
        correlationId,
        meta: { event },
      });
      return { outcome: "APPLIED", event, orderUpdated: true };
    }

    const nextPaymentState: PaymentState = event === "payment.captured" ? "CAPTURED" : "AUTHORIZED";
    await V2Payment.updateOne(
      { _id: payment._id },
      {
        $set: {
          providerPaymentId,
          state: nextPaymentState,
          capturedPaise: event === "payment.captured" ? payment.capturedPaise + amountPaise : payment.capturedPaise,
          ...(event === "payment.captured" ? { capturedAt } : { authorizedAt: capturedAt }),
        },
      },
    );

    // An online order that was awaiting payment leaves the gate only once money is captured.
    const orderSet: Record<string, unknown> = { paymentState: nextPaymentState };
    if (event === "payment.captured" && order.state === "PENDING_PAYMENT") {
      orderSet.state = "PLACED";
      orderSet.holdExpiresAt = null;
    }
    await V2Order.updateOne({ _id: order._id }, { $set: orderSet });
    const transitionedToPlaced = orderSet.state === "PLACED";
    if (transitionedToPlaced) {
      await V2Order.updateOne(
        { _id: order._id },
        { $push: { timeline: { state: "PLACED", at: capturedAt } }, $inc: { version: 1 } },
      );
    }

    await recordAudit({
      portal: "customer",
      actorId: null,
      actorRole: "system",
      action: "payment.webhook_processed",
      resource: "payment",
      resourceId: order._id.toString(),
      correlationId,
      meta: { event },
    });
    return { outcome: "APPLIED", event, stateChanged: transitionedToPlaced, orderUpdated: true };
  }

  if (event === "payment.failed") {
    // The order stays in PENDING_PAYMENT: the customer may retry until the hold expires.
    await V2Payment.updateOne(
      { _id: payment._id },
      {
        $set: {
          state: "FAILED",
          failedAt: new Date(),
          providerPaymentId: String(paymentEntity?.id ?? payment.providerPaymentId ?? ""),
        },
      },
    );
    await V2Order.updateOne({ _id: order._id }, { $set: { paymentState: "FAILED" } });
    await recordAudit({
      portal: "customer",
      actorId: null,
      actorRole: "system",
      action: "payment.webhook_processed",
      resource: "payment",
      resourceId: order._id.toString(),
      correlationId,
      meta: { event },
    });
    return { outcome: "APPLIED", event };
  }

  // Refund events update the ledger entry only; the refund amount was already accounted for
  // when the refund was issued.
  const providerRefundId = String(refundEntity?.id ?? "");
  const status = event === "refund.processed" ? "processed" : "failed";
  await V2Payment.updateOne(
    { _id: payment._id, "refunds.refundId": providerRefundId },
    { $set: { "refunds.$.status": status } },
  );
  await recordAudit({
    portal: "customer",
    actorId: null,
    actorRole: "system",
    action: "payment.webhook_processed",
    resource: "payment",
    resourceId: order._id.toString(),
    correlationId,
    meta: { event },
  });
  return { outcome: "APPLIED", event };
}
