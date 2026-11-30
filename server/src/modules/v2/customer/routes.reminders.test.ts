/**
 * V2-C-07: the `/api/v2/customer` reminder, consent and device facade wiring.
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
vi.mock("./template.service", () => ({
  createTemplate: vi.fn(),
  deleteTemplate: vi.fn(),
  getTemplate: vi.fn(),
  listTemplates: vi.fn(),
  updateTemplate: vi.fn(),
}));
vi.mock("./ddi.service", () => ({ evaluateDdi: vi.fn() }));
vi.mock("./reminder.service", () => ({
  createReminder: vi.fn(),
  deleteReminder: vi.fn(),
  getReminder: vi.fn(),
  listReminders: vi.fn(),
  updateReminder: vi.fn(),
}));
vi.mock("./consent.service", () => ({
  listConsents: vi.fn(),
  upsertConsent: vi.fn(),
}));
vi.mock("./device.service", () => ({ registerDevice: vi.fn() }));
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
import { registerDevice } from "./device.service";
import { listConsents, upsertConsent } from "./consent.service";
import { createReminder, deleteReminder, getReminder, listReminders, updateReminder } from "./reminder.service";

const USER_ID = "64b7f1c2a1d3e4f5a6b7c8d9";
const REMINDER_ID = "64b7f1c2a1d3e4f5a6b7c8e1";
const CONSENT_ID = "64b7f1c2a1d3e4f5a6b7c8f1";
const MED_A = "64b7f1c2a1d3e4f5a6b7c8d0";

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

function authed(app: express.Express, method: "get" | "post" | "patch" | "delete", path: string) {
  return request(app)[method](path)
    .set("Host", "localhost:5173")
    .set("Authorization", `Bearer ${customerToken()}`);
}

const validReminder = {
  medicineId: MED_A,
  label: "Blood pressure",
  schedule: { type: "daily", times: ["09:00"], startDate: "2030-01-01T00:00:00.000Z" },
  consentId: CONSENT_ID,
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe("POST /reminders", () => {
  it("refuses an unauthenticated create before the service is reached", async () => {
    const response = await request(buildApp())
      .post("/api/v2/customer/reminders")
      .set("Host", "localhost:5173")
      .send(validReminder);

    expect(response.status).toBe(401);
    expect(createReminder).not.toHaveBeenCalled();
  });

  it("rejects a schedule with no times before the service is reached", async () => {
    const response = await authed(buildApp(), "post", "/api/v2/customer/reminders")
      .send({ ...validReminder, schedule: { ...validReminder.schedule, times: [] } })
      .expect(400);

    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(createReminder).not.toHaveBeenCalled();
  });

  it("stores a well-formed reminder", async () => {
    vi.mocked(createReminder).mockResolvedValue({ id: REMINDER_ID } as never);

    const response = await authed(buildApp(), "post", "/api/v2/customer/reminders")
      .send(validReminder)
      .expect(201);

    expect(response.body.id).toBe(REMINDER_ID);
    expect(createReminder).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({ medicineId: MED_A, consentId: CONSENT_ID }),
    );
  });
});

describe("GET /reminders", () => {
  it("returns the owner-scoped list envelope", async () => {
    vi.mocked(listReminders).mockResolvedValue({ data: [] } as never);

    const response = await authed(buildApp(), "get", "/api/v2/customer/reminders").expect(200);

    expect(response.body).toEqual({ data: [] });
    expect(listReminders).toHaveBeenCalledWith(USER_ID);
  });

  it("answers NOT_FOUND for an id that is not an ObjectId, without calling the service", async () => {
    await authed(buildApp(), "get", "/api/v2/customer/reminders/not-an-id").expect(404);
    expect(getReminder).not.toHaveBeenCalled();
  });
});

describe("PATCH /reminders/:id", () => {
  it("rejects an empty update before the service is reached", async () => {
    const response = await authed(buildApp(), "patch", `/api/v2/customer/reminders/${REMINDER_ID}`)
      .send({})
      .expect(400);

    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(updateReminder).not.toHaveBeenCalled();
  });

  it("applies a well-formed partial update", async () => {
    vi.mocked(updateReminder).mockResolvedValue({ id: REMINDER_ID, paused: true } as never);

    await authed(buildApp(), "patch", `/api/v2/customer/reminders/${REMINDER_ID}`)
      .send({ paused: true })
      .expect(200);

    expect(updateReminder).toHaveBeenCalledWith(USER_ID, REMINDER_ID, { paused: true });
  });
});

describe("DELETE /reminders/:id", () => {
  it("acknowledges deletion through the owner-scoped service", async () => {
    vi.mocked(deleteReminder).mockResolvedValue(undefined as never);

    const response = await authed(buildApp(), "delete", `/api/v2/customer/reminders/${REMINDER_ID}`)
      .expect(200);

    expect(response.body).toEqual({ success: true });
    expect(deleteReminder).toHaveBeenCalledWith(USER_ID, REMINDER_ID);
  });
});

describe("POST /consents", () => {
  it("rejects an unknown purpose before the service is reached", async () => {
    const response = await authed(buildApp(), "post", "/api/v2/customer/consents")
      .send({ purpose: "not_a_purpose", granted: true, consentTextVersion: "v1" })
      .expect(400);

    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(upsertConsent).not.toHaveBeenCalled();
  });

  it("records a well-formed consent", async () => {
    vi.mocked(upsertConsent).mockResolvedValue({ id: CONSENT_ID } as never);

    await authed(buildApp(), "post", "/api/v2/customer/consents")
      .send({ purpose: "reminders_push", granted: true, consentTextVersion: "v1" })
      .expect(200);

    expect(upsertConsent).toHaveBeenCalledWith(USER_ID, {
      purpose: "reminders_push",
      granted: true,
      consentTextVersion: "v1",
    });
  });
});

describe("GET /consents", () => {
  it("returns the customer's consent envelope", async () => {
    vi.mocked(listConsents).mockResolvedValue({ data: [] } as never);

    const response = await authed(buildApp(), "get", "/api/v2/customer/consents").expect(200);

    expect(response.body).toEqual({ data: [] });
    expect(listConsents).toHaveBeenCalledWith(USER_ID);
  });
});

describe("POST /devices", () => {
  it("rejects a token below the minimum length before the service is reached", async () => {
    const response = await authed(buildApp(), "post", "/api/v2/customer/devices")
      .send({ token: "short", platform: "web" })
      .expect(400);

    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(registerDevice).not.toHaveBeenCalled();
  });

  it("registers a well-formed device token", async () => {
    vi.mocked(registerDevice).mockResolvedValue({ success: true } as never);

    await authed(buildApp(), "post", "/api/v2/customer/devices")
      .send({ token: "fcm-token-abcdefghij", platform: "web" })
      .expect(201);

    expect(registerDevice).toHaveBeenCalledWith(USER_ID, {
      token: "fcm-token-abcdefghij",
      platform: "web",
    });
  });
});
