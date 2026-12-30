import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { TOTP, Secret } from "otpauth";
import type { Request, Response, NextFunction } from "express";
import { ADMIN_SESSION_LIMITS, PortalError, redact } from "@amicure/shared";
import { signPortalAccessToken } from "../../../config/auth";
import { authenticatePortal } from "../../../middleware/portal-auth";
import { AuditRecord } from "../../audit/model";
import {
  AdminAccount,
  AdminSession,
  AdminRecoveryRequest,
  AdminMutationReceipt,
} from "./models";
import {
  digest,
  randomToken,
  encrypt,
  decrypt,
  hashPassword,
  verifyPassword,
  rateLimit,
} from "./security";

export const ADMIN_COOKIE = "__Host-amicure-admin-refresh";
export type Actor = { userId: string; role: string; correlationId: string };
export async function audit(
  actor: Actor,
  action: string,
  resourceId: string | null,
  reason?: string,
  session?: mongoose.ClientSession,
) {
  await AuditRecord.create(
    [
      {
        portal: "admin",
        actorId: actor.userId,
        actorRole: actor.role,
        action,
        resource: "admin",
        resourceId,
        reason: reason ? redact(reason) : null,
        correlationId: actor.correlationId,
        at: new Date(),
      },
    ],
    { session },
  );
}
export function accountDto(account: any) {
  return {
    id: String(account._id),
    healthCapabilities: account.healthCapabilities ?? [],
    name: account.name,
    email: account.email,
    role: account.role,
    status: account.status,
    version: account.version,
    createdAt: account.createdAt,
  };
}
function totp(secret: string, email = "Admin") {
  return new TOTP({
    issuer: "Amicure Pharma Admin",
    label: email,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: Secret.fromBase32(secret),
  });
}
function checkedStep(secret: string, token: string): number {
  if (!/^\d{6}$/.test(token))
    throw new PortalError(
      "UNAUTHENTICATED",
      "Invalid credentials or verification code.",
    );
  const delta = totp(secret).validate({ token, window: 1 });
  if (delta === null)
    throw new PortalError(
      "UNAUTHENTICATED",
      "Invalid credentials or verification code.",
    );
  return Math.floor(Date.now() / 30_000) + delta;
}

export async function inviteAdmin(
  input: { email: string; name: string; role: "admin" | "super_admin" },
  actor: Actor,
  bootstrap = false,
) {
  const token = randomToken();
  const session = await mongoose.startSession();
  let result: any;
  try {
    await session.withTransaction(async () => {
      // Bootstrap is CLI-only. A unique sentinel also prevents two concurrent first-account runs.
      if (bootstrap) {
        if (await AdminAccount.countDocuments({}).session(session))
          throw new PortalError("CONFLICT", "Bootstrap is already closed.");
        await AdminMutationReceipt.create(
          [{ _id: "admin-bootstrap-once", hash: "bootstrap", result: {} }],
          { session },
        );
      } else if (actor.role !== "super_admin")
        throw new PortalError("FORBIDDEN", "A super admin is required.");
      const [row] = await AdminAccount.create(
        [
          {
            ...input,
            email: input.email.toLowerCase(),
            inviteHash: digest(token),
            inviteExpiresAt: new Date(Date.now() + 24 * 60 * 60_000),
          },
        ],
        { session },
      );
      await audit(
        actor,
        "admin.invited",
        String(row._id),
        bootstrap ? "Controlled CLI bootstrap" : "Privileged invitation",
        session,
      );
      result = accountDto(row);
    });
    return { account: result, enrollmentToken: token, expiresInHours: 24 };
  } finally {
    await session.endSession();
  }
}

export async function beginEnrollment(token: string) {
  const hash = digest(token);
  await rateLimit(`enroll:${hash}`, 10);
  const row = await AdminAccount.findOne({
    inviteHash: hash,
    inviteExpiresAt: { $gt: new Date() },
    status: "invited",
  }).select("+enrollmentEncrypted");
  if (!row)
    throw new PortalError(
      "UNAUTHENTICATED",
      "Enrollment link is invalid or expired.",
    );
  // First reader establishes the secret; retries reuse it instead of invalidating a scanned code.
  const secret = new Secret({ size: 20 }).base32;
  await AdminAccount.updateOne(
    { _id: row._id, enrollmentEncrypted: { $exists: false } },
    { $set: { enrollmentEncrypted: encrypt(secret) } },
  );
  const current = await AdminAccount.findById(row._id).select(
    "+enrollmentEncrypted",
  );
  const clear = decrypt(current!.enrollmentEncrypted!);
  return {
    email: row.email,
    secret: clear,
    uri: totp(clear, row.email).toString(),
  };
}

