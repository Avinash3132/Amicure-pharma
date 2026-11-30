/**
 * V2-C-04 exit evidence: the payment core.
 *
 * The properties this phase is signed off on:
 *  - a webhook with a bad signature changes nothing;
 *  - a repeated delivery is deduplicated by its own identity, not by luck;
 *  - funds captured for an order that had already expired are recorded as owed, never kept;
 *  - an online order leaves the payment gate only once money is really captured;
 *  - refunds can never exceed the capture.
 */

import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyWebhookSignature: vi.fn(),
  createIntent: vi.fn(),
  refund: vi.fn(),
}));

const models = vi.hoisted(() => ({
  orderFindById: vi.fn(),
  orderFindOne: vi.fn(),
  orderUpdateOne: vi.fn(),
  paymentFindOne: vi.fn(),
  paymentCreate: vi.fn(),
  paymentUpdateOne: vi.fn(),
  webhookCreate: vi.fn(),
  webhookUpdateOne: vi.fn(),
}));

vi.mock("../../../providers", () => ({
  getPaymentProvider: () => ({
    verifyWebhookSignature: mocks.verifyWebhookSignature,
    createIntent: mocks.createIntent,
    refund: mocks.refund,
  }),
}));

vi.mock("./models", () => ({
  V2Order: {
    findOne: models.orderFindOne,
    findById: models.orderFindById,
    updateOne: models.orderUpdateOne,
  },
  V2Payment: {
    findOne: models.paymentFindOne,
    create: models.paymentCreate,
    updateOne: models.paymentUpdateOne,
  },
  V2WebhookEvent: {
    create: models.webhookCreate,
    updateOne: models.webhookUpdateOne,
  },
}));

vi.mock("../../audit/service", () => ({ recordAudit: vi.fn() }));

import { recordAudit } from "../../audit/service";
import {
  handleRazorpayWebhook,
  issueRefund,
  refundablePaise,
} from "./payment.service";

const ORDER_ID = new mongoose.Types.ObjectId("64b7f1c2a1d3e4f5a6b7c8e1");
const PAYMENT_ID = new mongoose.Types.ObjectId("64b7f1c2a1d3e4f5a6b7c8e2");
const CUSTOMER_ID = new mongoose.Types.ObjectId("64b7f1c2a1d3e4f5a6b7c8d9");

function payment(overrides: Record<string, unknown> = {}) {
  return {
    _id: PAYMENT_ID,
    orderId: ORDER_ID,
    customerId: CUSTOMER_ID,
    method: "razorpay",
    state: "PENDING",
    amountPaise: 4500,
    capturedPaise: 0,
    refundedPaise: 0,
    providerOrderId: "order_rzp_1",
    providerPaymentId: null,
    refunds: [],
    ...overrides,
  };
}

function order(overrides: Record<string, unknown> = {}) {
  return {
    _id: ORDER_ID,
    customerId: CUSTOMER_ID,
    state: "PENDING_PAYMENT",
    paymentState: "PENDING",
    totals: { payablePaise: 4500 },
    ...overrides,
  };
}

