/**
 * V2-C-03: the `/api/v2/customer` facade wiring.
 *
 * The services are stubbed so this suite checks only what the facade owns: authentication,
 * capability gating, request validation and the response/error envelope the terminal renders.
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
vi.mock("../../audit/service", () => ({ recordAudit: vi.fn() }));

import { createV2Router } from "../routes";
import { searchCatalog } from "./catalog.service";
import {
  createCustomerAddress,
  getCustomerProfile,
  revokeCustomerRefreshToken,
  verifyCustomerOtp,
} from "./identity.service";

const USER_ID = "64b7f1c2a1d3e4f5a6b7c8d9";

const PROFILE = {
  userId: USER_ID,
  phoneMasked: "******3210",
  name: null,
  email: null,
  createdAt: "2026-01-01T00:00:00.000Z",
};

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

function authed(app: ReturnType<typeof buildApp>, method: "get" | "post" | "patch" | "delete", path: string) {
  return request(app)
    [method](path)
    .set("Host", "localhost:5173")
    .set("Authorization", `Bearer ${customerToken()}`);
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("profile endpoints", () => {
  it("requires a bearer token on /me", async () => {
    const response = await request(buildApp()).get("/api/v2/customer/me").set("Host", "localhost:5173");

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("serves the profile for an authenticated customer", async () => {
    vi.mocked(getCustomerProfile).mockResolvedValue(PROFILE as never);

    const response = await authed(buildApp(), "get", "/api/v2/customer/me").expect(200);

    expect(response.body).toEqual(PROFILE);
    expect(getCustomerProfile).toHaveBeenCalledWith(USER_ID);
  });
});

describe("auth endpoints", () => {
  it("sets a host-only refresh cookie on OTP verification", async () => {
    vi.mocked(verifyCustomerOtp).mockResolvedValue({
      refreshToken: "refresh-token-value",
      session: { accessToken: "access", expiresInSeconds: 900, returnTo: null, profile: PROFILE },
    } as never);

    const response = await request(buildApp())
      .post("/api/v2/customer/auth/verify-otp")
      .set("Host", "localhost:5173")
      .send({ phone: "+919876543210", otp: "123456" })
      .expect(200);

    const cookie = response.headers["set-cookie"]?.[0] ?? "";
    expect(cookie).toContain("__Host-amicure_customer_rt=");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).not.toContain("Domain=");
  });

  it("maps an invalid OTP body to VALIDATION_ERROR with details", async () => {
    const response = await request(buildApp())
      .post("/api/v2/customer/auth/verify-otp")
      .set("Host", "localhost:5173")
      .send({ phone: "not-a-phone", otp: "1" })
      .expect(400);

    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(Array.isArray(response.body.error.details)).toBe(true);
    expect(verifyCustomerOtp).not.toHaveBeenCalled();
  });

  it("clears the refresh cookie on logout", async () => {
    const response = await request(buildApp())
      .post("/api/v2/customer/auth/logout")
      .set("Host", "localhost:5173")
      .expect(200);

    expect(response.body).toEqual({ success: true });
    expect(revokeCustomerRefreshToken).toHaveBeenCalled();
    expect(response.headers["set-cookie"]?.[0] ?? "").toContain("__Host-amicure_customer_rt=;");
  });
});

describe("address endpoints", () => {
  it("returns 201 when an address is created", async () => {
    vi.mocked(createCustomerAddress).mockResolvedValue({
      id: "64b7f1c2a1d3e4f5a6b7caa",
      label: "Home",
      line1: "1 Test Road",
      line2: null,
      city: "Bengaluru",
      state: "Karnataka",
      zipCode: "560001",
      isDefault: true,
    } as never);

    const response = await authed(buildApp(), "post", "/api/v2/customer/me/addresses")
      .send({
        label: "Home",
        line1: "1 Test Road",
        city: "Bengaluru",
        state: "Karnataka",
        zipCode: "560001",
      })
      .expect(201);

    expect(response.body.id).toBe("64b7f1c2a1d3e4f5a6b7caa");
    expect(createCustomerAddress).toHaveBeenCalledWith(USER_ID, expect.objectContaining({ label: "Home" }));
  });

  it("rejects a malformed address with the validation envelope", async () => {
    const response = await authed(buildApp(), "post", "/api/v2/customer/me/addresses")
      .send({ label: "", line1: "", city: "", state: "", zipCode: "abc" })
      .expect(400);

    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });
});

describe("catalog and cart endpoints", () => {
  it("serves the public medicine list without a token", async () => {
    vi.mocked(searchCatalog).mockResolvedValue({ data: [], meta: { nextCursor: null, hasMore: false, total: 0 } } as never);

    const response = await request(buildApp())
      .get("/api/v2/customer/medicines")
      .set("Host", "localhost:5173")
      .expect(200);

    expect(response.body.meta.total).toBe(0);
  });

  it("rejects a cart above the 50-item bound before reaching the service", async () => {
    const items = Array.from({ length: 51 }, () => ({
      medicineId: "64b7f1c2a1d3e4f5a6b7c8d0",
      quantity: 1,
    }));

    const response = await authed(buildApp(), "post", "/api/v2/customer/cart/validate")
      .send({ storeId: "64b7f1c2a1d3e4f5a6b7c803", items })
      .expect(400);

    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("requires authentication to validate a cart", async () => {
    const response = await request(buildApp())
      .post("/api/v2/customer/cart/validate")
      .set("Host", "localhost:5173")
      .send({ storeId: "64b7f1c2a1d3e4f5a6b7c803", items: [{ medicineId: "64b7f1c2a1d3e4f5a6b7c8d0", quantity: 1 }] });

    expect(response.status).toBe(401);
  });
});