export async function finishEnrollment(
  token: string,
  password: string,
  code: string,
) {
  await rateLimit(`enroll-finish:${digest(token)}`, 10);
  const row = await AdminAccount.findOne({
    inviteHash: digest(token),
    inviteExpiresAt: { $gt: new Date() },
    status: "invited",
  }).select("+enrollmentEncrypted");
  if (!row?.enrollmentEncrypted)
    throw new PortalError(
      "UNAUTHENTICATED",
      "Enrollment link is invalid or expired.",
    );
  const step = checkedStep(decrypt(row.enrollmentEncrypted), code);
  const recoveryCodes = Array.from({ length: 8 }, () =>
    randomToken().slice(0, 20),
  );
  const passwordHash = await hashPassword(password);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const changed = await AdminAccount.updateOne(
        { _id: row._id, inviteHash: digest(token), status: "invited" },
        {
          $set: {
            status: "active",
            passwordHash,
            totpEncrypted: row.enrollmentEncrypted,
            lastTotpStep: step,
            recoveryHashes: recoveryCodes.map(digest),
          },
          $unset: { inviteHash: 1, inviteExpiresAt: 1, enrollmentEncrypted: 1 },
          $inc: { version: 1 },
        },
        { session },
      );
      if (!changed.modifiedCount)
        throw new PortalError("CONFLICT", "Enrollment was already completed.");
      await audit(
        {
          userId: String(row._id),
          role: row.role!,
          correlationId: randomUUID(),
        },
        "admin.enrolled",
        String(row._id),
        undefined,
        session,
      );
    });
    return { recoveryCodes };
  } finally {
    await session.endSession();
  }
}

export async function loginAdmin(
  email: string,
  password: string,
  code: string,
  ip: string,
) {
  await Promise.all([
    rateLimit(`login-email:${email}`, 10),
    rateLimit(`login-ip:${ip}`, 30),
  ]);
  const account = await AdminAccount.findOne({
    email,
    portal: "admin",
    status: "active",
  }).select("+passwordHash +totpEncrypted +lastTotpStep +recoveryHashes");
  if (
    !(await verifyPassword(password, account?.passwordHash)) ||
    !account?.totpEncrypted
  ) {
    throw new PortalError(
      "UNAUTHENTICATED",
      "Invalid credentials or verification code.",
    );
  }
  const selector: any = { _id: account._id, status: "active" };
  let update: any;
  if (/^\d{6}$/.test(code)) {
    const step = checkedStep(decrypt(account.totpEncrypted), code);
    selector.lastTotpStep = { $lt: step };
    update = { $set: { lastTotpStep: step } };
  } else {
    selector.recoveryHashes = digest(code);
    update = { $pull: { recoveryHashes: digest(code) } };
  }
  if (!(await AdminAccount.updateOne(selector, update)).modifiedCount) {
    throw new PortalError(
      "UNAUTHENTICATED",
      "Invalid or already used verification code.",
    );
  }
  const id = randomUUID(),
    refresh = `${id}.${randomToken()}`,
    now = new Date();
  await AdminSession.create({
    _id: id,
    familyId: id,
    accountId: account._id,
    refreshHash: digest(refresh),
    expiresAt: new Date(
      now.getTime() + ADMIN_SESSION_LIMITS.absoluteSeconds * 1000,
    ),
    lastSeenAt: now,
    createdAt: now,
  });
  try {
    await audit(
      { userId: String(account._id), role: account.role!, correlationId: id },
      "admin.sign_in",
      String(account._id),
    );
  } catch (error) {
    await AdminSession.updateOne(
      { _id: id },
      { $set: { revokedAt: new Date() } },
    );
    throw error;
  }
  return credentials(account, id, refresh);
}
function credentials(account: any, id: string, refresh: string) {
  return {
    ...signPortalAccessToken({
      userId: String(account._id),
      role: account.role,
      portal: "admin",
      sessionId: id,
    }),
    account: accountDto(account),
    refresh,
  };
}
export function setAdminCookie(res: Response, value: string) {
  res.cookie(ADMIN_COOKIE, value, {
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    path: "/",
    maxAge: ADMIN_SESSION_LIMITS.absoluteSeconds * 1000,
  });
}
export async function assertAdminSession(
  userId: string,
  sessionId: string,
  touch = true,
) {
  if (!mongoose.isValidObjectId(userId))
    throw new PortalError("UNAUTHENTICATED", "Invalid session.");
  const now = new Date(),
    cutoff = new Date(now.getTime() - ADMIN_SESSION_LIMITS.idleSeconds * 1000);
  const session = await AdminSession.findOne({
    _id: sessionId,
    accountId: userId,
    revokedAt: null,
    expiresAt: { $gt: now },
    lastSeenAt: { $gt: cutoff },
  });
  const account = await AdminAccount.findOne({ _id: userId, status: "active" });
  if (!session || !account)
    throw new PortalError("UNAUTHENTICATED", "Session ended. Sign in again.");
  if (touch)
    await AdminSession.updateOne(
      { _id: sessionId, revokedAt: null },
      { $set: { lastSeenAt: now } },
    );
  return account;
}
export function authenticateAdmin(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  authenticatePortal(req, res, (error) => {
    if (error) {
      next(error);
      return;
    }
    const actor = req.portalIdentity!;
    if (actor.portal !== "admin") {
      next(new PortalError("FORBIDDEN", "Admin session required."));
      return;
    }
    assertAdminSession(
      actor.userId,
      actor.sessionId,
      req.header("x-admin-interaction") === "1",
    )
      .then((account) => {
        if (account.role !== actor.role)
          throw new PortalError("UNAUTHENTICATED", "Session role has changed.");
        res.locals.admin = accountDto(account);
        next();
      })
      .catch(next);
  });
}
export async function refreshAdmin(value: string | undefined) {
  if (!value || value.length > 300)
    throw new PortalError("UNAUTHENTICATED", "Sign in again.");
  const id = value.split(".")[0];
  const row = await AdminSession.findById(id).select(
    "+refreshHash +usedHashes",
  );
  if (!row) throw new PortalError("UNAUTHENTICATED", "Sign in again.");
  const hash = digest(value);
  if (row.refreshHash !== hash) {
    if (row.usedHashes.includes(hash))
      await AdminSession.updateMany(
        { familyId: row.familyId },
        { $set: { revokedAt: new Date() } },
      );
    throw new PortalError("UNAUTHENTICATED", "Sign in again.");
  }
  // Background refresh cannot extend the idle timeout; only user-initiated requests do.
  const account = await assertAdminSession(String(row.accountId), id, false);
  const fresh = `${id}.${randomToken()}`;
  const changed = await AdminSession.updateOne(
    { _id: id, refreshHash: hash, revokedAt: null },
    {
      $set: { refreshHash: digest(fresh) },
      $push: { usedHashes: hash },
    },
  );
  if (!changed.modifiedCount) {
    await AdminSession.updateMany(
      { familyId: row.familyId },
      { $set: { revokedAt: new Date() } },
    );
    throw new PortalError(
      "UNAUTHENTICATED",
      "Concurrent refresh detected. Sign in again.",
    );
  }
  return credentials(account, id, fresh);
}

