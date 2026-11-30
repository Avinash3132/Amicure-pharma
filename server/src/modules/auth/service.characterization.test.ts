/**
 * V2-C-01: characterization tests for the V1 refresh-session path.
 *
 * Pins refresh-token reuse detection and family revocation as implemented at commit
 * b375353, plus the access-token TTL contract (15 minutes for public portals).
 */

import jwt from "jsonwebtoken";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("mongoose", () => ({
  default: {
    isValidObjectId: () => true,
    Types: { ObjectId: class ObjectId {} },
  },
}));

vi.mock("../../lib/redis", () => ({
  consumeRateLimit: vi.fn(),
}));

vi.mock("../users/model", () => ({
  User: { findOne: vi.fn(), findById: vi.fn(), create: vi.fn() },
}));

vi.mock("./otp.model", () => ({
  OtpChallenge: { findOne: vi.fn(), findOneAndUpdate: vi.fn(), deleteOne: vi.fn() },
}));

vi.mock("./session.model", () => ({
  AuthSession: {
    findById: vi.fn(),
    findOneAndUpdate: vi.fn(),
    updateMany: vi.fn(),
    create: vi.fn(),
  },
}));

import { AuthSession } from "./session.model";
import { User } from "../users/model";
import { AuthService } from "./service";

const SESSION_ID = "0123456789abcdef01234567";
const USER_ID = "0123456789abcdef01234568";
const FAMILY_ID = "family-1";

function signRefresh(secret: string): string {
  return jwt.sign({ sid: SESSION_ID, familyId: FAMILY_ID }, secret, {
    subject: USER_ID,
    expiresIn: "7d",
  });
}

describe("AuthService — V1 session characterization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.JWT_SECRET = "test-access-secret";
    process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
  });

  it("revokes the whole session family when a stale refresh token is presented", async () => {
    const token = signRefresh("test-refresh-secret");

    vi.mocked(AuthSession.findById).mockResolvedValue({
      _id: SESSION_ID,
      userId: { toString: () => USER_ID },
      familyId: FAMILY_ID,
      tokenHash: "not-the-hash",
    } as never);

    await expect(AuthService.refreshSession(token)).rejects.toMatchObject({
      status: 401,
      code: "REFRESH_TOKEN_REUSE",
    });

    expect(AuthSession.updateMany).toHaveBeenCalledWith(
      { familyId: FAMILY_ID, revokedAt: { $exists: false } },
      { revokedAt: expect.any(Date) },
    );
  });

  it("rejects a refresh token signed with the wrong secret", async () => {
    const token = signRefresh("some-other-secret");

    await expect(AuthService.refreshSession(token)).rejects.toMatchObject({
      status: 401,
      code: "INVALID_REFRESH_TOKEN",
    });
    expect(AuthSession.findById).not.toHaveBeenCalled();
  });

  it("revokes the family when the account is no longer active", async () => {
    const token = signRefresh("test-refresh-secret");

    vi.mocked(AuthSession.findById).mockResolvedValue({
      _id: SESSION_ID,
      userId: { toString: () => USER_ID },
      familyId: FAMILY_ID,
      tokenHash: "x",
    } as never);
    // Force the hashes to match so the flow reaches the account-status check.
    const crypto = await import("crypto");
    const presentedHash = crypto.createHash("sha256").update(token).digest("hex");
    vi.mocked(AuthSession.findById).mockResolvedValue({
      _id: SESSION_ID,
      userId: { toString: () => USER_ID },
      familyId: FAMILY_ID,
      tokenHash: presentedHash,
    } as never);
    vi.mocked(AuthSession.findOneAndUpdate).mockResolvedValue({
      _id: SESSION_ID,
    } as never);
    vi.mocked(User.findById).mockResolvedValue({
      _id: USER_ID,
      status: "suspended",
    } as never);

    await expect(AuthService.refreshSession(token)).rejects.toMatchObject({
      status: 401,
      code: "SESSION_INVALID",
    });
  });

  it("issues 15-minute access tokens for public portals", () => {
    const token = AuthService.generateAccessToken({
      _id: { toString: () => USER_ID },
      role: "customer",
    } as never);

    const decoded = jwt.verify(token, "test-access-secret") as jwt.JwtPayload;
    expect(decoded.sub).toBe(USER_ID);
    expect(decoded.role).toBe("customer");
    expect(decoded.exp! - decoded.iat!).toBe(15 * 60);
  });

  it("throws when the JWT secret is not configured", () => {
    delete process.env.JWT_SECRET;

    expect(() =>
      AuthService.generateAccessToken({
        _id: { toString: () => USER_ID },
        role: "customer",
      } as never),
    ).toThrow(/JWT_SECRET is not configured/);
  });
});
