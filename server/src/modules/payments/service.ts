import mongoose from "mongoose";
import {
  RAZORPAY_HANDLED_EVENTS,
  RazorpayWebhookSchema,
  assertRefundWithinCapture,
  webhookDedupeKey,
} from "@amicure/shared";
import { optionalEnv } from "../../config/env";
import { getPaymentProvider } from "../../providers";
import { logger } from "../../utils/logger";
import { recordAudit } from "../audit/service";
import { Order, type IOrder } from "../orders/model";
import { Payment, V1WebhookEvent, type IPayment, type PaymentStatus } from "./model";

/**
 * V1 payments service (Phase 8).
 *
 * Reuses the single `PaymentProvider` registry for every Razorpay call and the shared payment
 * contract (`RazorpayWebhookSchema`, `webhookDedupeKey`, `assertRefundWithinCapture`) for the
 * webhook and refund rules, so there is no second Razorpay or webhook implementation.
 *
 * The truth rule from the frozen contract is preserved: the raw-body signature check plus a
 * deduplicated webhook decides asynchronous capture, and a Checkout callback is only accepted
 * when its HMAC verifies. Nothing here fabricates a payment state.
 */

/** Cash-on-delivery ceiling. Mirrors `orders/service.COD_LIMIT_RUPEES` and `.env COD_LIMIT`. */
export const COD_LIMIT_RUPEES = Number(optionalEnv("COD_LIMIT") ?? 5000);

/** Order states that can no longer take money; a capture on one of them is owed, never kept. */
const TERMINAL_ORDER_STATUSES: readonly string[] = ["CANCELLED", "REJECTED", "EXPIRED"];

/** Rupee → paise. Razorpay bills in the smallest currency unit. */
export function toPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

function fail(
  status: number,
  code: string,
  message: string,
  details: unknown = {},
): Error & { status: number; code: string; details: unknown } {
  return Object.assign(new Error(message), { status, code, details });
}

export interface PaymentActor {
  userId: string;
  role: "customer" | "pharmacy_staff" | "pharmacist" | "admin";
}

export interface PaymentStatusDtoV1 {
  orderId: string;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: string;
  total: number;
  isConfirmed: boolean;
}

export interface CreatePaymentOrderResult {
  orderId: string;
  razorpayOrderId: string;
  amountInPaise: number;
  keyId: string;
}

/** Public key id is safe to expose; the secret never leaves the server. */
function publicKeyId(): string {
  const keyId = optionalEnv("RAZORPAY_KEY_ID");
  if (!keyId) {
    throw fail(503, "PROVIDER_NOT_CONFIGURED", "Razorpay is not configured. Missing: RAZORPAY_KEY_ID.");
  }
  return keyId;
}

function isTerminal(order: Pick<IOrder, "status">): boolean {
  return TERMINAL_ORDER_STATUSES.includes(order.status);
}

export class PaymentService {
  /** Owner-scoped load used by every read/mutation below. */
  private static async loadOrderForActor(
    orderId: string,
    actor: PaymentActor,
  ): Promise<IOrder> {
    if (!mongoose.isValidObjectId(orderId)) {
      throw fail(400, "VALIDATION_ERROR", "A valid orderId is required.");
    }
    const order = await Order.findById(orderId);
    if (!order) throw fail(404, "ORDER_NOT_FOUND", "Order not found.");
    if (actor.role !== "admin" && order.userId.toString() !== actor.userId) {
      throw fail(403, "FORBIDDEN", "This order does not belong to you.");
    }
    return order;
  }