export async function requestRecovery(
  accountId: string,
  reason: string,
  actor: Actor,
) {
  if (actor.role !== "super_admin")
    throw new PortalError("FORBIDDEN", "Super admin required.");
  if (actor.userId === accountId)
    throw new PortalError(
      "FORBIDDEN",
      "Recovery requires two other super administrators.",
    );
  const account = await AdminAccount.findById(accountId);
  if (!account) throw new PortalError("NOT_FOUND", "Account not found.");
  const session = await mongoose.startSession();
  let result: { id: string; status: string };
  try {
    await session.withTransaction(async () => {
      const [row] = await AdminRecoveryRequest.create(
        [
          {
            accountId,
            requestedBy: actor.userId,
            reason,
            expiresAt: new Date(Date.now() + 24 * 3600_000),
          },
        ],
        { session },
      );
      await audit(
        actor,
        "admin.recovery_requested",
        accountId,
        reason,
        session,
      );
      result = { id: String(row._id), status: row.status! };
    });
    return result!;
  } finally {
    await session.endSession();
  }
}
export async function approveRecovery(id: string, actor: Actor) {
  if (actor.role !== "super_admin")
    throw new PortalError("FORBIDDEN", "Super admin required.");
  const token = randomToken(),
    session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const row = await AdminRecoveryRequest.findOne({
        _id: id,
        status: "pending",
        expiresAt: { $gt: new Date() },
        requestedBy: { $ne: actor.userId },
        accountId: { $ne: actor.userId },
      }).session(session);
      if (!row)
        throw new PortalError(
          "FORBIDDEN",
          "A different super admin must approve an unexpired request; the target cannot approve.",
        );
      if (
        !(await AdminAccount.exists({
          _id: row.requestedBy,
          role: "super_admin",
          status: "active",
        }).session(session))
      ) {
        throw new PortalError(
          "FORBIDDEN",
          "The requesting super admin is no longer active.",
        );
      }
      await AdminAccount.updateOne(
        { _id: row.accountId },
        {
          $set: {
            status: "invited",
            inviteHash: digest(token),
            inviteExpiresAt: new Date(Date.now() + 3600_000),
          },
          $unset: { passwordHash: 1, totpEncrypted: 1, enrollmentEncrypted: 1 },
          $inc: { version: 1 },
        },
        { session },
      );
      await AdminSession.updateMany(
        { accountId: row.accountId },
        { $set: { revokedAt: new Date() } },
        { session },
      );
      row.status = "approved";
      row.approvedBy = new mongoose.Types.ObjectId(actor.userId);
      await row.save({ session });
      await audit(
        actor,
        "admin.recovery_approved",
        String(row.accountId),
        row.reason,
        session,
      );
    });
    return { enrollmentToken: token, expiresInHours: 1 };
  } finally {
    await session.endSession();
  }
}
