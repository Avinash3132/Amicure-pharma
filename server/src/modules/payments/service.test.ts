/**
 * Phase 8 (V1-701…V1-705): payment lifecycle integration tests.
 *
 * These run against a real mongod and bind the provider *through the real registry*, so what is
 * under test is the ledger logic — one payment row per order, signature-gated capture,
 * deduplicated webhook delivery, refund-within-capture, reconciliation — rather than a mock's
 * echo. The Razorpay adapter itself is only exercised by the live sandbox, which this
 * environment cannot reach (blocker B3); the double is explicitly a double and is never
 * presented as evidence of a Razorpay integration.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { clearDatabase, startInMemoryMongo, stopInMemoryMongo } from "../../test-utils/mongo";
import { bindFakePaymentProvider, type FakePaymentProvider } from "../../test-utils/providers";
import { PaymentService, refundOrderIfCaptured } from "./service";
import { Payment, V1WebhookEvent } from "./model";
import { Order, type V1OrderState, type V1PaymentStatus } from "../orders/model";
import { AuditRecord } from "../audit/model";

let mongo: MongoMemoryServer | undefined;
let provider: FakePaymentProvider;

function orderDoc(opts: {
  userId: mongoose.Types.ObjectId;
  pharmacyId: mongoose.Types.ObjectId;
  status?: V1OrderState;
  paymentMethod?: "cod" | "razorpay";
  paymentStatus?: V1PaymentStatus;
  total?: number;
  holdExpiresAt?: Date | null;
}) {
  const total = opts.total ?? 500;
  return {
    userId: opts.userId,
    pharmacyId: opts.pharmacyId,
    items: [
      {
        medicineId: new mongoose.Types.ObjectId(),
        name: "Paracetamol 500mg",
        quantity: 1,
        pricePerUnit: total,
        rxRequired: false,
        ddiCovered: false,
      },
    ],
    subtotal: total,
    deliveryFee: 0,
    total,
    status: opts.status ?? ("PENDING_PAYMENT" as V1OrderState),
    paymentMethod: opts.paymentMethod ?? ("razorpay" as const),
    paymentStatus: opts.paymentStatus ?? ("PENDING" as V1PaymentStatus),
    version: 1,
    statusHistory: [
      {
        status: opts.status ?? ("PENDING_PAYMENT" as V1OrderState),
        changedAt: new Date(),
        changedBy: null,
        reason: null,
      },
    ],
    reservation: [],
    exceptions: [],
    slot: { type: "2-hour" as const, windowStart: "10:00", windowEnd: "12:00" },
    address: {
      line1: "1 Main Rd",
      city: "Prayagraj",
      state: "Uttar Pradesh",
      pinCode: "211001",
    },
    holdExpiresAt: opts.holdExpiresAt ?? new Date(Date.now() + 15 * 60 * 1000),
  };
}

async function seedOrder(overrides: Parameters<typeof orderDoc>[0] = { userId: new mongoose.Types.ObjectId(), pharmacyId: new mongoose.Types.ObjectId() }) {
  return Order.create(orderDoc(overrides));
}

function actorFor(order: { userId: mongoose.Types.ObjectId }) {
  return { userId: order.userId.toString(), role: "customer" as const };
}

beforeAll(async () => {
  mongo = await startInMemoryMongo();
  process.env.RAZORPAY_KEY_ID = "rzp_test_key";
  provider = bindFakePaymentProvider();
}, 180_000);

afterAll(async () => {
  await stopInMemoryMongo(mongo);
});

afterEach(async () => {
  await clearDatabase();
  provider.reset();
});

describe("PaymentService.createPaymentOrder", () => {
  it("creates one provider intent and returns the checkout parameters", async () => {
    const order = await seedOrder();

    const result = await PaymentService.createPaymentOrder(
      order._id.toString(),
      actorFor(order),
    );

    expect(result.amountInPaise).toBe(50_000);
    expect(result.keyId).toBe("rzp_test_key");
    expect(provider.intents).toHaveLength(1);
    expect(provider.intents[0]!.amountPaise).toBe(50_000);

    const payment = await Payment.findOne({ orderId: order._id });
    expect(payment!.status).toBe("PENDING");
    expect(payment!.razorpayOrderId).toBe(result.razorpayOrderId);
  });

  it("reuses the existing provider order on retry, so a double-click cannot create two payables", async () => {
    const order = await seedOrder();

    const first = await PaymentService.createPaymentOrder(order._id.toString(), actorFor(order));
    const second = await PaymentService.createPaymentOrder(order._id.toString(), actorFor(order));

    expect(second.razorpayOrderId).toBe(first.razorpayOrderId);
    expect(provider.intents).toHaveLength(1);
    expect(await Payment.countDocuments({ orderId: order._id })).toBe(1);
  });

  it("refuses an order that is not payable online", async () => {
    const order = await seedOrder({
      userId: new mongoose.Types.ObjectId(),
      pharmacyId: new mongoose.Types.ObjectId(),
      paymentMethod: "cod",
      status: "PLACED",
      paymentStatus: "COD_PENDING",
    });

    await expect(
      PaymentService.createPaymentOrder(order._id.toString(), actorFor(order)),
    ).rejects.toMatchObject({ code: "NOT_PAYABLE_ONLINE" });
  });

  it("refuses an order that has already been paid", async () => {
    const order = await seedOrder({
      userId: new mongoose.Types.ObjectId(),
      pharmacyId: new mongoose.Types.ObjectId(),
      paymentStatus: "CAPTURED",
    });

    await expect(
      PaymentService.createPaymentOrder(order._id.toString(), actorFor(order)),
    ).rejects.toMatchObject({ code: "ORDER_ALREADY_PAID" });
  });

  it("refuses once the payment hold has expired", async () => {
    const order = await seedOrder({
      userId: new mongoose.Types.ObjectId(),
      pharmacyId: new mongoose.Types.ObjectId(),
      holdExpiresAt: new Date(Date.now() - 60_000),
    });

    await expect(
      PaymentService.createPaymentOrder(order._id.toString(), actorFor(order)),
    ).rejects.toMatchObject({ code: "PAYMENT_HOLD_EXPIRED" });
  });

  it("does not let a customer pay for another customer's order", async () => {
    const order = await seedOrder();

    await expect(
      PaymentService.createPaymentOrder(order._id.toString(), {
        userId: new mongoose.Types.ObjectId().toString(),
        role: "customer",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("PaymentService.verifyPayment", () => {
  it("confirms the order exactly once and is idempotent on replay", async () => {
    const order = await seedOrder();
    const actor = actorFor(order);

    const verified = await PaymentService.verifyPayment(
      {
        orderId: order._id.toString(),
        razorpayOrderId: "order_test_1",
        razorpayPaymentId: "pay_test_1",
        razorpaySignature: "sig",
      },
      actor,
    );
    expect(verified.paymentStatus).toBe("CAPTURED");
    expect(verified.orderStatus).toBe("PLACED");
    expect(verified.isConfirmed).toBe(true);

    const fresh = await Order.findById(order._id);
    expect(fresh!.paymentStatus).toBe("CAPTURED");
    expect(fresh!.status).toBe("PLACED");
    expect(fresh!.holdExpiresAt).toBeNull();

    const replay = await PaymentService.verifyPayment(
      {
        orderId: order._id.toString(),
        razorpayOrderId: "order_test_1",
        razorpayPaymentId: "pay_test_1",
        razorpaySignature: "sig",
      },
      actor,
    );
    expect(replay.paymentStatus).toBe("CAPTURED");

    // The replay must not append a second lifecycle entry.
    const after = await Order.findById(order._id);
    expect(after!.statusHistory.filter((entry) => entry.status === "PLACED")).toHaveLength(1);
    expect(after!.version).toBe(2);
  });

  it("refuses a forged checkout signature and takes nothing", async () => {
    const order = await seedOrder();
    provider.checkoutSignatureValid = false;

    await expect(
      PaymentService.verifyPayment(
        {
          orderId: order._id.toString(),
          razorpayOrderId: "order_test_1",
          razorpayPaymentId: "pay_test_1",
          razorpaySignature: "forged",
        },
        actorFor(order),
      ),
    ).rejects.toMatchObject({ code: "PAYMENT_VERIFICATION_FAILED" });

    const fresh = await Order.findById(order._id);
    expect(fresh!.paymentStatus).toBe("PENDING");
    expect(fresh!.status).toBe("PENDING_PAYMENT");

    const audit = await AuditRecord.findOne({ action: "payment.verification_failed" });
    expect(audit).not.toBeNull();
  });
});

describe("PaymentService.handleWebhook", () => {
  function captureBody(eventId: string) {
    return {
      event: "payment.captured",
      id: eventId,
      payload: {
        payment: {
          entity: { id: "pay_test_1", order_id: "order_test_1", amount: 50_000, status: "captured" },
        },
      },
    };
  }

  async function seedPendingLedger(orderId: mongoose.Types.ObjectId, userId: mongoose.Types.ObjectId, pharmacyId: mongoose.Types.ObjectId, amount: number) {
    return Payment.create({
      orderId,
      userId,
      pharmacyId,
      method: "razorpay",
      status: "PENDING",
      amount,
      refundedAmount: 0,
      refunds: [],
      razorpayOrderId: "order_test_1",
    });
  }

  it("rejects a forged signature before touching any state", async () => {
    provider.webhookSignatureValid = false;
    const body = captureBody("evt_forged");

    await expect(
      PaymentService.handleWebhook({
        rawBody: Buffer.from(JSON.stringify(body)),
        signature: "forged",
        body,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });

    expect(await V1WebhookEvent.countDocuments({})).toBe(0);
    expect(await Order.countDocuments({ status: "PLACED" })).toBe(0);
  });

  it("applies a verified capture to both ledgers and deduplicates the replay", async () => {
    const order = await seedOrder();
    await seedPendingLedger(order._id, order.userId, order.pharmacyId, order.total);
    const body = captureBody("evt_1");

    const applied = await PaymentService.handleWebhook({
      rawBody: Buffer.from(JSON.stringify(body)),
      signature: "sig",
      body,
    });
    expect(applied).toEqual({ outcome: "APPLIED", event: "payment.captured" });

    const fresh = await Order.findById(order._id);
    expect(fresh!.paymentStatus).toBe("CAPTURED");
    expect(fresh!.status).toBe("PLACED");
    const payment = await Payment.findOne({ orderId: order._id });
    expect(payment!.status).toBe("CAPTURED");
    expect(payment!.razorpayPaymentId).toBe("pay_test_1");

    // A redelivery of the same provider event must not re-apply anything.
    const replay = await PaymentService.handleWebhook({
      rawBody: Buffer.from(JSON.stringify(body)),
      signature: "sig",
      body,
    });
    expect(replay.outcome).toBe("DUPLICATE");
    const afterReplay = await Order.findById(order._id);
    expect(afterReplay!.version).toBe(2);
    expect(await V1WebhookEvent.countDocuments({})).toBe(1);
  });

  it("records an unmatched delivery instead of failing", async () => {
    const body = captureBody("evt_unmatched");

    const result = await PaymentService.handleWebhook({
      rawBody: Buffer.from(JSON.stringify(body)),
      signature: "sig",
      body,
    });

    expect(result.outcome).toBe("UNMATCHED");
    const event = await V1WebhookEvent.findOne({ event: "payment.captured" });
    expect(event!.outcome).toBe("UNMATCHED");
  });

  it("acknowledges and ignores an event it does not act on", async () => {
    const body = {
      event: "payment.dispute.created",
      id: "evt_ignored",
      payload: {
        payment: {
          entity: { id: "pay_test_9", order_id: "order_test_9", amount: 1, status: "captured" },
        },
      },
    };

    const result = await PaymentService.handleWebhook({
      rawBody: Buffer.from(JSON.stringify(body)),
      signature: "sig",
      body,
    });

    expect(result.outcome).toBe("IGNORED");
  });

  it("refuses a payload that is not a Razorpay webhook", async () => {
    await expect(
      PaymentService.handleWebhook({
        rawBody: Buffer.from("{}"),
        signature: "sig",
        body: { nonsense: true },
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("PaymentService.refundOrderIfCaptured", () => {
  async function seedCapturedOrder(total = 500) {
    const order = await seedOrder({
      userId: new mongoose.Types.ObjectId(),
      pharmacyId: new mongoose.Types.ObjectId(),
      status: "PLACED",
      paymentStatus: "CAPTURED",
      total,
    });
    await Payment.create({
      orderId: order._id,
      userId: order.userId,
      pharmacyId: order.pharmacyId,
      method: "razorpay",
      status: "CAPTURED",
      amount: total,
      refundedAmount: 0,
      refunds: [],
      razorpayOrderId: "order_test_1",
      razorpayPaymentId: "pay_test_1",
    });
    return order;
  }

  it("refunds the full captured amount once and never twice", async () => {
    const order = await seedCapturedOrder(500);

    const refunded = await refundOrderIfCaptured(order, "customer cancelled", "admin-1");
    expect(refunded!.status).toBe("REFUNDED");
    expect(refunded!.refundedAmount).toBe(500);
    expect(provider.refunds).toHaveLength(1);
    expect(provider.refunds[0]!.amountPaise).toBe(50_000);

    // Nothing remains refundable: the guard is the captured-minus-refunded amount, not a flag.
    const second = await refundOrderIfCaptured(order, "duplicate attempt", null);
    expect(second).toBeNull();
    expect(provider.refunds).toHaveLength(1);

    const audit = await AuditRecord.findOne({ action: "refund.issued" });
    expect(audit).not.toBeNull();
  });

  it("returns null when there is no captured payment to refund", async () => {
    const order = await seedOrder({
      userId: new mongoose.Types.ObjectId(),
      pharmacyId: new mongoose.Types.ObjectId(),
      status: "PLACED",
      paymentStatus: "COD_PENDING",
      paymentMethod: "cod",
    });

    expect(await refundOrderIfCaptured(order, "no payment", null)).toBeNull();
    expect(provider.refunds).toHaveLength(0);
  });
});

describe("PaymentService.reconcilePayments", () => {
  it("reports a payment captured while the order says otherwise", async () => {
    const order = await seedOrder({
      userId: new mongoose.Types.ObjectId(),
      pharmacyId: new mongoose.Types.ObjectId(),
      status: "PENDING_PAYMENT",
      paymentStatus: "PENDING",
      total: 500,
    });
    await Payment.create({
      orderId: order._id,
      userId: order.userId,
      pharmacyId: order.pharmacyId,
      method: "razorpay",
      status: "CAPTURED",
      amount: 500,
      refundedAmount: 0,
      refunds: [],
      razorpayPaymentId: "pay_test_1",
    });

    const report = await PaymentService.reconcilePayments();

    expect(report.checked).toBe(1);
    expect(report.mismatches.map((entry) => entry.type)).toContain("payment_mismatch");
  });

  it("reports an amount disagreement between the ledgers", async () => {
    const order = await seedOrder({
      userId: new mongoose.Types.ObjectId(),
      pharmacyId: new mongoose.Types.ObjectId(),
      status: "PLACED",
      paymentStatus: "CAPTURED",
      total: 500,
    });
    await Payment.create({
      orderId: order._id,
      userId: order.userId,
      pharmacyId: order.pharmacyId,
      method: "razorpay",
      status: "CAPTURED",
      amount: 400,
      refundedAmount: 0,
      refunds: [],
      razorpayPaymentId: "pay_test_1",
    });

    const report = await PaymentService.reconcilePayments();

    expect(report.mismatches.map((entry) => entry.type)).toContain("amount_mismatch");
  });

  it("is clean when both ledgers agree", async () => {
    const order = await seedOrder({
      userId: new mongoose.Types.ObjectId(),
      pharmacyId: new mongoose.Types.ObjectId(),
      status: "PLACED",
      paymentStatus: "CAPTURED",
      total: 500,
    });
    await Payment.create({
      orderId: order._id,
      userId: order.userId,
      pharmacyId: order.pharmacyId,
      method: "razorpay",
      status: "CAPTURED",
      amount: 500,
      refundedAmount: 0,
      refunds: [],
      razorpayPaymentId: "pay_test_1",
    });

    const report = await PaymentService.reconcilePayments();

    expect(report.checked).toBe(1);
    expect(report.mismatches).toEqual([]);
  });
});

describe("PaymentService — admin retry and COD ledger", () => {
  it("re-queries the provider and applies a captured answer", async () => {
    const order = await seedOrder();
    await Payment.create({
      orderId: order._id,
      userId: order.userId,
      pharmacyId: order.pharmacyId,
      method: "razorpay",
      status: "PENDING",
      amount: order.total,
      refundedAmount: 0,
      refunds: [],
      razorpayOrderId: "order_test_1",
      razorpayPaymentId: "pay_test_1",
    });

    const result = await PaymentService.syncPaymentFromProvider(order._id.toString());

    expect(result).toEqual({ applied: true, status: "CAPTURED" });
    const fresh = await Order.findById(order._id);
    expect(fresh!.paymentStatus).toBe("CAPTURED");
  });

  it("makes no change when the provider has not captured", async () => {
    provider.snapshotStatus = "authorized";
    const order = await seedOrder();
    await Payment.create({
      orderId: order._id,
      userId: order.userId,
      pharmacyId: order.pharmacyId,
      method: "razorpay",
      status: "PENDING",
      amount: order.total,
      refundedAmount: 0,
      refunds: [],
      razorpayPaymentId: "pay_test_1",
    });

    const result = await PaymentService.syncPaymentFromProvider(order._id.toString());

    expect(result).toEqual({ applied: false, status: "PENDING" });
  });

  it("mirrors a COD collection onto the ledger row", async () => {
    const order = await seedOrder({
      userId: new mongoose.Types.ObjectId(),
      pharmacyId: new mongoose.Types.ObjectId(),
      status: "DELIVERED",
      paymentMethod: "cod",
      paymentStatus: "COD_COLLECTED",
    });
    await PaymentService.ensurePaymentRecordForOrder(order);

    await PaymentService.markCodCollected(order._id.toString());

    const payment = await Payment.findOne({ orderId: order._id });
    expect(payment!.status).toBe("COD_COLLECTED");
    expect(payment!.method).toBe("cod");
  });
});
