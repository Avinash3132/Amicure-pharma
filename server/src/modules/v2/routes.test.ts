/**
 * V2-C-02: portal facade isolation.
 *
 * Token-portal × API-prefix × host is the isolation matrix. Every combination that should not
 * line up must fail, and every failure must use the shared error contract.
 */

import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import type { Portal, V2Role } from "@amicure/shared";
import { signPortalAccessToken } from "../../config/auth";
import { requestId } from "../../middleware/request-id";
import { createV2Router } from "./routes";

const USER_ID = "64b7f1c2a1d3e4f5a6b7c8d9";

function buildApp() {
  const app = express();
  app.use(requestId);
  app.use(express.json());
  app.use("/api/v2", createV2Router());
  return app;
}

function tokenFor(portal: Portal, role: V2Role): string {
  return signPortalAccessToken({ userId: USER_ID, role, portal, sessionId: "session-1" }).token;
}

afterEach(() => {
  delete process.env.PORTAL_MODE;
  delete process.env.V2_JWT_KEY_CUSTOMER;
  delete process.env.V2_JWT_KEY_PHARMACIST;
});

describe("contract descriptor", () => {
  it("is served per portal without authentication", async () => {
    const response = await request(buildApp())
      .get("/api/v2/customer/contract")
      .set("Host", "localhost:5173")
      .expect(200);

    expect(response.body.portal).toBe("customer");
    expect(response.body.apiPrefix).toBe("/api/v2/customer");
    expect(response.body.socketNamespace).toBe("/customer");
    expect(response.body.contractVersion).toBe("v2-phase2");
    // The frozen contract version stands, but the customer facade is now partially built (Phase 3).
    expect(response.body.readiness).toBe("PARTIAL");
    expect(response.body.roles).toEqual(["customer"]);
    // Only this portal's role matrix is exposed, never another portal's.
    expect(Object.keys(response.body.capabilities)).toEqual(["customer"]);
    expect(response.body.capabilities.customer).not.toContain("prescription.approve");
  });
});

describe("authentication", () => {
  it("rejects an unauthenticated /me with the shared error contract", async () => {
    const response = await request(buildApp())
      .get("/api/v2/customer/me")
      .set("Host", "localhost:5173")
      .expect(401);

    expect(response.body.error.code).toBe("UNAUTHENTICATED");
    expect(Array.isArray(response.body.error.details)).toBe(true);
    expect(response.body.error.requestId).toBeTruthy();
  });

  it("accepts a matching portal token", async () => {
    // Customer `/me` is the DB-backed profile in Phase 3, so the isolation echo is probed on a
    // portal still on the frozen contract.
    const response = await request(buildApp())
      .get("/api/v2/pharmacist/me")
      .set("Host", "localhost:5174")
      .set("Authorization", `Bearer ${tokenFor("pharmacist", "pharmacist")}`)
      .expect(200);

    expect(response.body).toMatchObject({
      portal: "pharmacist",
      userId: USER_ID,
      role: "pharmacist",
      sessionId: "session-1",
    });
  });

  it("rejects a token minted for another portal", async () => {
    const response = await request(buildApp())
      .get("/api/v2/customer/me")
      .set("Host", "localhost:5173")
      .set("Authorization", `Bearer ${tokenFor("pharmacist", "pharmacist")}`)
      .expect(401);

    expect(response.body.error.code).toBe("UNAUTHENTICATED");
  });
});

describe("isolation matrix", () => {
  it("rejects the pharmacist API prefix on the customer host", async () => {
    const response = await request(buildApp())
      .get("/api/v2/pharmacist/me")
      .set("Host", "localhost:5173")
      .set("Authorization", `Bearer ${tokenFor("customer", "customer")}`)
      .expect(403);

    expect(response.body.error.code).toBe("PORTAL_MISMATCH");
  });

  it("rejects an unmapped Host header", async () => {
    const response = await request(buildApp())
      .get("/api/v2/customer/contract")
      .set("Host", "evil.example")
      .expect(404);

    expect(response.body.error.code).toBe("NOT_FOUND");
  });

  it("does not mount the admin facade when PORTAL_MODE excludes it", async () => {
    process.env.PORTAL_MODE = "customer";
    const response = await request(buildApp())
      .get("/api/v2/admin/contract")
      .set("Host", "localhost:5176")
      .expect(404);

    expect(response.body.error.code).toBe("NOT_FOUND");
  });

  it("returns an explicit miss for an unknown route on a served portal", async () => {
    const response = await request(buildApp())
      .get("/api/v2/customer/does-not-exist")
      .set("Host", "localhost:5173")
      .expect(404);

    expect(response.body.error.code).toBe("NOT_FOUND");
  });

  it("returns an explicit miss for an unknown API prefix", async () => {
    const response = await request(buildApp())
      .get("/api/v2/nonsense/contract")
      .set("Host", "localhost:5173")
      .expect(404);

    expect(response.body.error.code).toBe("NOT_FOUND");
  });
});
