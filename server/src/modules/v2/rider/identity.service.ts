import { createHash, randomInt, randomUUID, timingSafeEqual } from "crypto";
import jwt, { type JwtPayload } from "jsonwebtoken";
import {
  CUSTOMER_MAX_OTP_ATTEMPTS,
  CUSTOMER_OTP_LENGTH,
  CUSTOMER_OTP_LOCKOUT_MINUTES,
  CUSTOMER_OTP_TTL_MINUTES,
  PortalError,
  maskPhone,
} from "@amicure/shared";
import { portalAudience, portalSigningKey, signPortalAccessToken } from "../../../config/auth";
import { consumeRateLimit } from "../../../lib/redis";
import { getNotificationProvider } from "../../../providers";
import { recordAudit } from "../../audit/service";
import {
  RIDER_PORTAL,
  RIDER_REFRESH_TTL_MS,
  V2Rider,
  V2RiderOtpChallenge,
  V2RiderSession,
  type IV2Rider,
  type RiderAccountStatus,
  type RiderVehicleType,
} from "./models";

const RIDER_OTP_RESEND_SECONDS = 60;
const REFRESH_TOKEN_TYPE = "refresh";

function hashToken(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function hashesMatch(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface RiderProfileDto {
  id: string;
  phone: string;
  fullName: string | null;
  vehicleType: RiderVehicleType | null;
  vehicleNumber: string | null;
  zone: string;
  status: RiderAccountStatus;
  suspensionReason: string | null;
  consentLocation: boolean;
  applicationSubmittedAt: string | null;
  documentsCount: number;
}

export function toRiderProfileDto(rider: IV2Rider): RiderProfileDto {
  return {
    id: rider._id.toString(),
    phone: maskPhone(rider.phone),
    fullName: rider.fullName ?? null,
    vehicleType: rider.vehicleType ?? null,
    vehicleNumber: rider.vehicleNumber ?? null,
    zone: rider.zone ?? "211001",
    status: rider.status,
    suspensionReason: rider.status === "suspended" ? rider.suspensionReason ?? null : null,
    consentLocation: rider.consentLocation,
    applicationSubmittedAt: rider.applicationSubmittedAt
      ? rider.applicationSubmittedAt.toISOString()
      : null,
    documentsCount: rider.kycDocuments.length,
  };
}

export async function requestRiderOtp(phone: string, ip: string) {
  await consumeRateLimit(`v2:rider:otp:phone:${phone}`, 5, 600);
  await consumeRateLimit(`v2:rider:otp:ip:${ip}`, 20, 600);

  const latest = await V2RiderOtpChallenge.findOne({ phone }).sort({ createdAt: -1 });
  if (latest?.lockedUntil && latest.lockedUntil.getTime() > Date.now()) {
    throw new PortalError(
      "RATE_LIMITED",
      `Too many failed attempts. Try again after ${CUSTOMER_OTP_LOCKOUT_MINUTES} minutes.`
    );
  }

  const code = String(
    randomInt(10 ** (CUSTOMER_OTP_LENGTH - 1), 10 ** CUSTOMER_OTP_LENGTH - 1)
  );
  const expiresAt = new Date(Date.now() + CUSTOMER_OTP_TTL_MINUTES * 60 * 1000);

  await V2RiderOtpChallenge.create({
    phone,
    otpHash: hashToken(code),
    expiresAt,
    attempts: 0,
  });

  await getNotificationProvider().send({
    channel: "sms",
    to: phone,
    body: `Your Amicure Pharma Delivery Partner login OTP is ${code}. Valid for ${CUSTOMER_OTP_TTL_MINUTES} minutes.`,
  });

  return {
    resendInSeconds: RIDER_OTP_RESEND_SECONDS,
    expiresInSeconds: CUSTOMER_OTP_TTL_MINUTES * 60,
  };
}

function issueRiderTokens(rider: IV2Rider, sid: string) {
  const accessToken = signPortalAccessToken({
    userId: rider._id.toString(),
    role: "rider",
    portal: RIDER_PORTAL,
    sessionId: sid,
  });

  const refreshToken = jwt.sign(
    {
      sub: rider._id.toString(),
      role: "rider",
      portal: RIDER_PORTAL,
      sid,
      typ: REFRESH_TOKEN_TYPE,
      jti: randomUUID(),
    },
    portalSigningKey(RIDER_PORTAL),
    {
      algorithm: "HS256",
      issuer: "amicure-pharma",
      audience: portalAudience(RIDER_PORTAL),
      expiresIn: `${RIDER_REFRESH_TTL_MS / 1000}s`,
    }
  );

  return {
    accessToken: accessToken.token,
    refreshToken,
    expiresInSeconds: accessToken.expiresInSeconds,
  };
}

export async function verifyRiderOtp(phone: string, otp: string, ip: string) {
  await consumeRateLimit(`v2:rider:verify:ip:${ip}`, 30, 600);

  const challenge = await V2RiderOtpChallenge.findOne({ phone }).sort({ createdAt: -1 });
  if (!challenge) {
    throw new PortalError("UNAUTHENTICATED", "No active OTP request found. Please request a new OTP.");
  }
  if (challenge.consumedAt) {
    throw new PortalError("UNAUTHENTICATED", "This OTP has already been used.");
  }
  if (challenge.lockedUntil && challenge.lockedUntil.getTime() > Date.now()) {
    throw new PortalError("RATE_LIMITED", "OTP verification is temporarily locked.");
  }
  if (challenge.expiresAt.getTime() <= Date.now()) {
    throw new PortalError("UNAUTHENTICATED", "OTP has expired. Please request a new one.");
  }

  const submittedHash = hashToken(otp);
  if (!hashesMatch(submittedHash, challenge.otpHash)) {
    challenge.attempts += 1;
    if (challenge.attempts >= CUSTOMER_MAX_OTP_ATTEMPTS) {
      challenge.lockedUntil = new Date(Date.now() + CUSTOMER_OTP_LOCKOUT_MINUTES * 60 * 1000);
    }
    await challenge.save();
    throw new PortalError("UNAUTHENTICATED", "Invalid OTP code.");
  }

  challenge.consumedAt = new Date();
  await challenge.save();

  let rider = await V2Rider.findOne({ phone });
  if (!rider) {
    rider = await V2Rider.create({
      phone,
      status: "pending",
      consentLocation: false,
    });
  }

  const sid = randomUUID();
  const tokens = issueRiderTokens(rider, sid);

  await V2RiderSession.create({
    riderId: rider._id,
    sid,
    refreshTokenHash: hashToken(tokens.refreshToken),
    expiresAt: new Date(Date.now() + RIDER_REFRESH_TTL_MS),
  });

  await recordAudit({
    actorId: rider._id.toString(),
    actorRole: "rider",
    portal: RIDER_PORTAL,
    correlationId: randomUUID(),
    action: "rider.login",
    resource: "V2Rider",
    resourceId: rider._id.toString(),
  });

  return {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresInSeconds: tokens.expiresInSeconds,
    rider: toRiderProfileDto(rider),
  };
}

export async function rotateRiderRefreshToken(rawToken: string) {
  if (!rawToken) {
    throw new PortalError("UNAUTHENTICATED", "Refresh token missing.");
  }

  let payload: JwtPayload;
  try {
    payload = jwt.verify(rawToken, portalSigningKey(RIDER_PORTAL), {
      algorithms: ["HS256"],
      issuer: "amicure-pharma",
      audience: portalAudience(RIDER_PORTAL),
    }) as JwtPayload;
  } catch {
    throw new PortalError("UNAUTHENTICATED", "Invalid or expired refresh token.");
  }

  if (payload.typ !== REFRESH_TOKEN_TYPE || payload.portal !== RIDER_PORTAL || !payload.sub) {
    throw new PortalError("PORTAL_MISMATCH", "Invalid refresh token portal.");
  }

  const session = await V2RiderSession.findOneAndUpdate(
    {
      refreshTokenHash: hashToken(rawToken),
      revokedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    },
    { $set: { revokedAt: new Date() } },
  );
  if (!session || session.expiresAt.getTime() <= Date.now()) {
    throw new PortalError("UNAUTHENTICATED", "Session expired or revoked.");
  }

  const rider = await V2Rider.findById(session.riderId);
  if (!rider) {
    throw new PortalError("UNAUTHENTICATED", "Rider account not found.");
  }

  const tokens = issueRiderTokens(rider, session.sid);
  await V2RiderSession.create({
    riderId: rider._id,
    sid: session.sid,
    refreshTokenHash: hashToken(tokens.refreshToken),
    expiresAt: new Date(Date.now() + RIDER_REFRESH_TTL_MS),
  });

  return {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresInSeconds: tokens.expiresInSeconds,
    rider: toRiderProfileDto(rider),
  };
}

export async function revokeRiderRefreshToken(rawToken?: string) {
  if (!rawToken) return;
  await V2RiderSession.updateOne(
    { refreshTokenHash: hashToken(rawToken), revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } }
  );
}

export async function getRiderProfile(riderId: string): Promise<RiderProfileDto> {
  const rider = await V2Rider.findById(riderId);
  if (!rider) {
    throw new PortalError("NOT_FOUND", "Rider account not found.");
  }
  return toRiderProfileDto(rider);
}

export interface SubmitRiderApplicationInput {
  fullName: string;
  vehicleType: RiderVehicleType;
  vehicleNumber: string;
  zone: string;
  documents: Array<{
    docType: "driving_license" | "vehicle_rc" | "id_proof";
    fileName: string;
    mimeType: "image/jpeg" | "image/png" | "application/pdf";
    sizeBytes: number;
  }>;
}

export async function submitRiderApplication(
  riderId: string,
  input: SubmitRiderApplicationInput
): Promise<RiderProfileDto> {
  await consumeRateLimit(`v2:rider:app:${riderId}`, 5, 3600);

  const rider = await V2Rider.findById(riderId);
  if (!rider) {
    throw new PortalError("NOT_FOUND", "Rider account not found.");
  }
  if (rider.status === "suspended") {
    throw new PortalError("FORBIDDEN", "Suspended accounts cannot submit applications.");
  }

  rider.fullName = input.fullName.trim();
  rider.vehicleType = input.vehicleType;
  rider.vehicleNumber = input.vehicleNumber.trim().toUpperCase();
  rider.zone = input.zone;
  rider.applicationSubmittedAt = new Date();
  rider.kycDocuments = input.documents.map((doc) => ({
    docType: doc.docType,
    storageKey: `private/rider-kyc/${rider._id.toString()}/${randomUUID()}-${doc.fileName}`,
    fileName: doc.fileName,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    uploadedAt: new Date(),
  }));

  await rider.save();

  await recordAudit({
    actorId: rider._id.toString(),
    actorRole: "rider",
    portal: RIDER_PORTAL,
    correlationId: randomUUID(),
    action: "rider.application.submitted",
    resource: "V2Rider",
    resourceId: rider._id.toString(),
  });

  return toRiderProfileDto(rider);
}

export async function updateRiderLocationConsent(
  riderId: string,
  consentLocation: boolean
): Promise<RiderProfileDto> {
  const rider = await V2Rider.findById(riderId);
  if (!rider) {
    throw new PortalError("NOT_FOUND", "Rider account not found.");
  }
  rider.consentLocation = consentLocation;
  rider.consentUpdatedAt = new Date();
  await rider.save();

  await recordAudit({
    actorId: rider._id.toString(),
    actorRole: "rider",
    portal: RIDER_PORTAL,
    correlationId: randomUUID(),
    action: "rider.consent.location",
    resource: "V2Rider",
    resourceId: rider._id.toString(),
  });

  return toRiderProfileDto(rider);
}
