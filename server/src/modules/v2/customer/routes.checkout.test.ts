/**
 * V2-C-04: the `/api/v2/customer` checkout/payment facade wiring.
 *
 * The order services are stubbed so this suite checks only what the facade owns: the idempotency
 * header requirement, capability gating, and the raw-body webhook hop.
 */

import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signPortalAccessToken } from "../../../config/auth";
import { requestId } from "../../../middleware/request-id";

vi.mock("./identity.service", () => ({
  createCustomerAddress: vi.fn(),
  deleteCustomerAddress: vi.fn(),
  getCustomerProfile: vi.fn(),
  listCustomerAddresses: vi.fn(),
  requestCustomerOtp: vi.fn(),
  revokeCustomerRefreshToken: vi.fn(),
  rotateCustomerRefreshToken: vi.fn(),
  updateCustomerAddress: vi.fn(),
  updateCustomerProfile: vi.fn(),
  verifyCustomerOtp: vi.fn(),
}));
vi.mock("./catalog.service", () => ({
  findServiceableStores: vi.fn(),
  getMedicineDetail: vi.fn(),
  searchCatalog: vi.fn(),
  validateCart: vi.fn(),
}));
vi.mock("../orders/order.service", () => ({
  cancelOrder: vi.fn(),
  confirmReroute: vi.fn(),
  consentPartial: vi.fn(),
  createOrder: vi.fn(),
  getOrderDetail: vi.fn(),
  listOrders: vi.fn(),
}));
vi.mock("../orders/payment.service", () => ({
  createPaymentIntent: vi.fn(),
  getPaymentStatus: vi.fn(),
  handleRazorpayWebhook: vi.fn(),
}));
vi.mock("../orders/prescription.service", () => ({
  getPrescriptionStatus: vi.fn(),
  uploadPrescription: vi.fn(),
}));
vi.mock("../../audit/service", () => ({ recordAudit: vi.fn() }));

import { createV2Router } from "../routes";
import { createOrder, listOrders } from "../orders/order.service";
import { handleRazorpayWebhook } from "../orders/payment.service";

const USER_ID = "64b7f1c2a1d3e4f5a6b7c8d9";
const STORE_ID = "64b7f1c2a1d3e4f5a6b7c803";
const ADDRESS_ID = "64b7f1c2a1d3e4f5a6b7c804";
const MED_A = "64b7f1c2a1d3e4f5a6b7c8d0";

function buildApp() {
  const app = express();
  app.use(requestId);
  app.use(
    express.json({
      // Mirrors index.ts: the raw bytes are kept for webhook signature verification.
      verify: (req: any, _res, buf) => {
        req.rawBody = buf;
      },
    }),
  );
  app.use(cookieParser());
  app.use("/api/v2", createV2Router());
  return app;
}

function customerToken(): string {
  return signPortalAccessToken({
    userId: USER_ID,
    role: "customer",
    portal: "customer",
    sessionId: "session-1",
  }).token;
}

const ORDER_BODY = {
  storeId: STORE_ID,
  addressId: ADDRESS_ID,
  paymentMethod: "cod",
  items: [{ medicineId: MED_A, quantity: 1 }],
  cartVersion: 1,
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe("POST /orders", () => {
  it("requires an Idempotency-Key before the order service is reached", async () => {
    const response = await request(buildApp())
      .post("/api/v2/customer/orders")
      .set("Host", "localhost:5173")
      .set("Authorization", `Bearer ${customerToken()}`)
      .send(ORDER_BODY)
      .expect(400);

    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(createOrder).not.toHaveBeenCalled();
  });

  it("passes the header through and returns the created order", async () => {
    vi.mocked(createOrder).mockResolvedValue({
      replayed: false,
      statusCode: 201,
      body: { id: "order-1", state: "PENDING_PAYMENT" },
    } as never);

    const response = await request(buildApp())
      .post("/api/v2/customer/orders")
      .set("Host", "localhost:5173")
      .set("Authorization", `Bearer ${customerToken()}`)
      .set("Idempotency-Key", "client-key-0001")
      .send(ORDER_BODY)
      .expect(201);

    expect(response.body.id).toBe("order-1");
    expect(createOrder).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({ storeId: STORE_ID, cartVersion: 1 }),
      expect.objectContaining({ idempotencyKey: "client-key-0001" }),
    );
  });

  it("rejects a body above the 50-item bound before the service is reached", async () => {
    const items = Array.from({ length: 51 }, () => ({ medicineId: MED_A, quantity: 1 }));

    const response = await request(buildApp())
      .post("/api/v2/customer/orders")
      .set("Host", "localhost:5173")
      .set("Authorization", `Bearer ${customerToken()}`)
      .set("Idempotency-Key", "client-key-0001")
      .send({ ...ORDER_BODY, items })
      .expect(400);

    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(createOrder).not.toHaveBeenCalled();
  });
});

describe("GET /orders", () => {
  it("refuses an unauthenticated list", async () => {
    const response = await request(buildApp())
      .get("/api/v2/customer/orders")
      .set("Host", "localhost:5173");

    expect(response.status).toBe(401);
    expect(listOrders).not.toHaveBeenCalled();
  });
});

describe("POST /webhooks/razorpay", () => {
  it("is unauthenticated and hands the raw body to the verifier", async () => {
    vi.mocked(handleRazorpayWebhook).mockResolvedValue({ outcome: "APPLIED", event: "payment.captured" } as never);

    const payload = { event: "payment.captured", id: "evt_1", payload: {} };
    const response = await request(buildApp())
      .post("/api/v2/customer/webhooks/razorpay")
      .set("Host", "localhost:5173")
      .set("x-razorpay-signature", "signature-value")
      .send(payload)
      .expect(200);

    expect(response.body).toEqual({ received: true, outcome: "APPLIED" });
    const call = vi.mocked(handleRazorpayWebhook).mock.calls[0][0];
    expect(Buffer.isBuffer(call.rawBody)).toBe(true);
    expect(call.signature).toBe("signature-value");
  });
});
