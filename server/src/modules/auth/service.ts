import crypto, { randomInt, randomUUID } from "crypto";
import jwt, { type JwtPayload } from "jsonwebtoken";
import mongoose from "mongoose";
import { User, type IUser } from "../users/model";
import { OtpChallenge } from "./otp.model";
import { AuthSession } from "./session.model";
import { consumeRateLimit } from "../../lib/redis";

const OTP_TTL_MINUTES = 10;
const MAX_OTP_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;
const REFRESH_TTL_DAYS = 7;

function serviceError(
  status: number,
  code: string,
  message: string,
): Error & { status: number; code: string } {
  return Object.assign(new Error(message), { status, code });
}

function getSecret(name: "JWT_SECRET" | "JWT_REFRESH_SECRET"): string {
  const secret = process.env[name];
  if (!secret) {
    throw serviceError(500, "AUTH_NOT_CONFIGURED", `${name} is not configured`);
  }
  return secret;
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function tokensMatch(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return (
    leftBuffer.length === rightBuffer.length &&
    crypto.timingSafeEqual(leftBuffer, rightBuffer)
  );
}

export class AuthService {
  static async requestOtp(
    phone: string,
    ipAddress: string,
  ): Promise<{ success: boolean; devOtp?: string }> {
    if (process.env.NODE_ENV === "production") {
      throw serviceError(
        503,
        "OTP_PROVIDER_NOT_CONFIGURED",
        "OTP delivery is not configured",
      );
    }

    await consumeRateLimit(`otp:ip:${hashToken(ipAddress)}`, 20, 10 * 60);
    await consumeRateLimit(`otp:phone:${hashToken(phone)}`, 5, 10 * 60);

    const otp = randomInt(100000, 1000000).toString();
    const otpHash = hashToken(otp);
    const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

    await OtpChallenge.findOneAndUpdate(
      { phone },
      {
        otpHash,
        expiresAt,
        attempts: 0,
        lockedUntil: null,
        lastAttemptAt: null,
      },
      { upsert: true, new: true },
    );

    return { success: true, devOtp: otp };
  }

  static async verifyOtp(
    phone: string,
    otp: string,
  ): Promise<{ user: IUser; accessToken: string; refreshToken: string }> {
    const challenge = await OtpChallenge.findOne({ phone });

    if (!challenge) {
      throw serviceError(400, "OTP_NOT_FOUND", "Request a new OTP");
    }

    const now = new Date();
    if (challenge.lockedUntil && challenge.lockedUntil > now) {
      throw serviceError(
        429,
        "LOCKOUT",
        `Too many attempts. Try again after ${challenge.lockedUntil.toISOString()}`,
      );
    }

    if (challenge.expiresAt < now) {
      await OtpChallenge.deleteOne({ phone });
      throw serviceError(400, "OTP_EXPIRED", "OTP has expired");
    }

    if (challenge.attempts >= MAX_OTP_ATTEMPTS) {
      challenge.lockedUntil = new Date(
        now.getTime() + LOCKOUT_MINUTES * 60 * 1000,
      );
      challenge.expiresAt = challenge.lockedUntil;
      await challenge.save();
      throw serviceError(
        429,
        "LOCKOUT",
        `Too many attempts. Try again in ${LOCKOUT_MINUTES} minutes`,
      );
    }

    const receivedHash = hashToken(otp);
    if (!tokensMatch(challenge.otpHash, receivedHash)) {
      challenge.attempts += 1;
      challenge.lastAttemptAt = now;
      if (challenge.attempts >= MAX_OTP_ATTEMPTS) {
        challenge.lockedUntil = new Date(
          now.getTime() + LOCKOUT_MINUTES * 60 * 1000,
        );
        challenge.expiresAt = challenge.lockedUntil;
      }
      await challenge.save();
      if (challenge.lockedUntil) {
        throw serviceError(
          429,
          "LOCKOUT",
          `Too many attempts. Try again in ${LOCKOUT_MINUTES} minutes`,
        );
      }
      throw serviceError(400, "INVALID_OTP", "Incorrect OTP");
    }

    await OtpChallenge.deleteOne({ phone });

    let user = await User.findOne({ phone });
    if (!user) {
      user = await User.create({ phone, role: "customer" });
    }

    if (user.status === "suspended") {
      throw serviceError(
        403,
        "USER_SUSPENDED",
        user.suspensionReason || "Account suspended",
      );
    }

    const accessToken = this.generateAccessToken(user);
    const refreshToken = await this.createRefreshSession(user);
    return { user, accessToken, refreshToken };
  }

  static async refreshSession(
    token: string,
  ): Promise<{ user: IUser; accessToken: string; refreshToken: string }> {
    const payload = this.verifyRefreshToken(token);
    const sessionId = payload.sid;
    const familyId = payload.familyId;
    const userId = payload.sub;

    if (
      typeof sessionId !== "string" ||
      !mongoose.isValidObjectId(sessionId) ||
      typeof familyId !== "string" ||
      typeof userId !== "string" ||
      !mongoose.isValidObjectId(userId)
    ) {
      throw serviceError(
        401,
        "INVALID_REFRESH_TOKEN",
        "The refresh token is invalid",
      );
    }

    const session = await AuthSession.findById(sessionId);
    if (
      !session ||
      session.userId.toString() !== userId ||
      session.familyId !== familyId
    ) {
      throw serviceError(
        401,
        "INVALID_REFRESH_TOKEN",
        "The refresh token is invalid",
      );
    }

    const presentedHash = hashToken(token);
    if (!tokensMatch(session.tokenHash, presentedHash)) {
      await AuthSession.updateMany(
        { familyId, revokedAt: { $exists: false } },
        { revokedAt: new Date() },
      );
      throw serviceError(
        401,
        "REFRESH_TOKEN_REUSE",
        "The refresh token is no longer valid",
      );
    }

    const now = new Date();
    const consumed = await AuthSession.findOneAndUpdate(
      {
        _id: session._id,
        usedAt: { $exists: false },
        revokedAt: { $exists: false },
        expiresAt: { $gt: now },
      },
      { $set: { usedAt: now, revokedAt: now } },
      { new: true },
    );

    if (!consumed) {
      if (session.usedAt) {
        await AuthSession.updateMany(
          { familyId, revokedAt: { $exists: false } },
          { revokedAt: now },
        );
      }
      throw serviceError(
        401,
        "REFRESH_TOKEN_REUSED_OR_EXPIRED",
        "The refresh token is no longer valid",
      );
    }

    const user = await User.findById(userId);
    if (!user || user.status !== "active") {
      await AuthSession.updateMany(
        { familyId, revokedAt: { $exists: false } },
        { revokedAt: now },
      );
      throw serviceError(401, "SESSION_INVALID", "The account is unavailable");
    }

    return {
      user,
      accessToken: this.generateAccessToken(user),
      refreshToken: await this.createRefreshSession(user, familyId),
    };
  }

  static async revokeRefreshToken(token: string | undefined): Promise<void> {
    if (!token) return;

    let payload: JwtPayload;
    try {
      payload = this.verifyRefreshToken(token);
    } catch (error) {
      if (error instanceof Error && "status" in error && error.status === 401)
        return;
      throw error;
    }

    if (
      typeof payload.sid !== "string" ||
      !mongoose.isValidObjectId(payload.sid)
    )
      return;
    const session = await AuthSession.findById(payload.sid);
    if (session) {
      await AuthSession.updateMany(
        { familyId: session.familyId, revokedAt: { $exists: false } },
        { revokedAt: new Date() },
      );
    }
  }

  static generateAccessToken(user: IUser): string {
    return jwt.sign(
      {
        userId: user._id.toString(),
        role: user.role,
        pharmacyId: user.pharmacyId?.toString(),
      },
      getSecret("JWT_SECRET"),
      { subject: user._id.toString(), expiresIn: "15m" },
    );
  }

  private static async createRefreshSession(
    user: IUser,
    familyId: string = randomUUID(),
  ): Promise<string> {
    const sessionId = new mongoose.Types.ObjectId();
    const refreshToken = jwt.sign(
      { sid: sessionId.toString(), familyId },
      getSecret("JWT_REFRESH_SECRET"),
      { subject: user._id.toString(), expiresIn: `${REFRESH_TTL_DAYS}d` },
    );

    await AuthSession.create({
      _id: sessionId,
      userId: user._id,
      familyId,
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(Date.now() + REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000),
    });
    return refreshToken;
  }

  private static verifyRefreshToken(token: string): JwtPayload {
    const secret = getSecret("JWT_REFRESH_SECRET");
    try {
      const payload = jwt.verify(token, secret);
      if (typeof payload === "string") {
        throw new Error("Invalid refresh token");
      }
      return payload;
    } catch {
      throw serviceError(
        401,
        "INVALID_REFRESH_TOKEN",
        "The refresh token is invalid or expired",
      );
    }
  }
}
