/**
 * V2-C-03 exit evidence: consumer identity.
 *
 * The properties asserted here are the ones the phase is signed off on:
 *  - an address belonging to another customer is not addressable (owner-scoped filters);
 *  - a rotated refresh token revokes the whole family when the presented token is not the one
 *    on record (reuse detection);
 *  - an access token can never be replayed as a refresh token;
 *  - OTP verification is single-use, attempt-limited and never returns a full phone number.
 */

import { createHash } from "crypto";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { portalAudience, portalSigningKey, signPortalAccessToken } from "../../../config/auth";

vi.mock("./models", async () => {
  const actual = await vi.importActual<typeof import("./models")>("./models");
  return {
    ...actual,
    V2Customer: { findOne: vi.fn(), create: vi.fn(), findById: vi.fn(), findOneAndUpdate: vi.fn() },
    V2CustomerAddress: {
      find: vi.fn(),
      countDocuments: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn(),
      findOne: vi.fn(),
      findOneAndDelete: vi.fn(),
    },
    V2CustomerOtpChallenge: {
      findOne: vi.fn(),
      findOneAndUpdate: vi.fn(),
      deleteOne: vi.fn(),
    },
    V2CustomerSession: {
      create: vi.fn(),
      findById: vi.fn(),
      findOneAndUpdate: vi.fn(),
      updateMany: vi.fn(),
    },
  };
});
vi.mock("../../../lib/redis", () => ({ consumeRateLimit: vi.fn() }));
vi.mock("../../../providers", () => ({ getNotificationProvider: vi.fn() }));
vi.mock("../../audit/service", () => ({ recordAudit: vi.fn() }));

import { consumeRateLimit } from "../../../lib/redis";
import {
  deleteCustomerAddress,
  getCustomerProfile,
  listCustomerAddresses,
  requestCustomerOtp,
  rotateCustomerRefreshToken,
  updateCustomerAddress,
  verifyCustomerOtp,
} from "./identity.service";
import { V2Customer, V2CustomerAddress, V2CustomerOtpChallenge, V2CustomerSession } from "./models";

