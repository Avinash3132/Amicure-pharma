/**
 * V2-C-02: per-portal token authority.
 *
 * Pins the isolation contract: separate audiences, a portal claim that must agree with the
 * verifying facade, role-to-portal membership, and the shorter privileged TTL.
 */

import jwt from "jsonwebtoken";
import { afterEach, describe, expect, it } from "vitest";
import { ACCESS_TOKEN_TTL_SECONDS, PortalError } from "@amicure/shared";
import {
  portalAudience,
  portalKeyId,
  portalSigningKey,
  signPortalAccessToken,
  verifyPortalAccessToken,
} from "./auth";

afterEach(() => {
  delete process.env.V2_JWT_KEY_CUSTOMER;
  delete process.env.V2_JWT_KEY_PHARMACIST;
  delete process.env.V2_JWT_KEY_RIDER;
  delete process.env.V2_JWT_KEY_ADMIN;
  delete process.env.NODE_ENV;
});

describe("portal audiences and TTLs", () => {
  it("gives every portal its own audience", () => {
    const audiences = new Set(
      (["customer", "pharmacist", "rider", "admin"] as const).map(portalAudience),
    );
    expect(audiences.size).toBe(4);
  });

  it("uses the shorter privileged TTL for admin and 15 minutes elsewhere", () => {
    expect(ACCESS_TOKEN_TTL_SECONDS.admin).toBe(600);
    expect(ACCESS_TOKEN_TTL_SECONDS.customer).toBe(900);
    expect(ACCESS_TOKEN_TTL_SECONDS.pharmacist).toBe(900);
    expect(ACCESS_TOKEN_TTL_SECONDS.rider).toBe(900);
  });
});

describe("signPortalAccessToken", () => {
  it("signs and verifies a round trip per portal", () => {
    for (const portal of ["customer", "pharmacist", "rider", "admin"] as const) {
      const role = portal === "pharmacist" ? "pharmacist" : portal === "admin" ? "admin" : portal;
      const { token, expiresInSeconds, kid } = signPortalAccessToken({
        userId: "64b7f1c2a1d3e4f5a6b7c8d9",
        role,
        portal,
        sessionId: "session-1",
      });

      expect(expiresInSeconds).toBe(ACCESS_TOKEN_TTL_SECONDS[portal]);
      expect(kid).toBe(portalKeyId(portal));

      const claims = verifyPortalAccessToken(token, portal);
      expect(claims.portal).toBe(portal);
      expect(claims.role).toBe(role);
      expect(claims.sub).toBe("64b7f1c2a1d3e4f5a6b7c8d9");
      expect(claims.sessionId).toBe("session-1");
    }
  });

  it("refuses to mint a token whose role does not belong to the portal", () => {
    expect(() =>
      signPortalAccessToken({
        userId: "64b7f1c2a1d3e4f5a6b7c8d9",
        role: "pharmacist",
        portal: "rider",
        sessionId: "session-1",
      }),
    ).toThrowError(PortalError);
  });
});

describe("verifyPortalAccessToken", () => {
  it("rejects a token minted for a different portal", () => {
    const { token } = signPortalAccessToken({
      userId: "64b7f1c2a1d3e4f5a6b7c8d9",
      role: "customer",
      portal: "customer",
      sessionId: "session-1",
    });

    expect(() => verifyPortalAccessToken(token, "pharmacist")).toThrowError(
      /invalid or expired/,
    );
  });

  it("reports PORTAL_MISMATCH when a valid signature carries the wrong portal claim", () => {
    // Defence in depth: a key-reuse misconfiguration could produce a token that verifies but
    // claims another portal. The claim check must catch that rather than trusting the signature.
    const token = jwt.sign(
      {
        sub: "64b7f1c2a1d3e4f5a6b7c8d9",
        role: "rider",
        portal: "customer",
        sid: "session-1",
      },
      portalSigningKey("rider"),
      {
        algorithm: "HS256",
        issuer: "amicure-pharma",
        audience: portalAudience("rider"),
        expiresIn: 60,
      },
    );

    try {
      verifyPortalAccessToken(token, "rider");
      expect.unreachable("expected PORTAL_MISMATCH");
    } catch (error) {
      expect(error).toBeInstanceOf(PortalError);
      expect((error as PortalError).code).toBe("PORTAL_MISMATCH");
    }
  });

  it("rejects an expired token", () => {
    const token = jwt.sign(
      { sub: "64b7f1c2a1d3e4f5a6b7c8d9", role: "customer", portal: "customer", sid: "s" },
      portalSigningKey("customer"),
      {
        algorithm: "HS256",
        issuer: "amicure-pharma",
        audience: portalAudience("customer"),
        expiresIn: -10,
      },
    );

    expect(() => verifyPortalAccessToken(token, "customer")).toThrowError(
      /invalid or expired/,
    );
  });

  it("requires a configured key in production", () => {
    process.env.NODE_ENV = "production";
    expect(() => portalSigningKey("customer")).toThrowError(/V2_JWT_KEY_CUSTOMER/);
  });
});