  /**
   * Create (or reuse) the Razorpay order for an online order awaiting payment and return the
   * Checkout parameters. A retry reuses the existing provider order instead of creating a
   * second one, so a double-click cannot produce two payable orders.
   */
  static async createPaymentOrder(
    orderId: string,
    actor: PaymentActor,
  ): Promise<CreatePaymentOrderResult> {
    const order = await this.loadOrderForActor(orderId, actor);

    if (order.paymentMethod !== "razorpay") {
      throw fail(409, "NOT_PAYABLE_ONLINE", "This order is not payable online.");
    }
    if (order.paymentStatus === "CAPTURED") {
      throw fail(409, "ORDER_ALREADY_PAID", "This order has already been paid.");
    }
    if (order.status !== "PENDING_PAYMENT") {
      throw fail(409, "STATE_TRANSITION_INVALID", "This order is not awaiting payment.");
    }
    if (order.holdExpiresAt && order.holdExpiresAt.getTime() <= Date.now()) {
      throw fail(
        410,
        "PAYMENT_HOLD_EXPIRED",
        "The payment window for this order has expired. Please place the order again.",
      );
    }

    const existing = await Payment.findOne({ orderId: order._id });
    if (existing?.razorpayOrderId && existing.status === "PENDING") {
      return {
        orderId: order._id.toString(),
        razorpayOrderId: existing.razorpayOrderId,
        amountInPaise: toPaise(order.total),
        keyId: publicKeyId(),
      };
    }

    const intent = await getPaymentProvider().createIntent({
      orderId: order._id.toString(),
      amountPaise: toPaise(order.total),
      currency: "INR",
      notes: { orderId: order._id.toString() },
    });

    await Payment.findOneAndUpdate(
      { orderId: order._id },
      {
        $set: {
          userId: order.userId,
          pharmacyId: order.pharmacyId,
          method: "razorpay",
          status: "PENDING",
          amount: order.total,
          razorpayOrderId: intent.providerOrderId,
        },
        $setOnInsert: { refundedAmount: 0, refunds: [] },
      },
      { upsert: true, new: true },
    );

    await recordAudit({
      portal: "customer",
      actorId: actor.userId,
      actorRole: actor.role,
      action: "payment.intent_created",
      resource: "payment",
      resourceId: order._id.toString(),
      correlationId: order._id.toString(),
      meta: { razorpayOrderId: intent.providerOrderId },
    });

    return {
      orderId: order._id.toString(),
      razorpayOrderId: intent.providerOrderId,
      amountInPaise: intent.amountPaise,
      keyId: publicKeyId(),
    };
  }

  /**
   * Verify the Razorpay Checkout callback signature and, only then, mark the order paid.
   *
   * Idempotent: a second call for an already-captured order returns the same status without
   * re-applying the transition.
   */
  static async verifyPayment(
    input: {
      orderId: string;
      razorpayOrderId: string;
      razorpayPaymentId: string;
      razorpaySignature: string;
    },
    actor: PaymentActor,
  ): Promise<PaymentStatusDtoV1> {
    const order = await this.loadOrderForActor(input.orderId, actor);

    if (order.paymentStatus === "CAPTURED") {
      return this.toStatusDto(order);
    }
    if (!input.razorpayOrderId || !input.razorpayPaymentId || !input.razorpaySignature) {
      throw fail(400, "VALIDATION_ERROR", "The payment reference is incomplete.");
    }

    const provider = getPaymentProvider();
    const verified =
      provider.verifyCheckoutSignature?.({
        providerOrderId: input.razorpayOrderId,
        providerPaymentId: input.razorpayPaymentId,
        signature: input.razorpaySignature,
      }) ?? false;

    if (!verified) {
      await recordAudit({
        portal: "customer",
        actorId: actor.userId,
        actorRole: actor.role,
        action: "payment.verification_failed",
        resource: "payment",
        resourceId: order._id.toString(),
        correlationId: order._id.toString(),
      });
      throw fail(
        400,
        "PAYMENT_VERIFICATION_FAILED",
        "The payment could not be verified. No amount has been taken.",
      );
    }

    await this.applyCapture(order, {
      razorpayOrderId: input.razorpayOrderId,
      razorpayPaymentId: input.razorpayPaymentId,
    });

    const fresh = (await Order.findById(order._id)) ?? order;
    return this.toStatusDto(fresh);
  }

  /** Customer-facing polling payload. */
  static async getPaymentStatus(
    orderId: string,
    actor: PaymentActor,
  ): Promise<PaymentStatusDtoV1> {
    const order = await this.loadOrderForActor(orderId, actor);
    return this.toStatusDto(order);
  }

  /**
   * Process one Razorpay delivery: verify the raw-body signature, deduplicate the delivery by its
   * own identity, then apply the event to the payment ledger and the order.
   */
  static async handleWebhook(input: {
    rawBody: Buffer;
    signature: string | undefined;
    body: unknown;
    correlationId?: string;
  }): Promise<{ outcome: "APPLIED" | "IGNORED" | "UNMATCHED" | "DUPLICATE"; event: string }> {
    const correlationId = input.correlationId ?? "webhook";

    if (
      !input.signature ||
      !getPaymentProvider().verifyWebhookSignature({
        rawBody: input.rawBody,
        signature: input.signature,
      })
    ) {
      throw fail(403, "FORBIDDEN", "The webhook signature is not valid.");
    }

    const parsed = RazorpayWebhookSchema.safeParse(input.body);
    if (!parsed.success) {
      throw fail(400, "VALIDATION_ERROR", "The webhook payload is not valid.");
    }
    const webhook = parsed.data;
    const key = webhookDedupeKey(webhook);

    try {
      await V1WebhookEvent.create({
        key,
        event: webhook.event,
        provider: "razorpay",
        outcome: "IGNORED",
        processedAt: new Date(),
      });
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
        return { outcome: "DUPLICATE", event: webhook.event };
      }
      throw error;
    }