function capturedBody(amountPaise = 4500) {
  return {
    event: "payment.captured",
    id: "evt_capture_1",
    payload: {
      payment: {
        entity: { id: "pay_1", order_id: "order_rzp_1", amount: amountPaise, status: "captured" },
      },
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.verifyWebhookSignature.mockReturnValue(true);
  models.webhookCreate.mockResolvedValue({});
  models.webhookUpdateOne.mockResolvedValue({ modifiedCount: 1 });
  models.paymentUpdateOne.mockResolvedValue({ modifiedCount: 1 });
  models.orderUpdateOne.mockResolvedValue({ modifiedCount: 1 });
});

describe("handleRazorpayWebhook", () => {
  it("rejects an invalid signature before anything is recorded", async () => {
    mocks.verifyWebhookSignature.mockReturnValue(false);

    await expect(
      handleRazorpayWebhook({
        rawBody: Buffer.from("{}"),
        signature: "bad",
        body: capturedBody(),
        correlationId: "req-1",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(models.webhookCreate).not.toHaveBeenCalled();
    expect(models.orderUpdateOne).not.toHaveBeenCalled();
  });

  it("treats a repeated delivery as a duplicate and touches no order", async () => {
    models.webhookCreate.mockRejectedValue(Object.assign(new Error("dup"), { code: 11000 }));

    const outcome = await handleRazorpayWebhook({
      rawBody: Buffer.from("{}"),
      signature: "ok",
      body: capturedBody(),
      correlationId: "req-1",
    });

    expect(outcome.outcome).toBe("DUPLICATE");
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "payment.webhook_duplicate" }),
    );
    expect(models.orderUpdateOne).not.toHaveBeenCalled();
  });

  it("acknowledges an unhandled event without acting on it", async () => {
    const outcome = await handleRazorpayWebhook({
      rawBody: Buffer.from("{}"),
      signature: "ok",
      body: { event: "payment.disputed", id: "evt_x", payload: {} },
      correlationId: "req-1",
    });

    expect(outcome.outcome).toBe("IGNORED");
    expect(models.paymentUpdateOne).not.toHaveBeenCalled();
  });

  it("records money captured after expiry as owed instead of keeping it", async () => {
    models.paymentFindOne.mockResolvedValue(payment());
    models.orderFindById.mockResolvedValue(order({ state: "EXPIRED" }));

    const outcome = await handleRazorpayWebhook({
      rawBody: Buffer.from("{}"),
      signature: "ok",
      body: capturedBody(4500),
      correlationId: "req-1",
    });

    expect(outcome.outcome).toBe("APPLIED");
    expect(models.orderUpdateOne).toHaveBeenCalledWith(
      { _id: ORDER_ID },
      { $inc: { refundDuePaise: 4500 } },
    );
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "payment.captured_after_expiry", meta: { amountPaise: 4500 } }),
    );
    // The order state itself is untouched: it is not revived.
    expect(models.orderUpdateOne).not.toHaveBeenCalledWith(
      { _id: ORDER_ID },
      expect.objectContaining({ $set: expect.objectContaining({ state: "PLACED" }) }),
    );
  });

  it("moves an awaiting online order to PLACED only when the capture arrives", async () => {
    models.paymentFindOne.mockResolvedValue(payment());
    models.orderFindById.mockResolvedValue(order({ state: "PENDING_PAYMENT" }));

    const outcome = await handleRazorpayWebhook({
      rawBody: Buffer.from("{}"),
      signature: "ok",
      body: capturedBody(4500),
      correlationId: "req-1",
    });

    expect(outcome.outcome).toBe("APPLIED");
    expect(models.orderUpdateOne).toHaveBeenCalledWith(
      { _id: ORDER_ID },
      { $set: { paymentState: "CAPTURED", state: "PLACED", holdExpiresAt: null } },
    );
  });

  it("keeps the order awaiting payment after a failed payment", async () => {
    models.paymentFindOne.mockResolvedValue(payment());
    models.orderFindById.mockResolvedValue(order({ state: "PENDING_PAYMENT" }));

    const outcome = await handleRazorpayWebhook({
      rawBody: Buffer.from("{}"),
      signature: "ok",
      body: {
        event: "payment.failed",
        id: "evt_fail_1",
        payload: { payment: { entity: { id: "pay_1", order_id: "order_rzp_1", amount: 4500, status: "failed" } } },
      },
      correlationId: "req-1",
    });

    expect(outcome.outcome).toBe("APPLIED");
    expect(models.paymentUpdateOne).toHaveBeenCalledWith(
      { _id: PAYMENT_ID },
      expect.objectContaining({ $set: expect.objectContaining({ state: "FAILED" }) }),
    );
    expect(models.orderUpdateOne).toHaveBeenCalledWith({ _id: ORDER_ID }, { $set: { paymentState: "FAILED" } });
    expect(models.orderUpdateOne).not.toHaveBeenCalledWith(
      { _id: ORDER_ID },
      expect.objectContaining({ $set: expect.objectContaining({ state: "PLACED" }) }),
    );
  });
});

describe("refund arithmetic", () => {
  it("reports only the still-refundable remainder", () => {
    expect(refundablePaise(payment({ capturedPaise: 4500, refundedPaise: 1000 }) as never)).toBe(3500);
    expect(refundablePaise(payment({ capturedPaise: 4500, refundedPaise: 4500 }) as never)).toBe(0);
  });

  it("refuses a refund that would exceed the capture", async () => {
    await expect(
      issueRefund({
        order: order() as never,
        payment: payment({ capturedPaise: 4500, refundedPaise: 4000, providerPaymentId: "pay_1" }) as never,
        amountPaise: 1000,
        reason: "cancel",
        correlationId: "req-1",
      }),
    ).rejects.toMatchObject({ code: "REFUND_EXCEEDS_CAPTURE" });

    expect(mocks.refund).not.toHaveBeenCalled();
  });

  it("refuses to refund a payment that was never captured", async () => {
    await expect(
      issueRefund({
        order: order() as never,
        payment: payment({ capturedPaise: 500, providerPaymentId: null }) as never,
        amountPaise: 500,
        reason: "cancel",
        correlationId: "req-1",
      }),
    ).rejects.toMatchObject({ code: "PAYMENT_NOT_CAPTURED" });

    expect(mocks.refund).not.toHaveBeenCalled();
  });

  it("records the refund and derives PARTIALLY_REFUNDED versus REFUNDED", async () => {
    mocks.refund.mockResolvedValue({ providerRefundId: "rfnd_1", status: "processed" });
    const base = payment({ capturedPaise: 4500, refundedPaise: 0, providerPaymentId: "pay_1" });
    models.paymentFindOne.mockResolvedValue({ ...base, refundedPaise: 2000 });

    await issueRefund({
      order: order() as never,
      payment: base as never,
      amountPaise: 2000,
      reason: "partial_consent",
      correlationId: "req-1",
    });

    expect(models.paymentUpdateOne).toHaveBeenCalledWith(
      { _id: PAYMENT_ID },
      expect.objectContaining({ $set: expect.objectContaining({ refundedPaise: 2000, state: "PARTIALLY_REFUNDED" }) }),
    );
  });
});
