import {saveCustody} from "../../v4/readiness";
import { createHash, timingSafeEqual } from "crypto";
import mongoose, { Schema, type Document } from "mongoose";
import { PortalError } from "@amicure/shared";
import { consumeRateLimit } from "../../../lib/redis";
import { recordAudit } from "../../audit/service";
import { RIDER_PORTAL } from "./models";
import { V2RiderAvailability } from "./dispatch.service";

export type DeliveryState =
  | "ASSIGNED"
  | "TRAVELLING_TO_PHARMACY"
  | "AT_PHARMACY"
  | "PICKED_UP"
  | "OUT_FOR_DELIVERY"
  | "AT_CUSTOMER"
  | "DELIVERED";

export type OperationalReadiness =
  | "PREPARING"
  | "READY_FOR_PICKUP"
  | "ON_HOLD"
  | "DELAYED"
  | "CANCELLED";

export interface IDeliveryStop {
  stopIndex: number;
  pharmacyId: string;
  storeName: string;
  pickupZone: string;
  pickupCodeHash: string;
  pickupCodeExpiresAt: Date;
  pickupVerifiedAt?: Date;
}

export interface IV2Delivery extends Document {
  orderId: mongoose.Types.ObjectId;
  riderId: mongoose.Types.ObjectId;
  state: DeliveryState;
  readinessState: OperationalReadiness;
  readinessRevision: number;
  packageCount: number;
  handlingInstructions?: string;
  holdReasonCategory?: string;
  version: number;
  stops: IDeliveryStop[];
  dropZone: string;
  dropInstructions?: string;
  codAmountPaise: number;
  customerOtpHash: string;
  customerOtpExpiresAt: Date;
  customerOtpAttempts: number;
  customerOtpLocked: boolean;
  deliveredAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const DeliveryStopSchema = new Schema<IDeliveryStop>(
  {
    stopIndex: { type: Number, required: true },
    pharmacyId: { type: String, required: true },
    storeName: { type: String, required: true },
    pickupZone: { type: String, required: true },
    pickupCodeHash: { type: String, required: true },
    pickupCodeExpiresAt: { type: Date, required: true },
    pickupVerifiedAt: { type: Date },
  },
  { _id: false }
);

const V2DeliverySchema = new Schema<IV2Delivery>(
  {
    orderId: { type: Schema.Types.ObjectId, required: true, unique: true, index: true },
    riderId: { type: Schema.Types.ObjectId, ref: "V2Rider", required: true, index: true },
    state: {
      type: String,
      enum: [
        "ASSIGNED",
        "TRAVELLING_TO_PHARMACY",
        "AT_PHARMACY",
        "PICKED_UP",
        "OUT_FOR_DELIVERY",
        "AT_CUSTOMER",
        "DELIVERED",
      ],
      default: "ASSIGNED",
      required: true,
    },
    readinessState: {
      type: String,
      enum: ["PREPARING", "READY_FOR_PICKUP", "ON_HOLD", "DELAYED", "CANCELLED"],
      default: "READY_FOR_PICKUP",
      required: true,
    },
    readinessRevision: { type: Number, default: 1, required: true },
    packageCount: { type: Number, default: 1, required: true },
    handlingInstructions: { type: String },
    holdReasonCategory: { type: String },
    version: { type: Number, default: 1, required: true },
    stops: { type: [DeliveryStopSchema], required: true },
    dropZone: { type: String, required: true },
    dropInstructions: { type: String },
    codAmountPaise: { type: Number, default: 0, required: true },
    customerOtpHash: { type: String, required: true },
    customerOtpExpiresAt: { type: Date, required: true },
    customerOtpAttempts: { type: Number, default: 0, required: true },
    customerOtpLocked: { type: Boolean, default: false, required: true },
    deliveredAt: { type: Date },
  },
  { timestamps: true }
);

export const V2Delivery =
  (mongoose.models.V2Delivery as mongoose.Model<IV2Delivery>) ||
  mongoose.model<IV2Delivery>("V2Delivery", V2DeliverySchema);

function hashCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

function codesMatch(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

const ALLOWED_TRANSITIONS: Record<DeliveryState, DeliveryState[]> = {
  ASSIGNED: ["TRAVELLING_TO_PHARMACY"],
  TRAVELLING_TO_PHARMACY: ["AT_PHARMACY"],
  AT_PHARMACY: [], // Must use pickup-verify
  PICKED_UP: ["OUT_FOR_DELIVERY"],
  OUT_FOR_DELIVERY: ["AT_CUSTOMER"],
  AT_CUSTOMER: [], // Must use deliver (customer OTP)
  DELIVERED: [],
};

export function toRiderDeliveryDto(d: IV2Delivery) {
  return {
    deliveryId: d._id.toString(),
    orderId: d.orderId.toString(),
    state: d.state,
    readinessState: d.readinessState,
    readinessRevision: d.readinessRevision,
    packageCount: d.packageCount,
    handlingInstructions: d.handlingInstructions ?? null,
    holdReasonCategory: d.holdReasonCategory ?? null,
    version: d.version,
    dropZone: d.dropZone,
    dropInstructions: d.dropInstructions ?? null,
    codAmountPaise: d.codAmountPaise,
    customerOtpLocked: d.customerOtpLocked,
    stops: d.stops.map((s) => ({
      stopIndex: s.stopIndex,
      storeName: s.storeName,
      pickupZone: s.pickupZone,
      pickupVerified: Boolean(s.pickupVerifiedAt),
    })),
  };
}

export async function getActiveDelivery(riderId: string) {
  const delivery = await V2Delivery.findOne({
    riderId,
    state: { $ne: "DELIVERED" },
  }).sort({ createdAt: -1 });
  return delivery ? toRiderDeliveryDto(delivery) : null;
}

export async function transitionDeliveryState(
  riderId: string,
  deliveryId: string,
  nextState: DeliveryState,
  expectedVersion: number
) {
  const delivery = await V2Delivery.findOne({ _id: deliveryId, riderId });
  if (!delivery) {
    throw new PortalError("NOT_FOUND", "Delivery assignment not found.");
  }
  if (delivery.version !== expectedVersion) {
    throw new PortalError("VERSION_CONFLICT", "Delivery was updated elsewhere. Please refresh.");
  }
  if (!ALLOWED_TRANSITIONS[delivery.state].includes(nextState)) {
    throw new PortalError(
      "CONFLICT",
      `Cannot transition from ${delivery.state} to ${nextState}.`
    );
  }
  if (nextState === "OUT_FOR_DELIVERY" && delivery.stops.some((s) => !s.pickupVerifiedAt)) {
    throw new PortalError("FORBIDDEN", "All pharmacy pickups must be verified first.");
  }

  delivery.state = nextState;
  delivery.version += 1;
  await delivery.save();

  await recordAudit({
    actorId: riderId,
    actorRole: "rider",
    portal: RIDER_PORTAL,
    correlationId: new mongoose.Types.ObjectId().toString(),
    action: `rider.delivery.transition.${nextState.toLowerCase()}`,
    resource: "V2Delivery",
    resourceId: delivery._id.toString(),
  });

  return toRiderDeliveryDto(delivery);
}

export async function verifyPickupCode(
  riderId: string,
  deliveryId: string,
  stopIndex: number,
  code: string
) {
  await consumeRateLimit(`v2:rider:pickup:${riderId}:${deliveryId}`, 10, 300);

  const delivery = await V2Delivery.findOne({ _id: deliveryId, riderId });
  if (!delivery) {
    throw new PortalError("NOT_FOUND", "Delivery assignment not found.");
  }
  if (delivery.state !== "AT_PHARMACY") {
    throw new PortalError("CONFLICT", "Rider must be at the pharmacy to verify pickup.");
  }
  if (delivery.readinessState !== "READY_FOR_PICKUP") {
    throw new PortalError("CONFLICT", "Pharmacy preparation is pending; contact dispatch.");
  }

  if (delivery.stops.length > 3) {
    throw new PortalError("VALIDATION_ERROR", "Emergency multi-stop delivery cannot exceed 3 stores.");
  }

  const stop = delivery.stops.find((s) => s.stopIndex === stopIndex);
  if (!stop) {
    throw new PortalError("NOT_FOUND", "Fulfilment leg not found.");
  }
  const hasPriorUnverified = delivery.stops.some(
    (s) => s.stopIndex < stopIndex && !s.pickupVerifiedAt
  );
  if (hasPriorUnverified) {
    throw new PortalError("CONFLICT", "Previous pharmacy pickup stop must be verified first.");
  }
  if (stop.pickupVerifiedAt) {
    throw new PortalError("CONFLICT", "Pickup code already consumed for this leg.");
  }
  if (stop.pickupCodeExpiresAt.getTime() <= Date.now()) {
    throw new PortalError("CONFLICT", "Pickup code has expired.");
  }
  if (!codesMatch(hashCode(code.trim()), stop.pickupCodeHash)) {
    throw new PortalError("VALIDATION_ERROR", "Incorrect pharmacy pickup code.");
  }

  stop.pickupVerifiedAt = new Date();
  if (delivery.stops.every((s) => Boolean(s.pickupVerifiedAt))) {
    delivery.state = "PICKED_UP";
  }
  delivery.version += 1;
  await saveCustody(delivery,delivery.version-1);

  return toRiderDeliveryDto(delivery);
}

export async function completeDeliveryWithOtp(
  riderId: string,
  deliveryId: string,
  otp: string
) {
  await consumeRateLimit(`v2:rider:otp-deliver:${riderId}:${deliveryId}`, 10, 300);

  const delivery = await V2Delivery.findOne({ _id: deliveryId, riderId });
  if (!delivery) {
    throw new PortalError("NOT_FOUND", "Delivery assignment not found.");
  }
  if (delivery.state !== "AT_CUSTOMER") {
    throw new PortalError("CONFLICT", "Delivery must be at customer location.");
  }
  if (delivery.readinessState === "ON_HOLD" || delivery.readinessState === "CANCELLED") {
    throw new PortalError(
      "CONFLICT",
      "Delivery is on hold. Contact dispatch support or return package to pharmacy."
    );
  }
  if (delivery.stops.some((s) => !s.pickupVerifiedAt)) {
    throw new PortalError("FORBIDDEN", "Cannot complete delivery with unverified pickups.");
  }
  if (delivery.customerOtpLocked) {
    throw new PortalError("FORBIDDEN", "Customer OTP verification is locked after 5 failed attempts.");
  }
  if (delivery.customerOtpExpiresAt.getTime() <= Date.now()) {
    throw new PortalError("CONFLICT", "Customer delivery OTP has expired.");
  }

  if (!codesMatch(hashCode(otp.trim()), delivery.customerOtpHash)) {
    delivery.customerOtpAttempts += 1;
    if (delivery.customerOtpAttempts >= 5) {
      delivery.customerOtpLocked = true;
    }
    await delivery.save();
    throw new PortalError("VALIDATION_ERROR", "Incorrect customer delivery OTP.");
  }

  delivery.state = "DELIVERED";
  delivery.deliveredAt = new Date();
  delivery.version += 1;
  await saveCustody(delivery,delivery.version-1);

  await V2RiderAvailability.updateOne(
    { riderId },
    { $set: { activeDeliveryId: null } }
  );

  await recordAudit({
    actorId: riderId,
    actorRole: "rider",
    portal: RIDER_PORTAL,
    correlationId: new mongoose.Types.ObjectId().toString(),
    action: "rider.delivery.completed",
    resource: "V2Delivery",
    resourceId: delivery._id.toString(),
  });

  return toRiderDeliveryDto(delivery);
}

export async function applyReadinessUpdate(
  deliveryId: string,
  input: {
    readinessState: OperationalReadiness;
    readinessRevision: number;
    holdReasonCategory?: string;
  }
) {
  const delivery = await V2Delivery.findById(deliveryId);
  if (!delivery) {
    throw new PortalError("NOT_FOUND", "Delivery assignment not found.");
  }

  // Reconcile revisions: an older READY event cannot overwrite a newer ON_HOLD/CANCELLED state.
  if (input.readinessRevision <= delivery.readinessRevision) {
    return { applied: false, delivery: toRiderDeliveryDto(delivery) };
  }

  delivery.readinessState = input.readinessState;
  delivery.readinessRevision = input.readinessRevision;
  if (input.holdReasonCategory) {
    delivery.holdReasonCategory = input.holdReasonCategory;
  }
  delivery.version += 1;
  await delivery.save();

  const isPostPickup =
    delivery.state === "PICKED_UP" ||
    delivery.state === "OUT_FOR_DELIVERY" ||
    delivery.state === "AT_CUSTOMER";

  if (input.readinessState === "ON_HOLD" && isPostPickup) {
    await recordAudit({
      actorId: "system",
      actorRole: "system",
      portal: RIDER_PORTAL,
      correlationId: new mongoose.Types.ObjectId().toString(),
      action: "rider.delivery.clinical_hold_after_pickup",
      resource: "V2Delivery",
      resourceId: delivery._id.toString(),
    });
  }

  return { applied: true, delivery: toRiderDeliveryDto(delivery) };
}
