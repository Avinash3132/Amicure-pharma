import {
  randomInt,
  randomUUID,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { PortalError, maskPhone } from "@amicure/shared";
import { signPortalAccessToken, portalSigningKey } from "../../../config/auth";
import { authenticatePortal } from "../../../middleware/portal-auth";
import { getNotificationProvider } from "../../../providers";
import { Pharmacy } from "../../pharmacies/model";
import { PharmacyAccount, PharmacySession, PharmacyChallenge } from "./models";
import { digest, secret, rateLimit, audit, type PharmacyActor } from "./common";
export const PHARMACY_COOKIE = "__Host-amicure-pharmacist-refresh";
export function pharmacyOrigin() {
  const value = process.env.PHARMACIST_ORIGIN ?? "http://localhost:5174";
  const u = new URL(value);
  if (
    u.origin !== value ||
    (process.env.NODE_ENV === "production" && u.protocol !== "https:")
  )
    throw new Error(
      "PHARMACIST_ORIGIN must be an exact HTTPS origin in production",
    );
  return value;
}
export function originGuard(req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  try {
    const origin = req.header("origin");
    if (
      (origin && origin !== pharmacyOrigin()) ||
      (!["GET", "HEAD", "OPTIONS"].includes(req.method) &&
        origin !== pharmacyOrigin()) ||
      req.header("sec-fetch-site") === "cross-site"
    )
      throw new PortalError("FORBIDDEN", "Use the pharmacy portal origin.");
    next();
  } catch (e) {
    next(e);
  }
}
function otpHash(id: string, code: string) {
  return createHmac("sha256", portalSigningKey("pharmacist"))
    .update(`${id}:${code}`)
    .digest("hex");
}
export async function requestOtp(
  phone: string,
  purpose: "login" | "application",
  ip: string,
) {
  await rateLimit(`otp-ip:${ip}`, 20);
  await rateLimit(`otp-phone:${phone}`, 1, 60_000);
  const id = randomUUID();
  const account = await PharmacyAccount.findOne({ phone, status: "active" });
  if (purpose === "login" && !account)
    return { challengeId: id, expiresInSeconds: 300 };
  if (purpose === "application" && account)
    throw new PortalError(
      "CONFLICT",
      "An account already exists. Sign in instead.",
    );
  const code = String(randomInt(100000, 1000000));
  await PharmacyChallenge.create({
    _id: id,
    phone,
    accountId: account?._id,
    codeHash: otpHash(id, code),
    purpose,
    expiresAt: new Date(Date.now() + 300000),
  });
  try {
    await getNotificationProvider().send({
      channel: "sms",
      to: phone,
      body: `Your Amicure Pharma pharmacy verification code is ${code}. It expires in 5 minutes. Do not share it.`,
    });
  } catch (e) {
    await PharmacyChallenge.deleteOne({ _id: id });
    throw e;
  }
  return { challengeId: id, expiresInSeconds: 300 };
}
export async function verifyChallenge(
  id: string,
  code: string,
  purpose: string,
  session?: import("mongoose").ClientSession,
) {
  const row = await PharmacyChallenge.findOneAndUpdate(
    {
      _id: id,
      purpose,
      consumed: false,
      expiresAt: { $gt: new Date() },
      attempts: { $lt: 5 },
    },
    { $inc: { attempts: 1 } },
    { new: true, session },
  ).select("+codeHash");
  if (!row?.codeHash)
    throw new PortalError("UNAUTHENTICATED", "Code expired or invalid.");
  const a = Buffer.from(otpHash(id, code)),
    b = Buffer.from(row.codeHash);
  if (a.length !== b.length || !timingSafeEqual(a, b))
    throw new PortalError("UNAUTHENTICATED", "Code expired or invalid.");
  const consumed = await PharmacyChallenge.updateOne(
    { _id: id, consumed: false },
    { $set: { consumed: true } },
    { session },
  );
  if (!consumed.modifiedCount)
    throw new PortalError("UNAUTHENTICATED", "Code already used.");
  return row;
}
export async function identity(account: any) {
  const store = await Pharmacy.findById(account.storeId);
  if (!store) throw new PortalError("UNAUTHENTICATED", "Store is unavailable.");
  return {
    id: String(account._id),
    name: account.name,
    role: account.role,
    owner: account.owner,
    storeId: String(account.storeId),
    storeName: store.name,
    storeStatus: store.status,
    status: account.status,
    phoneMasked: maskPhone(account.phone),
  };
}
async function credentials(account: any, id: string, refresh: string) {
  return {
    ...signPortalAccessToken({
      portal: "pharmacist",
      role: account.role,
      userId: String(account._id),
      sessionId: id,
    }),
    account: await identity(account),
    refresh,
  };
}
export async function verifyLogin(challengeId: string, code: string) {
  await rateLimit(`verify:${challengeId}`, 6);
  const c = await verifyChallenge(challengeId, code, "login");
  const account = await PharmacyAccount.findOne({
    _id: c.accountId,
    status: "active",
  });
  if (!account)
    throw new PortalError("UNAUTHENTICATED", "Account unavailable.");
  const store = await Pharmacy.findById(account.storeId);
  if (!store || store.status === "suspended")
    throw new PortalError("FORBIDDEN", "Store access is suspended.");
  const id = randomUUID(),
    refresh = `${id}.${secret()}`;
  await PharmacySession.create({
    _id: id,
    accountId: account._id,
    refreshHash: digest(refresh),
    lastSeenAt: new Date(),
    expiresAt: new Date(Date.now() + 7 * 86400000),
  });
  try {
    await audit(
      {
        id: String(account._id),
        storeId: String(account.storeId),
        role: account.role!,
        owner: account.owner!,
        correlationId: id,
      },
      "pharmacy.sign_in",
      "account",
      String(account._id),
    );
  } catch (e) {
    await PharmacySession.deleteOne({ _id: id });
    throw e;
  }
  return credentials(account, id, refresh);
}
export function setCookie(res: Response, value: string) {
  res.cookie(PHARMACY_COOKIE, value, {
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    path: "/",
    maxAge: 7 * 86400000,
  });
}
export async function liveSession(id: string, sid: string) {
  const session = await PharmacySession.findOne({
    _id: sid,
    accountId: id,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  });
  const account = await PharmacyAccount.findOne({ _id: id, status: "active" });
  const store = account ? await Pharmacy.findById(account.storeId) : null;
  if (!session || !account || !store || store.status === "suspended")
    throw new PortalError(
      "UNAUTHENTICATED",
      "Session ended or access is suspended.",
    );
  if (account.role === "pharmacist" && (!account.clinicalApproved || (account.credentialValidUntil && account.credentialValidUntil <= new Date())))
    throw new PortalError("FORBIDDEN", "Clinical credentials need approval.");
  return { account, store };
}
export function authenticatePharmacy(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  authenticatePortal(req, res, (e) => {
    if (e) return next(e);
    const p = req.portalIdentity!;
    if (p.portal !== "pharmacist")
      return next(new PortalError("FORBIDDEN", "Pharmacy session required."));
    liveSession(p.userId, p.sessionId)
      .then(({ account, store }) => {
        if (account.role !== p.role)
          throw new PortalError(
            "UNAUTHENTICATED",
            "Account role changed. Sign in again.",
          );
        res.locals.account = account;
        res.locals.store = store;
        res.locals.actor = {
          id: String(account._id),
          storeId: String(store._id),
          role: account.role,
          owner: account.owner,
          correlationId: String(req.headers["x-request-id"] ?? randomUUID()),
        } satisfies PharmacyActor;
        next();
      })
      .catch(next);
  });
}
export async function refreshSession(value?: string) {
  if (!value || value.length > 300)
    throw new PortalError("UNAUTHENTICATED", "Sign in again.");
  const id = value.split(".")[0],
    hash = digest(value);
  const row = await PharmacySession.findById(id).select(
    "+refreshHash +usedHashes",
  );
  if (!row) throw new PortalError("UNAUTHENTICATED", "Sign in again.");
  if (row.refreshHash !== hash) {
    if (row.usedHashes.includes(hash))
      await PharmacySession.updateOne(
        { _id: id },
        { $set: { revokedAt: new Date() } },
      );
    throw new PortalError("UNAUTHENTICATED", "Sign in again.");
  }
  const { account } = await liveSession(String(row.accountId), id);
  const fresh = `${id}.${secret()}`;
  const changed = await PharmacySession.updateOne(
    { _id: id, refreshHash: hash, revokedAt: null },
    {
      $set: { refreshHash: digest(fresh), lastSeenAt: new Date() },
      $push: { usedHashes: hash },
    },
  );
  if (!changed.modifiedCount) {
    await PharmacySession.updateOne(
      { _id: id },
      { $set: { revokedAt: new Date() } },
    );
    throw new PortalError(
      "UNAUTHENTICATED",
      "Concurrent refresh. Sign in again.",
    );
  }
  return credentials(account, id, fresh);
}
