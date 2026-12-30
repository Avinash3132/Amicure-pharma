import { createHash, timingSafeEqual } from "crypto";
import mongoose, { Schema, type Document } from "mongoose";
import { PortalError } from "@amicure/shared";
import { consumeRateLimit } from "../../../lib/redis";
import { recordAudit } from "../../audit/service";
import { RIDER_PORTAL, V2Rider } from "./models";

export type V4TaskType = "NGO_PICKUP" | "LAB_COURIER";

export type V4TaskState =
  | "OFFERED"
  | "ASSIGNED"
  | "AT_PICKUP"
  | "IN_CUSTODY"
  | "AT_DESTINATION"
  | "HANDED_OVER"
  | "EXCEPTION"
  | "RETURN_REQUIRED"
  | "RETURNED"
  | "CANCELLED";

export interface IV4LogisticsTask extends Document {
  taskType: V4TaskType;
  opaqueRef: string;
  state: V4TaskState;
  revision: number;
  assignedRiderId?: mongoose.Types.ObjectId | null;
  partnerId: string;
  zone: string;
  windowLabel: string;
  packageCount: number;
  sealedPackageId: string;
  handlingCode: string;
  pickupLabel: string;
  destinationLabel: string;
  pickupProofHash: string;
  handoverProofHash: string;
  proofExpiresAt: Date;
  failedAttempts: number;
  sealIntact: boolean;
  idempotencyKeys: string[];
  createdAt: Date;
  updatedAt: Date;
}

const V4LogisticsTaskSchema = new Schema<IV4LogisticsTask>(
  {
    taskType: { type: String, enum: ["NGO_PICKUP", "LAB_COURIER"], required: true },
    opaqueRef: { type: String, required: true, unique: true },
    state: {
      type: String,
      enum: [
        "OFFERED",
        "ASSIGNED",
        "AT_PICKUP",
        "IN_CUSTODY",
        "AT_DESTINATION",
        "HANDED_OVER",
        "EXCEPTION",
        "RETURN_REQUIRED",
        "RETURNED",
        "CANCELLED",
      ],
      default: "OFFERED",
      required: true,
    },
    revision: { type: Number, default: 1, required: true },
    assignedRiderId: { type: Schema.Types.ObjectId, ref: "V2Rider", default: null, index: true },
    partnerId: { type: String, required: true },
    zone: { type: String, required: true, index: true },
    windowLabel: { type: String, required: true },
    packageCount: { type: Number, default: 1, required: true },
    sealedPackageId: { type: String, required: true },
    handlingCode: { type: String, required: true },
    pickupLabel: { type: String, required: true },
    destinationLabel: { type: String, required: true },
    pickupProofHash: { type: String, required: true },
    handoverProofHash: { type: String, required: true },
    proofExpiresAt: { type: Date, required: true },
    failedAttempts: { type: Number, default: 0, required: true },
    sealIntact: { type: Boolean, default: true, required: true },
    idempotencyKeys: { type: [String], default: [] },
  },
  { timestamps: true,optimisticConcurrency:true }
);

export const V4LogisticsTask =
  (mongoose.models.V4LogisticsTask as mongoose.Model<IV4LogisticsTask>) ||
  mongoose.model<IV4LogisticsTask>("V4LogisticsTask", V4LogisticsTaskSchema);

function hashProof(val: string): string {
  return createHash("sha256").update(val.trim()).digest("hex");
}

function proofsMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/** Strict allowlist DTO: excludes all clinical, diagnostic, ABHA, and patient PII fields. */
export function toV4TaskDto(t: IV4LogisticsTask) {
  return {
    taskId: t._id.toString(),
    taskType: t.taskType,
    opaqueRef: t.opaqueRef,
    state: t.state,
    revision: t.revision,
    zone: t.zone,
    windowLabel: t.windowLabel,
    packageCount: t.packageCount,
    sealedPackageId: t.sealedPackageId,
    handlingCode: t.handlingCode,
    pickupLabel: t.pickupLabel,
    destinationLabel: t.destinationLabel,
    sealIntact: t.sealIntact,
    updatedAt: t.updatedAt.toISOString(),
  };
}

export function isV4CommunityEnabled(): boolean {
  return ["development","test"].includes(process.env.NODE_ENV??"") && process.env.FLAG_V4_COMMUNITY_TASKS === "true";
}

export async function listV4Tasks(riderId: string, labQualified = false) {
  if (!isV4CommunityEnabled()) {
    return [];
  }
  const allowedTypes: V4TaskType[] = labQualified
    ? ["NGO_PICKUP", "LAB_COURIER"]
    : ["NGO_PICKUP"];

  const tasks = await V4LogisticsTask.find({
    taskType: { $in: allowedTypes },
    $or: [{ assignedRiderId: riderId }, { state: "OFFERED", assignedRiderId: null }],
  }).sort({ createdAt: -1 });

  return tasks.map(toV4TaskDto);
}

