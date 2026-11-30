/**
 * V2-C-06: the `/api/v2/customer` templates and DDI facade wiring.
 *
 * The services are stubbed so this suite checks only what the facade owns: authentication,
 * capability gating and request validation before the service is reached.
 */

import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DDI_FORBIDDEN_WORDS } from "@amicure/shared";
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
import { evaluateDdi } from "./ddi.service";
import {
  createTemplate,
  deleteTemplate,
  getTemplate,
  listTemplates,
  updateTemplate,
} from "./template.service";

const USER_ID = "64b7f1c2a1d3e4f5a6b7c8d9";
const TEMPLATE_ID = "64b7f1c2a1d3e4f5a6b7c8e1";
const MED_A = "64b7f1c2a1d3e4f5a6b7c8d0";
const MED_B = "64b7f1c2a1d3e4f5a6b7c8d1";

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

const validTemplate = {
  name: "Nightly",
  items: [{ medicineId: MED_A, quantity: 2, regularMedicine: false }],
  regularMedicineConsent: false,
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe("POST /templates", () => {
  it("refuses an unauthenticated create before the service is reached", async () => {
    const response = await request(buildApp())
      .post("/api/v2/customer/templates")
      .set("Host", "localhost:5173")
      .send(validTemplate);

    expect(response.status).toBe(401);
    expect(createTemplate).not.toHaveBeenCalled();
  });

  it("rejects a template above the safety cap before the service is reached", async () => {
    const items = Array.from({ length: 21 }, () => ({
      medicineId: MED_A,
      quantity: 1,
      regularMedicine: false,
    }));

    const response = await authed(buildApp(), "post", "/api/v2/customer/templates")
      .send({ ...validTemplate, items })
      .expect(400);

    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(createTemplate).not.toHaveBeenCalled();
  });

  it("stores a well-formed template", async () => {
    vi.mocked(createTemplate).mockResolvedValue({ id: TEMPLATE_ID } as never);

    const response = await authed(buildApp(), "post", "/api/v2/customer/templates")
      .send(validTemplate)
      .expect(201);

    expect(response.body.id).toBe(TEMPLATE_ID);
    expect(createTemplate).toHaveBeenCalledWith(USER_ID, validTemplate);
  });
});

describe("GET /templates", () => {
  it("returns the owner-scoped list envelope", async () => {
    vi.mocked(listTemplates).mockResolvedValue({ data: [] } as never);

    const response = await authed(buildApp(), "get", "/api/v2/customer/templates").expect(200);

    expect(response.body).toEqual({ data: [] });
    expect(listTemplates).toHaveBeenCalledWith(USER_ID);
  });

  it("answers NOT_FOUND for an id that is not an ObjectId, without calling the service", async () => {
    await authed(buildApp(), "get", "/api/v2/customer/templates/not-an-id").expect(404);
    expect(getTemplate).not.toHaveBeenCalled();
  });
});

describe("PATCH /templates/:id", () => {
  it("rejects an empty update before the service is reached", async () => {
    const response = await authed(buildApp(), "patch", `/api/v2/customer/templates/${TEMPLATE_ID}`)
      .send({})
      .expect(400);

    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(updateTemplate).not.toHaveBeenCalled();
  });

  it("applies a well-formed partial update", async () => {
    vi.mocked(updateTemplate).mockResolvedValue({ id: TEMPLATE_ID, name: "Renamed" } as never);

    await authed(buildApp(), "patch", `/api/v2/customer/templates/${TEMPLATE_ID}`)
      .send({ name: "Renamed" })
      .expect(200);

    expect(updateTemplate).toHaveBeenCalledWith(USER_ID, TEMPLATE_ID, { name: "Renamed" });
  });
});

describe("DELETE /templates/:id", () => {
  it("acknowledges deletion through the owner-scoped service", async () => {
    vi.mocked(deleteTemplate).mockResolvedValue(undefined as never);

    const response = await authed(buildApp(), "delete", `/api/v2/customer/templates/${TEMPLATE_ID}`)
      .expect(200);

    expect(response.body).toEqual({ success: true });
    expect(deleteTemplate).toHaveBeenCalledWith(USER_ID, TEMPLATE_ID);
  });
});

describe("POST /ddi/check", () => {
  it("rejects fewer than two medicines before the service is reached", async () => {
    const response = await authed(buildApp(), "post", "/api/v2/customer/ddi/check")
      .send({ medicineIds: [MED_A] })
      .expect(400);

    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(evaluateDdi).not.toHaveBeenCalled();
  });

  it("returns the evaluation and never publishes a reassuring word", async () => {
    vi.mocked(evaluateDdi).mockReturnValue({
      severity: "UNKNOWN",
      message: "Interaction coverage is incomplete. A pharmacist will verify this.",
      findings: [],
      requiresPharmacistVerification: true,
      datasetVersion: "UNCOVERED",
      licensed: false,
    } as never);

    const response = await authed(buildApp(), "post", "/api/v2/customer/ddi/check")
      .send({ medicineIds: [MED_A, MED_B] })
      .expect(200);

    expect(response.body.severity).toBe("UNKNOWN");
    expect(evaluateDdi).toHaveBeenCalledWith([MED_A, MED_B]);

    const lower = String(response.body.message).toLowerCase();
    for (const word of DDI_FORBIDDEN_WORDS) {
      expect(lower.includes(word)).toBe(false);
    }
  });
});
