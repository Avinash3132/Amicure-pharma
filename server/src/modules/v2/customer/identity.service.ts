import { createHash, randomInt, randomUUID, timingSafeEqual } from "crypto";
import jwt, { type JwtPayload } from "jsonwebtoken";
import mongoose from "mongoose";
import {
  CUSTOMER_MAX_OTP_ATTEMPTS,
  CUSTOMER_OTP_LENGTH,
  CUSTOMER_OTP_LOCKOUT_MINUTES,
  CUSTOMER_OTP_TTL_MINUTES,
  CUSTOMER_REFRESH_TTL_DAYS,
  PortalError,
  isSafeCustomerReturnPath,
  maskPhone,
  type CustomerAddressDto,
  type CustomerOtpRequestedDto,
  type CustomerProfileDto,
  type CustomerSessionDto,
  type UpdateCustomerProfile,
  type UpsertCustomerAddress,
} from "@amicure/shared";
import { portalAudience, portalSigningKey, signPortalAccessToken } from "../../../config/auth";
import { isProduction } from "../../../config/env";
import { consumeRateLimit } from "../../../lib/redis";
import { getNotificationProvider } from "../../../providers";
import { disconnectPortalActor } from "../../../realtime/server";
import { recordAudit } from "../../audit/service";
import {
  CUSTOMER_PORTAL,
  CUSTOMER_REFRESH_TTL_MS,
  V2Customer,
  V2CustomerAddress,
  V2CustomerOtpChallenge,
  V2CustomerSession,
  type IV2Customer,
  type IV2CustomerAddress,
} from "./models";

/**
 * Consumer identity: OTP login, rotating refresh sessions, profile and addresses.
 *
 * The flow mirrors the V1 implementation in `modules/auth` but writes to the V2 collections, so
 * the portal-scoped indexes and the per-portal token authority stay independent of the legacy
 * `users` collection (blocked on B4). Nothing here is shared with another portal.
 *
 * Contract: shared/src/v2/identity.ts · docs/v2/ROUTE-MAP.md §4.1
 */

/** Anti-abuse cooldown echoed to the client. Not a Guide-derived threshold (B1). */
const CUSTOMER_OTP_RESEND_SECONDS = 60;
const REFRESH_TOKEN_TYPE = "refresh";

// ─── Primitives ──────────────────────────────────────────────────────────────