export async function getV4TaskById(riderId: string, taskId: string, labQualified = false) {
  if (!isV4CommunityEnabled()) {
    throw new PortalError("FORBIDDEN", "V4 community logistics is currently disabled.");
  }
  const task = await V4LogisticsTask.findById(taskId);
  if (!task) {
    throw new PortalError("NOT_FOUND", "Task not found.");
  }
  if (task.taskType === "LAB_COURIER" && !labQualified) {
    throw new PortalError("FORBIDDEN", "Lab courier qualification required.");
  }
  if (task.assignedRiderId && task.assignedRiderId.toString() !== riderId) {
    throw new PortalError("FORBIDDEN", "Task is assigned to another rider.");
  }
  return toV4TaskDto(task);
}

export async function transitionV4Task(
  riderId: string,
  taskId: string,
  action: "accept" | "decline" | "arrive" | "pickup" | "handover" | "exception" | "return",
  input: {
    expectedRevision: number;
    idempotencyKey: string;
    proofCode?: string;
    packageCount?: number;
    sealIntact?: boolean;
    reason?: string;
  }
) {
  if (!isV4CommunityEnabled()) {
    throw new PortalError("FORBIDDEN", "V4 community logistics is currently disabled.");
  }
  await consumeRateLimit(`v2:rider:v4:${riderId}:${taskId}`, 20, 60);

  const rider = await V2Rider.findById(riderId).select("status");
  if (!rider || rider.status !== "approved") {
    throw new PortalError("FORBIDDEN", "Only approved riders can perform V4 task actions.");
  }

  const task = await V4LogisticsTask.findById(taskId);
  if (!task) {
    throw new PortalError("NOT_FOUND", "Task not found.");
  }
  const receipt=hashProof(JSON.stringify([riderId,action,input]));
  if (task.idempotencyKeys.includes(receipt)) {
    return toV4TaskDto(task);
  }
  if(task.idempotencyKeys.includes(hashProof(riderId+":"+input.idempotencyKey)))throw new PortalError("CONFLICT","Key belongs to a different command.");
  if (task.revision !== input.expectedRevision) {
    throw new PortalError("VERSION_CONFLICT", "Task state changed. Refreshing latest state.");
  }

  if (action === "accept") {
    if (task.state !== "OFFERED" || task.assignedRiderId) {
      throw new PortalError("CONFLICT", "Task is no longer available.");
    }
    task.assignedRiderId = rider._id;
    task.state = "ASSIGNED";
  } else {
    if (!task.assignedRiderId || task.assignedRiderId.toString() !== riderId) {
      throw new PortalError("FORBIDDEN", "You do not own this task.");
    }
    if (action === "decline") {
      if (task.state !== "ASSIGNED") throw new PortalError("CONFLICT", "Cannot decline now.");
      task.assignedRiderId = null;
      task.state = "OFFERED";
    } else if (action === "arrive") {
      if (task.state === "ASSIGNED") task.state = "AT_PICKUP";
      else if (task.state === "IN_CUSTODY") task.state = "AT_DESTINATION";
      else throw new PortalError("CONFLICT", "Invalid arrival state.");
    } else if (action === "pickup") {
      if (task.state !== "AT_PICKUP") throw new PortalError("CONFLICT", "Must be at pickup.");
      if (input.sealIntact === false) {
        task.sealIntact = false;
        task.state = "EXCEPTION";
      } else {
        if (
          !input.proofCode ||
          task.proofExpiresAt.getTime() <= Date.now() ||
          !proofsMatch(hashProof(input.proofCode), task.pickupProofHash)
        ) {
          task.failedAttempts += 1;
          await task.save();
          throw new PortalError("VALIDATION_ERROR", "Invalid or expired pickup proof.");
        }
        if (input.packageCount !== undefined && input.packageCount !== task.packageCount) {
          throw new PortalError("VALIDATION_ERROR", "Package count mismatch.");
        }
        task.state = "IN_CUSTODY";
      }
    } else if (action === "handover") {
      if (task.state !== "AT_DESTINATION") throw new PortalError("CONFLICT", "Must be at destination.");
      if (
        !input.proofCode ||
        task.proofExpiresAt.getTime() <= Date.now() ||
        !proofsMatch(hashProof(input.proofCode), task.handoverProofHash)
      ) {
        task.failedAttempts += 1;
        await task.save();
        throw new PortalError("VALIDATION_ERROR", "Invalid or expired handover proof.");
      }
      task.state = "HANDED_OVER";
    } else if (action === "exception") {
      task.state = "EXCEPTION";
    } else if (action === "return") {
      if (task.state !== "EXCEPTION" && task.state !== "RETURN_REQUIRED") {
        throw new PortalError("CONFLICT", "Task is not in a returnable exception state.");
      }
      task.state = "RETURNED";
    }
  }

  task.revision += 1;
  task.idempotencyKeys.push(receipt,hashProof(riderId+":"+input.idempotencyKey));
  await task.save();

  await recordAudit({
    actorId: riderId,
    actorRole: "rider",
    portal: RIDER_PORTAL,
    correlationId: new mongoose.Types.ObjectId().toString(),
    action: `rider.v4.task.${action}`,
    resource: "V4LogisticsTask",
    resourceId: task._id.toString(),
  });

  return toV4TaskDto(task);
}
