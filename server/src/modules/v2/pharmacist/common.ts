import { createHash, randomBytes } from "node:crypto";
import mongoose from "mongoose";
import { PortalError, redact } from "@amicure/shared";
import { AuditRecord } from "../../audit/model";
import { PharmacyReceipt, PharmacyRate } from "./models";
import { hashRequest } from "../../idempotency/service";
export const digest = (v: string) =>
  createHash("sha256").update(v).digest("hex");
export const secret = () => randomBytes(32).toString("base64url");
export const objectId = (v: string) => {
  if (!/^[a-f\d]{24}$/i.test(v))
    throw new PortalError("VALIDATION_ERROR", "Invalid record identifier.");
  return new mongoose.Types.ObjectId(v);
};
export type PharmacyActor = {
  id: string;
  storeId: string;
  role: "store_staff" | "pharmacist";
  owner: boolean;
  correlationId: string;
};
export async function audit(
  actor: PharmacyActor,
  action: string,
  resource: string,
  resourceId: string,
  reason?: string,
  session?: mongoose.ClientSession,
) {
  await AuditRecord.create(
    [
      {
        portal: "pharmacist",
        actorId: actor.id,
        actorRole: actor.role,
        action,
        resource,
        resourceId,
        reason: reason ? redact(reason) : null,
        correlationId: actor.correlationId,
        at: new Date(),
      },
    ],
    { session },
  );
}
export async function rateLimit(key: string, limit = 10, windowMs = 900000) {
  const window = Math.floor(Date.now() / windowMs);
  const r = await PharmacyRate.findOneAndUpdate(
    { _id: digest(`${key}:${window}`) },
    {
      $inc: { count: 1 },
      $setOnInsert: { expiresAt: new Date((window + 1) * windowMs) },
    },
    { new: true, upsert: true },
  );
  if (r.count > limit)
    throw new PortalError(
      "RATE_LIMITED",
      "Too many attempts. Try again later.",
    );
}
export async function mutate<T>(
  actor: PharmacyActor,
  key: string,
  scope: string,
  input: unknown,
  fn: (s: mongoose.ClientSession) => Promise<T>,
): Promise<T> {
  const id = `${actor.id}:${actor.storeId}:${scope}:${key}`,
    hash = hashRequest(input);
  const s = await mongoose.startSession();
  let result: T;
  try {
    await s.withTransaction(async () => {
      const old = await PharmacyReceipt.findById(id).session(s);
      if (old) {
        if (old.hash !== hash)
          throw new PortalError(
            "IDEMPOTENCY_CONFLICT",
            "This key belongs to a different request.",
          );
        result = old.result;
        return;
      }
      result = await fn(s);
      await PharmacyReceipt.create([{ _id: id, hash, result }], { session: s });
    });
    return result!;
  } catch (e: any) {
    if (e.code === 11000) {
      const r = await PharmacyReceipt.findById(id);
      if (r?.hash === hash) return r.result;
      throw new PortalError(
        "CONFLICT",
        "The record changed or already exists. Refresh first.",
      );
    }
    throw e;
  } finally {
    await s.endSession();
  }
}
export function clinical(actor: PharmacyActor) {
  if (actor.role !== "pharmacist")
    throw new PortalError(
      "FORBIDDEN",
      "Only an approved pharmacist can review prescriptions.",
    );
}