function hashToken(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function hashesMatch(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * `consumeRateLimit` throws a plain `{ status: 429, code: RATE_LIMITED }` error. The V2 error
 * terminal renders its body from `PortalError`, so it is translated here rather than allowed to
 * surface as INTERNAL_ERROR with a 429 status.
 */
async function enforceRateLimit(key: string, limit: number, windowSeconds: number): Promise<void> {
  try {
    await consumeRateLimit(key, limit, windowSeconds);
  } catch (error) {
    if ((error as { status?: number })?.status === 429) {
      throw new PortalError("RATE_LIMITED", "Too many attempts. Please try again later.");
    }
    throw error;
  }
}

function toProfile(customer: IV2Customer): CustomerProfileDto {
  return {
    userId: customer._id.toString(),
    phoneMasked: maskPhone(customer.phone),
    name: customer.name ?? null,
    email: customer.email ?? null,
    createdAt: new Date(customer.createdAt).toISOString(),
  };
}

function toAddressDto(address: IV2CustomerAddress): CustomerAddressDto {
  return {
    id: address._id.toString(),
    label: address.label,
    line1: address.line1,
    line2: address.line2 ?? null,
    city: address.city,
    state: address.state,
    zipCode: address.zipCode,
    isDefault: address.isDefault,
  };
}

// ─── Refresh tokens ──────────────────────────────────────────────────────────

/**
 * The refresh token is a JWT signed with the *customer* key and the customer audience — the same
 * authority as the access token, never a second one — and carries `typ: "refresh"`. Because
 * access tokens never set `typ`, an access token can never be replayed as a refresh token.
 */
function signRefreshToken(input: {
  customerId: string;
  sessionId: string;
  familyId: string;
}): string {
  return jwt.sign(
    { sid: input.sessionId, familyId: input.familyId, typ: REFRESH_TOKEN_TYPE },
    portalSigningKey(CUSTOMER_PORTAL),
    {
      algorithm: "HS256",
      audience: portalAudience(CUSTOMER_PORTAL),
      subject: input.customerId,
      expiresIn: `${CUSTOMER_REFRESH_TTL_DAYS}d`,
      jwtid: randomUUID(),
    },
  );
}

function verifyRefreshToken(token: string): JwtPayload {
  let payload: JwtPayload;
  try {
    const verified = jwt.verify(token, portalSigningKey(CUSTOMER_PORTAL), {
      algorithms: ["HS256"],
      audience: portalAudience(CUSTOMER_PORTAL),
    });
    if (typeof verified === "string" || verified.typ !== REFRESH_TOKEN_TYPE) {
      throw new Error("Not a refresh token");
    }
    payload = verified;
  } catch {
    throw new PortalError("UNAUTHENTICATED", "The refresh session is invalid or has expired.");
  }
  return payload;
}

async function revokeFamily(familyId: string): Promise<void> {
  await V2CustomerSession.updateMany(
    { familyId, portal: CUSTOMER_PORTAL, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
}

interface IssuedSession {
  refreshToken: string;
  session: CustomerSessionDto;
}

async function issueSession(
  customer: IV2Customer,
  returnTo: string | null,
  familyId?: string,
): Promise<IssuedSession> {
  const sessionId = new mongoose.Types.ObjectId();
  const family = familyId ?? randomUUID();

  const refreshToken = signRefreshToken({
    customerId: customer._id.toString(),
    sessionId: sessionId.toString(),
    familyId: family,
  });

  const access = signPortalAccessToken({
    userId: customer._id.toString(),
    role: "customer",
    portal: CUSTOMER_PORTAL,
    sessionId: sessionId.toString(),
  });

  await V2CustomerSession.create({
    _id: sessionId,
    portal: CUSTOMER_PORTAL,
    customerId: customer._id,
    familyId: family,
    tokenHash: hashToken(refreshToken),
    expiresAt: new Date(Date.now() + CUSTOMER_REFRESH_TTL_MS),
  });

  return {
    refreshToken,
    session: {
      accessToken: access.token,
      expiresInSeconds: access.expiresInSeconds,
      returnTo,
      profile: toProfile(customer),
    },
  };
}

// ─── OTP login ───────────────────────────────────────────────────────────────

export async function requestCustomerOtp(
  phone: string,
  ipAddress: string,
): Promise<CustomerOtpRequestedDto> {
  await enforceRateLimit(`v2:otp:ip:${hashToken(ipAddress)}`, 20, 10 * 60);
  await enforceRateLimit(`v2:otp:phone:${hashToken(phone)}`, 5, 10 * 60);

  const otp = randomInt(10 ** (CUSTOMER_OTP_LENGTH - 1), 10 ** CUSTOMER_OTP_LENGTH).toString();
  const expiresAt = new Date(Date.now() + CUSTOMER_OTP_TTL_MINUTES * 60 * 1000);

  await V2CustomerOtpChallenge.findOneAndUpdate(
    { phone, portal: CUSTOMER_PORTAL },
    { $set: { otpHash: hashToken(otp), expiresAt, attempts: 0, lockedUntil: null, lastAttemptAt: null } },
    { upsert: true, new: true },
  );

  if (isProduction()) {
    // Unbound provider throws PROVIDER_NOT_CONFIGURED (B3) instead of pretending to have sent.
    await getNotificationProvider().send({
      channel: "sms",
      to: phone,
      body: `Your Amicure verification code is ${otp}. It expires in ${CUSTOMER_OTP_TTL_MINUTES} minutes.`,
    });
    return {
      success: true,
      expiresInSeconds: CUSTOMER_OTP_TTL_MINUTES * 60,
      resendAfterSeconds: CUSTOMER_OTP_RESEND_SECONDS,
    };
  }

  // Development/test only: no SMS provider is bound, so the code is returned the way the V1
  // dev bypass does. It is never returned in production.
  return {
    success: true,
    expiresInSeconds: CUSTOMER_OTP_TTL_MINUTES * 60,
    resendAfterSeconds: CUSTOMER_OTP_RESEND_SECONDS,
    devOtp: otp,
  };
}

export async function verifyCustomerOtp(input: {
  phone: string;
  otp: string;
  returnTo?: string;
  correlationId: string;
}): Promise<IssuedSession> {
  const challenge = await V2CustomerOtpChallenge.findOne({
    phone: input.phone,
    portal: CUSTOMER_PORTAL,
  });
  if (!challenge) {
    throw new PortalError("VALIDATION_ERROR", "Request a new verification code.");
  }

  const now = new Date();
  if (challenge.lockedUntil && challenge.lockedUntil > now) {
    throw new PortalError("RATE_LIMITED", "Too many attempts. Request a new code later.");
  }
  if (challenge.expiresAt <= now) {
    await V2CustomerOtpChallenge.deleteOne({ _id: challenge._id });
    throw new PortalError("VALIDATION_ERROR", "This code has expired. Request a new one.");
  }

  if (!hashesMatch(challenge.otpHash, hashToken(input.otp))) {
    challenge.attempts += 1;
    challenge.lastAttemptAt = now;
    if (challenge.attempts >= CUSTOMER_MAX_OTP_ATTEMPTS) {
      challenge.lockedUntil = new Date(now.getTime() + CUSTOMER_OTP_LOCKOUT_MINUTES * 60 * 1000);
      challenge.expiresAt = challenge.lockedUntil;
    }
    await challenge.save();
    throw new PortalError(
      challenge.lockedUntil ? "RATE_LIMITED" : "VALIDATION_ERROR",
      challenge.lockedUntil
        ? `Too many attempts. Try again in ${CUSTOMER_OTP_LOCKOUT_MINUTES} minutes.`
        : "That code is incorrect.",
    );
  }

  // Single-use: the challenge is consumed before the session is created.
  await V2CustomerOtpChallenge.deleteOne({ _id: challenge._id });

  let customer = await V2Customer.findOne({ phone: input.phone, portal: CUSTOMER_PORTAL });
  if (!customer) {
    customer = await V2Customer.create({ phone: input.phone, portal: CUSTOMER_PORTAL });
  }
  if (customer.status === "suspended") {
    throw new PortalError(
      "FORBIDDEN",
      customer.suspensionReason || "This account is suspended.",
    );
  }

  const returnTo =
    input.returnTo && isSafeCustomerReturnPath(input.returnTo) ? input.returnTo : null;
  const issued = await issueSession(customer, returnTo);

  await recordAudit({
    portal: CUSTOMER_PORTAL,
    actorId: customer._id.toString(),
    actorRole: "customer",
    action: "auth.login",
    resource: "session",
    resourceId: customer._id.toString(),
    correlationId: input.correlationId,
  });

  return issued;
}

export async function rotateCustomerRefreshToken(
  token: string,
  correlationId: string,
): Promise<IssuedSession> {
  const payload = verifyRefreshToken(token);
  const sessionId = payload.sid;
  const familyId = payload.familyId;
  const customerId = payload.sub;

  if (
    typeof sessionId !== "string" ||
    !mongoose.isValidObjectId(sessionId) ||
    typeof familyId !== "string" ||
    familyId.length === 0 ||
    typeof customerId !== "string" ||
    !mongoose.isValidObjectId(customerId)
  ) {
    throw new PortalError("UNAUTHENTICATED", "The refresh session is invalid.");
  }

  const session = await V2CustomerSession.findById(sessionId);
  if (
    !session ||
    session.portal !== CUSTOMER_PORTAL ||
    session.customerId.toString() !== customerId ||
    session.familyId !== familyId
  ) {
    throw new PortalError("UNAUTHENTICATED", "The refresh session is invalid.");
  }

  if (!hashesMatch(session.tokenHash, hashToken(token))) {
    // Presented token is not the one on record: the family is assumed compromised.
    await revokeFamily(familyId);
    disconnectPortalActor(CUSTOMER_PORTAL, customerId, "refresh_reuse_detected");
    await recordAudit({
      portal: CUSTOMER_PORTAL,
      actorId: customerId,
      actorRole: "customer",
      action: "auth.refresh_reuse_detected",
      resource: "session",
      resourceId: sessionId,
      correlationId,
    });
    throw new PortalError("UNAUTHENTICATED", "The refresh session is no longer valid.");
  }

  const now = new Date();
  const consumed = await V2CustomerSession.findOneAndUpdate(
    { _id: session._id, usedAt: null, revokedAt: null, expiresAt: { $gt: now } },
    { $set: { usedAt: now, revokedAt: now } },
    { new: true },
  );
  if (!consumed) {
    await revokeFamily(familyId);
    disconnectPortalActor(CUSTOMER_PORTAL, customerId, "refresh_reuse_detected");
    await recordAudit({
      portal: CUSTOMER_PORTAL,
      actorId: customerId,
      actorRole: "customer",
      action: "auth.refresh_reuse_detected",
      resource: "session",
      resourceId: sessionId,
      correlationId,
    });
    throw new PortalError("UNAUTHENTICATED", "The refresh session is no longer valid.");
  }

  const customer = await V2Customer.findById(customerId);
  if (!customer || customer.status !== "active") {
    await revokeFamily(familyId);
    disconnectPortalActor(CUSTOMER_PORTAL, customerId, "account_unavailable");
    throw new PortalError("UNAUTHENTICATED", "This account is unavailable.");
  }

  // Rotation stays inside the same family so a single reuse revokes the whole chain.
  return issueSession(customer, null, familyId);
}

export async function revokeCustomerRefreshToken(token: string | undefined): Promise<void> {
  if (!token) return;

  let payload: JwtPayload;
  try {
    payload = verifyRefreshToken(token);
  } catch {
    // Logging out with an unusable token is still a successful logout.
    return;
  }

  if (typeof payload.sid !== "string" || !mongoose.isValidObjectId(payload.sid)) return;
  const session = await V2CustomerSession.findById(payload.sid);
  if (session && session.portal === CUSTOMER_PORTAL) {
    await revokeFamily(session.familyId);
    disconnectPortalActor(CUSTOMER_PORTAL, session.customerId.toString(), "logout");
  }
}

// ─── Profile ─────────────────────────────────────────────────────────────────

export async function getCustomerProfile(customerId: string): Promise<CustomerProfileDto> {
  const customer = await V2Customer.findById(customerId);
  if (!customer || customer.status !== "active") {
    throw new PortalError("UNAUTHENTICATED", "This account is unavailable.");
  }
  return toProfile(customer);
}

export async function updateCustomerProfile(
  customerId: string,
  input: UpdateCustomerProfile,
): Promise<CustomerProfileDto> {
  const update: Record<string, string> = {};
  if (input.name !== undefined) update.name = input.name;
  if (input.email !== undefined) update.email = input.email;

  if (Object.keys(update).length === 0) {
    throw new PortalError("VALIDATION_ERROR", "Provide at least one field to update.", [
      { path: "name", message: "Nothing to update." },
    ]);
  }

  const customer = await V2Customer.findOneAndUpdate(
    { _id: customerId, status: "active" },
    { $set: update },
    { new: true },
  );
  if (!customer) {
    throw new PortalError("UNAUTHENTICATED", "This account is unavailable.");
  }
  return toProfile(customer);
}

// ─── Addresses (owner-scoped) ────────────────────────────────────────────────

export async function listCustomerAddresses(customerId: string): Promise<CustomerAddressDto[]> {
  const addresses = await V2CustomerAddress.find({
    customerId,
    portal: CUSTOMER_PORTAL,
  }).sort({ isDefault: -1, createdAt: 1 });
  return addresses.map(toAddressDto);
}

export async function createCustomerAddress(
  customerId: string,
  input: UpsertCustomerAddress,
): Promise<CustomerAddressDto> {
  const existingCount = await V2CustomerAddress.countDocuments({
    customerId,
    portal: CUSTOMER_PORTAL,
  });
  // The first address is the default one whether or not the client asked for it.
  const isDefault = input.isDefault || existingCount === 0;

  if (isDefault) {
    await V2CustomerAddress.updateMany(
      { customerId, portal: CUSTOMER_PORTAL },
      { $set: { isDefault: false } },
    );
  }

  const address = await V2CustomerAddress.create({
    portal: CUSTOMER_PORTAL,
    customerId,
    label: input.label,
    line1: input.line1,
    line2: input.line2 ?? null,
    city: input.city,
    state: input.state,
    zipCode: input.zipCode,
    isDefault,
  });
  return toAddressDto(address);
}

export async function updateCustomerAddress(
  customerId: string,
  addressId: string,
  input: UpsertCustomerAddress,
): Promise<CustomerAddressDto> {
  // Ownership is part of the filter, so another customer's id simply does not match.
  const owned = await V2CustomerAddress.findOne({
    _id: addressId,
    customerId,
    portal: CUSTOMER_PORTAL,
  });
  if (!owned) {
    throw new PortalError("NOT_FOUND", "This address was not found.");
  }

  if (input.isDefault) {
    await V2CustomerAddress.updateMany(
      { customerId, portal: CUSTOMER_PORTAL },
      { $set: { isDefault: false } },
    );
  }

  owned.set({
    label: input.label,
    line1: input.line1,
    line2: input.line2 ?? null,
    city: input.city,
    state: input.state,
    zipCode: input.zipCode,
    isDefault: input.isDefault,
  });
  await owned.save();
  return toAddressDto(owned);
}

export async function deleteCustomerAddress(customerId: string, addressId: string): Promise<void> {
  const deleted = await V2CustomerAddress.findOneAndDelete({
    _id: addressId,
    customerId,
    portal: CUSTOMER_PORTAL,
  });
  if (!deleted) {
    throw new PortalError("NOT_FOUND", "This address was not found.");
  }
}
