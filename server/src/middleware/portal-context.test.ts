/**
 * V2-C-02: portal ingress resolution.
 *
 * The portal is derived from the trusted Host header only. Forwarded headers are client
 * controllable unless a trusted proxy rewrote them, so trusting them would let any caller claim
 * the admin portal.
 */

import type { NextFunction, Request, Response } from "express";
import { afterEach, describe, expect, it } from "vitest";
import { PortalError } from "@amicure/shared";
import { portalContext } from "./portal-context";

function makeRequest(headers: Record<string, string | undefined>): Request {
  return { headers } as unknown as Request;
}

function run(req: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    portalContext(req, {} as Response, ((error?: unknown) =>
      error ? reject(error) : resolve()) as NextFunction);
  });
}

afterEach(() => {
  delete process.env.PORTAL_MODE;
  delete process.env.PORTAL_HOST_MAP;
  delete process.env.NODE_ENV;
});

describe("portalContext", () => {
  it("resolves every documented development host", async () => {
    const cases: Array<[string, string]> = [
      ["localhost:5173", "customer"],
      ["localhost:5174", "pharmacist"],
      ["localhost:5175", "rider"],
      ["localhost:5176", "admin"],
    ];

    for (const [host, portal] of cases) {
      const req = makeRequest({ host });
      await run(req);
      expect(req.portal).toBe(portal);
    }
  });

  it("ignores X-Forwarded-Host", async () => {
    const req = makeRequest({ host: "localhost:5173", "x-forwarded-host": "admin.internal" });
    await run(req);
    expect(req.portal).toBe("customer");
  });

  it("rejects an unmapped host", async () => {
    await expect(run(makeRequest({ host: "evil.example" }))).rejects.toBeInstanceOf(PortalError);
  });

  it("rejects a missing Host header", async () => {
    await expect(run(makeRequest({}))).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rejects a portal outside PORTAL_MODE", async () => {
    process.env.PORTAL_MODE = "customer";
    await expect(run(makeRequest({ host: "localhost:5176" }))).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("honours an explicit PORTAL_HOST_MAP", async () => {
    process.env.PORTAL_HOST_MAP = JSON.stringify({ "shop.amicure.test": "pharmacist" });
    const req = makeRequest({ host: "shop.amicure.test" });
    await run(req);
    expect(req.portal).toBe("pharmacist");
  });
});