    if (!(RAZORPAY_HANDLED_EVENTS as readonly string[]).includes(webhook.event)) {
      return { outcome: "IGNORED", event: webhook.event };
    }

    const payment = await this.findPaymentForWebhook(webhook);
    if (!payment) {
      await V1WebhookEvent.updateOne({ key }, { $set: { outcome: "UNMATCHED" } });
      return { outcome: "UNMATCHED", event: webhook.event };
    }

    const order = await Order.findById(payment.orderId);
    if (!order) {
      await V1WebhookEvent.updateOne({ key }, { $set: { outcome: "UNMATCHED" } });
      return { outcome: "UNMATCHED", event: webhook.event };
    }

    await this.applyWebhook({ webhook, payment, order, correlationId });

    await V1WebhookEvent.updateOne(
      { key },
      { $set: { outcome: "APPLIED", orderId: order._id } },
    );
    return { outcome: "APPLIED", event: webhook.event };
  }

  /**
   * Refund a captured online payment in full. Used by order cancel/reject. Returns null when
   * there is nothing to refund, so the caller does not have to pre-check.
   */
  static async refundOrderIfCaptured(
    order: IOrder,
    reason: string,
    actorId: string | null,
  ): Promise<IPayment | null> {
    const payment = await Payment.findOne({ orderId: order._id });
    if (!payment || payment.status !== "CAPTURED" || !payment.razorpayPaymentId) {
      return null;
    }

    const refundable = payment.amount - payment.refundedAmount;
    if (refundable <= 0) return null;

    const amountPaise = toPaise(refundable);
    try {
      assertRefundWithinCapture(toPaise(payment.amount), toPaise(payment.refundedAmount), amountPaise);
    } catch {
      logger.warn({ orderId: order._id.toString() }, "Refund exceeds capture; refusing");
      return null;
    }

    const result = await getPaymentProvider().refund({
      providerPaymentId: payment.razorpayPaymentId,
      amountPaise,
      // Derived from the internal refund ordinal so a retried command reuses one provider key.
      idempotencyKey: `refund:${order._id.toString()}:${payment.refunds.length + 1}`,
      notes: { reason },
    });

    const updated = await Payment.findOneAndUpdate(
      { orderId: order._id },
      {
        $push: {
          refunds: {
            refundId: result.providerRefundId,
            amount: refundable,
            status: result.status,
            reason,
            at: new Date(),
          },
        },
        $set: { refundedAmount: payment.refundedAmount + refundable, status: "REFUNDED" },
      },
      { new: true },
    );

    await recordAudit({
      portal: "customer",
      actorId,
      actorRole: actorId ? "admin" : "system",
      action: "refund.issued",
      resource: "refund",
      resourceId: order._id.toString(),
      reason,
      correlationId: order._id.toString(),
      meta: { amount: refundable, providerRefundId: result.providerRefundId },
    });

    return updated;
  }

  /**
   * Nightly reconciliation: compares the payment ledger with the order ledger and reports every
   * disagreement. Read-only — remediation is an explicit admin action.
   */
  static async reconcilePayments(): Promise<{
    checked: number;
    mismatches: Array<{ orderId: string; type: string; detail: string }>;
  }> {
    const payments = await Payment.find({ status: { $in: ["CAPTURED", "COD_COLLECTED"] } });
    const mismatches: Array<{ orderId: string; type: string; detail: string }> = [];

    for (const payment of payments) {
      const order = await Order.findById(payment.orderId);
      if (!order) {
        mismatches.push({
          orderId: payment.orderId.toString(),
          type: "orphaned_payment",
          detail: "Payment has no order.",
        });
        continue;
      }
      if (Math.abs(payment.amount - order.total) > 0.01) {
        mismatches.push({
          orderId: order._id.toString(),
          type: "amount_mismatch",
          detail: `payment ${payment.amount} vs order ${order.total}`,
        });
      }
      if (payment.status === "CAPTURED" && order.paymentStatus !== "CAPTURED") {
        mismatches.push({
          orderId: order._id.toString(),
          type: "payment_mismatch",
          detail: `payment CAPTURED but order paymentStatus ${order.paymentStatus}`,
        });
      }
      if (payment.status === "CAPTURED" && isTerminal(order)) {
        mismatches.push({
          orderId: order._id.toString(),
          type: "captured_after_terminal",
          detail: `order ${order.status} but payment CAPTURED and not refunded`,
        });
      }
    }

    if (mismatches.length > 0) {
      logger.warn({ count: mismatches.length }, "Payment reconciliation found mismatches");
    }
    return { checked: payments.length, mismatches };
  }

  // ─── Internals ─────────────────────────────────────────────────────────────

  /**
   * Re-query the provider for an order's stored payment and apply the answer.
   *
   * This is what the admin console's "force retry webhook" means in practice: the raw webhook
   * payload is deliberately not persisted (only its deduplication identity is), so the honest
   * re-check is to ask Razorpay directly rather than to replay a body we do not have.
   */
  static async syncPaymentFromProvider(
    orderId: string,
  ): Promise<{ applied: boolean; status: string }> {
    if (!mongoose.isValidObjectId(orderId)) {
      throw fail(400, "VALIDATION_ERROR", "A valid orderId is required.");
    }
    const order = await Order.findById(orderId);
    if (!order) throw fail(404, "ORDER_NOT_FOUND", "Order not found.");

    const payment = await Payment.findOne({ orderId: order._id });
    if (!payment?.razorpayPaymentId) {
      return { applied: false, status: order.paymentStatus };
    }

    const snapshot = await getPaymentProvider().fetchPayment(payment.razorpayPaymentId);
    if (snapshot.status !== "captured") {
      return { applied: false, status: order.paymentStatus };
    }

    await this.applyCapture(order, {
      razorpayOrderId: payment.razorpayOrderId ?? "",
      razorpayPaymentId: payment.razorpayPaymentId,
    });
    return { applied: true, status: "CAPTURED" };
  }

  /** Best-effort ledger row so the admin console can show a payment for every order. */
  static async ensurePaymentRecordForOrder(order: IOrder): Promise<void> {
    try {
      const status: PaymentStatus =
        order.paymentMethod === "cod"
          ? order.paymentStatus === "COD_COLLECTED"
            ? "COD_COLLECTED"
            : "COD_PENDING"
          : order.paymentStatus === "CAPTURED"
            ? "CAPTURED"
            : order.paymentStatus === "FAILED"
              ? "FAILED"
              : "PENDING";

      await Payment.findOneAndUpdate(
        { orderId: order._id },
        {
          $set: {
            userId: order.userId,
            pharmacyId: order.pharmacyId,
            method: order.paymentMethod,
            amount: order.total,
          },
          $setOnInsert: { status, refundedAmount: 0, refunds: [] },
        },
        { upsert: true, new: true },
      );
    } catch (error) {
      logger.error({ err: error, orderId: order._id.toString() }, "Failed to create payment record");
    }
  }

  /** Mirror a COD collection onto the ledger row; best-effort like the audit writer. */
  static async markCodCollected(orderId: string): Promise<void> {
    try {
      await Payment.updateOne(
        { orderId, method: "cod" },
        { $set: { status: "COD_COLLECTED" } },
      );
    } catch (error) {
      logger.error({ err: error, orderId }, "Failed to mark COD collected");
    }
  }

  /** Applies a verified capture to both ledgers. */
  private static async applyCapture(
    order: IOrder,
    refs: { razorpayOrderId: string; razorpayPaymentId: string },
  ): Promise<void> {
    const now = new Date();

    await Payment.findOneAndUpdate(
      { orderId: order._id },
      {
        $set: {
          userId: order.userId,
          pharmacyId: order.pharmacyId,
          method: "razorpay",
          status: "CAPTURED",
          amount: order.total,
          razorpayOrderId: refs.razorpayOrderId,
          razorpayPaymentId: refs.razorpayPaymentId,
          capturedAt: now,
        },
        $setOnInsert: { refundedAmount: 0, refunds: [] },
      },
      { upsert: true, new: true },
    );

    // Terminal order: money arrived for something no longer live. Record it as an exception for
    // the admin console to refund — it is never silently kept.
    if (isTerminal(order)) {
      await Order.updateOne(
        { _id: order._id },
        {
          $set: {
            paymentStatus: "CAPTURED",
            exceptionDetails: "Payment captured after the order became terminal; refund owed.",
          },
          $addToSet: { exceptions: "payment_mismatch" },
        },
      );
      await recordAudit({
        portal: "customer",
        actorId: null,
        actorRole: "system",
        action: "payment.captured_after_expiry",
        resource: "payment",
        resourceId: order._id.toString(),
        correlationId: order._id.toString(),
        meta: { razorpayPaymentId: refs.razorpayPaymentId },
      });
      return;
    }

    // Move an awaiting online order out of the payment gate exactly once.
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, status: "PENDING_PAYMENT" },
      {
        $set: { paymentStatus: "CAPTURED", status: "PLACED", holdExpiresAt: null },
        $inc: { version: 1 },
        $push: {
          statusHistory: { status: "PLACED", changedAt: now, changedBy: null, reason: "payment_captured" },
        },
      },
      { new: true },
    );
    if (!updated) {
      await Order.updateOne({ _id: order._id }, { $set: { paymentStatus: "CAPTURED" } });
    }

    await recordAudit({
      portal: "customer",
      actorId: null,
      actorRole: "system",
      action: "payment.captured",
      resource: "payment",
      resourceId: order._id.toString(),
      correlationId: order._id.toString(),
      meta: { razorpayPaymentId: refs.razorpayPaymentId },
    });
  }

  private static async findPaymentForWebhook(webhook: {
    payload: {
      payment?: { entity: { id: string; order_id?: string } };
      refund?: { entity: { id: string; payment_id: string } };
    };
  }): Promise<IPayment | null> {
    const providerOrderId = webhook.payload.payment?.entity.order_id;
    if (providerOrderId) {
      const byOrder = await Payment.findOne({ razorpayOrderId: providerOrderId });
      if (byOrder) return byOrder;
    }
    const providerPaymentId =
      webhook.payload.payment?.entity.id ?? webhook.payload.refund?.entity.payment_id;
    if (providerPaymentId) {
      return Payment.findOne({ razorpayPaymentId: providerPaymentId });
    }
    return null;
  }

  private static async applyWebhook(input: {
    webhook: { event: string; payload: Record<string, unknown> };
    payment: IPayment;
    order: IOrder;
    correlationId: string;
  }): Promise<void> {
    const { payment, order, webhook, correlationId } = input;
    const event = webhook.event;
    const paymentEntity = (webhook.payload.payment as { entity?: Record<string, unknown> } | undefined)
      ?.entity;
    const refundEntity = (webhook.payload.refund as { entity?: Record<string, unknown> } | undefined)
      ?.entity;

    if (event === "payment.captured" || event === "payment.authorized") {
      await this.applyCapture(order, {
        razorpayOrderId: String(paymentEntity?.order_id ?? payment.razorpayOrderId ?? ""),
        razorpayPaymentId: String(paymentEntity?.id ?? ""),
      });
      return;
    }

    if (event === "payment.failed") {
      await Payment.updateOne(
        { _id: payment._id },
        {
          $set: {
            status: "FAILED",
            failedAt: new Date(),
            razorpayPaymentId: String(paymentEntity?.id ?? payment.razorpayPaymentId ?? ""),
          },
        },
      );
      // The order stays in PENDING_PAYMENT so the customer may retry until the hold expires.
      await Order.updateOne({ _id: order._id }, { $set: { paymentStatus: "FAILED" } });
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
      return;
    }

    const providerRefundId = String(refundEntity?.id ?? "");
    const status = event === "refund.processed" ? "processed" : "failed";
    await Payment.updateOne(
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
  }

  private static toStatusDto(order: IOrder): PaymentStatusDtoV1 {
    const paymentStatus = order.paymentStatus;
    const isConfirmed =
      paymentStatus === "CAPTURED" ||
      paymentStatus === "COD_PENDING" ||
      paymentStatus === "COD_COLLECTED";
    return {
      orderId: order._id.toString(),
      orderStatus: order.status,
      paymentStatus,
      paymentMethod: order.paymentMethod,
      total: order.total,
      isConfirmed,
    };
  }
}

/**
 * Refund a captured online payment in full, if there is one.
 *
 * Exposed as a module function because the order service reaches it through a dynamic import
 * from `cancelOrder` / `applyConsoleTransition`. That indirection is deliberate: orders must not
 * import payments at module scope, since payments imports the order model.
 */
export async function refundOrderIfCaptured(
  order: IOrder,
  reason: string,
  actorId: string | null,
): Promise<IPayment | null> {
  return PaymentService.refundOrderIfCaptured(order, reason, actorId);
}
