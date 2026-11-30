/**
 * V2-C-05: the `/api/v2/customer` tracking/express/urgent facade wiring.
 *
 * The services are stubbed so this suite checks only what the facade owns: authentication,
 * capability gating and request validation before the service is reached.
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
vi.mock("../orders/tracking.service", () => ({
  getDeliveryHandoverOtp: vi.fn(),
  getExpressEligibility: vi.fn(),
  getOrderTracking: vi.fn(),
  requestUrgent: vi.fn(),
}));
vi.mock("../../audit/service", () => ({ recordAudit: vi.fn() }));

import { createV2Router } from "../routes";
import {
  getOrderTracking,
  getExpressEligibility,
  requestUrgent,
} from "../orders/tracking.service";

const USER_ID = "64b7f1c2a1d3e4f5a6b7c8d9";
const ORDER_ID = "64b7f1c2a1d3e4f5a6b7c8e1";

function buildApp() {
  const app = express();
  app.use(requestId);
  app.use(express.json());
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

beforeEach(() => {
  vi.resetAllMocks();
});

describe("GET /orders/:id/tracking", () => {
  it("refuses an unauthenticated read before the service is reached", async () => {
    const response = await request(buildApp())
      .get(`/api/v2/customer/orders/${ORDER_ID}/tracking`)
      .set("Host", "localhost:5173");

    expect(response.status).toBe(401);
    expect(getOrderTracking).not.toHaveBeenCalled();
  });

  it("returns the owner-scoped tracking DTO", async () => {
    vi.mocked(getOrderTracking).mockResolvedValue({
      orderId: ORDER_ID,
      state: "OUT_FOR_DELIVERY",
      version: 3,
      deliveryState: "OUT_FOR_DELIVERY",
      timeline: [],
      lastUpdatedAt: "2026-01-01T00:00:00.000Z",
      map: { eligible: true, reason: null },
      location: null,
      etaMinutes: null,
      rider: { assigned: false },
    } as never);

    const response = await request(buildApp())
      .get(`/api/v2/customer/orders/${ORDER_ID}/tracking`)
      .set("Host", "localhost:5173")
      .set("Authorization", `Bearer ${customerToken()}`)
      .expect(200);

    expect(response.body.map.eligible).toBe(true);
    expect(getOrderTracking).toHaveBeenCalledWith(USER_ID, ORDER_ID);
  });
});

describe("GET /express/eligibility", () => {
  it("rejects a request without a pin code before the service is reached", async () => {
    const response = await request(buildApp())
      .get("/api/v2/customer/express/eligibility")
      .set("Host", "localhost:5173")
      .set("Authorization", `Bearer ${customerToken()}`)
      .expect(400);

    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(getExpressEligibility).not.toHaveBeenCalled();
  });

  it("passes the pilot pin code to the zone-scoped service", async () => {
    vi.mocked(getExpressEligibility).mockResolvedValue({
      zoneId: "560001",
      eligible: false,
      feePaise: null,
      deadlineMinutes: null,
      gates: [],
      reason: "not enabled",
    } as never);

    await request(buildApp())
      .get("/api/v2/customer/express/eligibility?pinCode=560001")
      .set("Host", "localhost:5173")
      .set("Authorization", `Bearer ${customerToken()}`)
      .expect(200);

    expect(getExpressEligibility).toHaveBeenCalledWith("560001");
  });
});

describe("POST /orders/:id/urgent", () => {
  it("rejects a request without an order version before the service is reached", async () => {
    const response = await request(buildApp())
      .post(`/api/v2/customer/orders/${ORDER_ID}/urgent`)
      .set("Host", "localhost:5173")
      .set("Authorization", `Bearer ${customerToken()}`)
      .send({ reason: "fever" })
      .expect(400);

    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(requestUrgent).not.toHaveBeenCalled();
  });

  it("hands a well-formed urgent request to the service and acknowledges it", async () => {
    vi.mocked(requestUrgent).mockResolvedValue(undefined as never);

    const response = await request(buildApp())
      .post(`/api/v2/customer/orders/${ORDER_ID}/urgent`)
      .set("Host", "localhost:5173")
      .set("Authorization", `Bearer ${customerToken()}`)
      .send({ orderVersion: 3, reason: "fever" })
      .expect(202);

    expect(response.body).toEqual({ success: true });
    expect(requestUrgent).toHaveBeenCalledWith(USER_ID, ORDER_ID, {
      orderVersion: 3,
      reason: "fever",
    });
  });
});