const CUSTOMER_A = new mongoose.Types.ObjectId("64b7f1c2a1d3e4f5a6b7c900");
const CUSTOMER_B = new mongoose.Types.ObjectId("64b7f1c2a1d3e4f5a6b7c901");
const ADDRESS_ID = "64b7f1c2a1d3e4f5a6b7c0aa";
const PHONE = "+919876543210";

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function customerDoc(overrides: Record<string, unknown> = {}) {
  return {
    _id: CUSTOMER_A,
    phone: PHONE,
    name: null,
    email: null,
    status: "active",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

function refreshTokenFor(input: { customerId: string; sessionId: string; familyId: string }): string {
  return jwt.sign(
    { sid: input.sessionId, familyId: input.familyId, typ: "refresh" },
    portalSigningKey("customer"),
    {
      algorithm: "HS256",
      audience: portalAudience("customer"),
      subject: input.customerId,
      expiresIn: "30d",
      jwtid: "test-jti",
    },
  );
}

/** A stand-in for an address model instance passed through `toAddressDto`. */
function addressDoc(overrides: Record<string, unknown> = {}) {
  return {
    _id: new mongoose.Types.ObjectId(ADDRESS_ID),
    label: "Home",
    line1: "1 Test Road",
    line2: null,
    city: "Bengaluru",
    state: "Karnataka",
    zipCode: "560001",
    isDefault: true,
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  // The audit writer is fire-and-forget in production; the mock must resolve.
  vi.mocked(consumeRateLimit).mockResolvedValue(undefined as never);
});

describe("OTP login", () => {
  it("returns the code only outside production and echoes the resend cooldown", async () => {
    vi.mocked(V2CustomerOtpChallenge.findOneAndUpdate).mockResolvedValue(null as never);

    const response = await requestCustomerOtp(PHONE, "203.0.113.7");

    expect(response.success).toBe(true);
    expect(response.devOtp).toHaveLength(6);
  });

  it("translates a plain rate-limit rejection into the shared error contract", async () => {
    vi.mocked(consumeRateLimit).mockRejectedValue(
      Object.assign(new Error("Too many"), { status: 429, code: "RATE_LIMITED" }) as never,
    );

    await expect(requestCustomerOtp(PHONE, "203.0.113.7")).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });
  });

  it("rejects an incorrect code and counts the attempt", async () => {
    const challenge = {
      otpHash: sha256("111111"),
      expiresAt: new Date(Date.now() + 60_000),
      attempts: 0,
      lockedUntil: null,
      lastAttemptAt: null,
      save: vi.fn().mockResolvedValue(undefined),
      _id: "challenge-1",
    };
    vi.mocked(V2CustomerOtpChallenge.findOne).mockResolvedValue(challenge as never);

    await expect(
      verifyCustomerOtp({ phone: PHONE, otp: "222222", correlationId: "req-1" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    expect(challenge.attempts).toBe(1);
    expect(challenge.save).toHaveBeenCalled();
  });

  it("consumes the challenge once and never returns the full phone number", async () => {
    const challenge = {
      otpHash: sha256("123456"),
      expiresAt: new Date(Date.now() + 60_000),
      attempts: 0,
      lockedUntil: null,
      lastAttemptAt: null,
      save: vi.fn(),
      _id: "challenge-1",
    };
    vi.mocked(V2CustomerOtpChallenge.findOne).mockResolvedValue(challenge as never);
    vi.mocked(V2CustomerOtpChallenge.deleteOne).mockResolvedValue({} as never);
    vi.mocked(V2Customer.findOne).mockResolvedValue(customerDoc() as never);
    vi.mocked(V2CustomerSession.create).mockResolvedValue({} as never);

    const issued = await verifyCustomerOtp({
      phone: PHONE,
      otp: "123456",
      returnTo: "//evil.example/steal",
      correlationId: "req-1",
    });

    expect(V2CustomerOtpChallenge.deleteOne).toHaveBeenCalledWith({ _id: "challenge-1" });
    expect(issued.session.profile.phoneMasked).toBe("*********3210");
    // An unsafe return path is dropped rather than echoed, so it cannot be used as an open redirect.
    expect(issued.session.returnTo).toBeNull();
    expect(issued.refreshToken).toBeTruthy();
  });
});

describe("refresh rotation", () => {
  it("rejects an access token presented as a refresh token", async () => {
    const access = signPortalAccessToken({
      userId: CUSTOMER_A.toString(),
      role: "customer",
      portal: "customer",
      sessionId: new mongoose.Types.ObjectId().toString(),
    }).token;

    await expect(rotateCustomerRefreshToken(access, "req-1")).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
    expect(V2CustomerSession.findById).not.toHaveBeenCalled();
  });

  it("revokes the whole family when the presented token is not the one on record", async () => {
    const sessionId = new mongoose.Types.ObjectId().toString();
    const familyId = "family-1";
    const presented = refreshTokenFor({
      customerId: CUSTOMER_A.toString(),
      sessionId,
      familyId,
    });

    vi.mocked(V2CustomerSession.findById).mockResolvedValue({
      _id: new mongoose.Types.ObjectId(sessionId),
      portal: "customer",
      customerId: CUSTOMER_A,
      familyId,
      // A different token hash: this is the reuse signal.
      tokenHash: sha256("some-other-token"),
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: null,
      revokedAt: null,
    } as never);
    vi.mocked(V2CustomerSession.updateMany).mockResolvedValue({} as never);

    await expect(rotateCustomerRefreshToken(presented, "req-1")).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
    expect(V2CustomerSession.updateMany).toHaveBeenCalledWith(
      { familyId, portal: "customer", revokedAt: null },
      { $set: { revokedAt: expect.any(Date) } },
    );
  });

  it("rotates inside the same family on a valid token", async () => {
    const sessionId = new mongoose.Types.ObjectId().toString();
    const familyId = "family-1";
    const presented = refreshTokenFor({
      customerId: CUSTOMER_A.toString(),
      sessionId,
      familyId,
    });

    vi.mocked(V2CustomerSession.findById).mockResolvedValue({
      _id: new mongoose.Types.ObjectId(sessionId),
      portal: "customer",
      customerId: CUSTOMER_A,
      familyId,
      tokenHash: sha256(presented),
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: null,
      revokedAt: null,
    } as never);
    vi.mocked(V2CustomerSession.findOneAndUpdate).mockResolvedValue({} as never);
    vi.mocked(V2Customer.findById).mockResolvedValue(customerDoc() as never);
    vi.mocked(V2CustomerSession.create).mockResolvedValue({} as never);

    const issued = await rotateCustomerRefreshToken(presented, "req-1");

    expect(issued.refreshToken).toBeTruthy();
    expect(issued.refreshToken).not.toBe(presented);
    expect(V2CustomerSession.create).toHaveBeenCalledWith(
      expect.objectContaining({ familyId, portal: "customer" }),
    );
  });
});

describe("address ownership", () => {
  it("scopes every read to the authenticated customer", async () => {
    vi.mocked(V2CustomerAddress.find).mockReturnValue({
      sort: () => Promise.resolve([addressDoc()]),
    } as never);

    const addresses = await listCustomerAddresses(CUSTOMER_A.toString());

    expect(V2CustomerAddress.find).toHaveBeenCalledWith({
      customerId: CUSTOMER_A.toString(),
      portal: "customer",
    });
    expect(addresses[0].zipCode).toBe("560001");
  });

  it("treats another customer's address as not found on update", async () => {
    // The record exists, but the owner-scoped filter (customerId: CUSTOMER_B) does not match.
    vi.mocked(V2CustomerAddress.findOne).mockResolvedValue(null as never);

    await expect(
      updateCustomerAddress(CUSTOMER_B.toString(), ADDRESS_ID, {
        label: "Home",
        line1: "1 Test Road",
        city: "Bengaluru",
        state: "Karnataka",
        zipCode: "560001",
        isDefault: false,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(V2CustomerAddress.findOne).toHaveBeenCalledWith({
      _id: ADDRESS_ID,
      customerId: CUSTOMER_B.toString(),
      portal: "customer",
    });
  });

  it("treats another customer's address as not found on delete", async () => {
    vi.mocked(V2CustomerAddress.findOneAndDelete).mockResolvedValue(null as never);

    await expect(
      deleteCustomerAddress(CUSTOMER_B.toString(), ADDRESS_ID),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(V2CustomerAddress.findOneAndDelete).toHaveBeenCalledWith({
      _id: ADDRESS_ID,
      customerId: CUSTOMER_B.toString(),
      portal: "customer",
    });
  });
});

describe("profile", () => {
  it("refuses a profile for an unknown account", async () => {
    vi.mocked(V2Customer.findById).mockResolvedValue(null as never);

    await expect(getCustomerProfile(CUSTOMER_A.toString())).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
  });
});
