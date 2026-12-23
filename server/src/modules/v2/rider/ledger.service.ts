import mongoose, { Schema, type Document } from "mongoose";
import { PortalError } from "@amicure/shared";
import { recordAudit } from "../../audit/service";
import { RIDER_PORTAL } from "./models";
import { V2Delivery } from "./delivery.service";
import { V2RiderAvailability } from "./dispatch.service";

export type LedgerEntryType = "COD_COLLECTION" | "ADMIN_SETTLEMENT";

export interface IV2RiderCashLedger extends Document {
  riderId: mongoose.Types.ObjectId;
  deliveryId?: mongoose.Types.ObjectId;
  entryType: LedgerEntryType;
  amountPaise: number; // positive for COD_COLLECTION, negative for ADMIN_SETTLEMENT
  idempotencyKey: string;
  createdAt: Date;
}

const V2RiderCashLedgerSchema = new Schema<IV2RiderCashLedger>(
  {
    riderId: { type: Schema.Types.ObjectId, ref: "V2Rider", required: true, index: true },
    deliveryId: { type: Schema.Types.ObjectId, index: true },
    entryType: {
      type: String,
      enum: ["COD_COLLECTION", "ADMIN_SETTLEMENT"],
      required: true,
    },
    amountPaise: { type: Number, required: true },
    idempotencyKey: { type: String, required: true, unique: true },
  },
  { timestamps: true }
);

export const V2RiderCashLedger =
  (mongoose.models.V2RiderCashLedger as mongoose.Model<IV2RiderCashLedger>) ||
  mongoose.model<IV2RiderCashLedger>("V2RiderCashLedger", V2RiderCashLedgerSchema);

export type DeliveryFailureReason =
  | "CUSTOMER_UNAVAILABLE"
  | "PHARMACY_PICKUP_FAILED"
  | "DELIVERY_FAILED_AFTER_PICKUP"
  | "COD_MISMATCH";

export interface IV2DeliveryException extends Document {
  deliveryId: mongoose.Types.ObjectId;
  riderId: mongoose.Types.ObjectId;
  reason: DeliveryFailureReason;
  notes?: string;
  resolved: boolean;
  createdAt: Date;
}

const V2DeliveryExceptionSchema = new Schema<IV2DeliveryException>(
  {
    deliveryId: { type: Schema.Types.ObjectId, required: true, index: true },
    riderId: { type: Schema.Types.ObjectId, ref: "V2Rider", required: true, index: true },
    reason: {
      type: String,
      enum: [
        "CUSTOMER_UNAVAILABLE",
        "PHARMACY_PICKUP_FAILED",
        "DELIVERY_FAILED_AFTER_PICKUP",
        "COD_MISMATCH",
      ],
      required: true,
    },
    notes: { type: String },
    resolved: { type: Boolean, default: false, required: true },
  },
  { timestamps: true }
);

export const V2DeliveryException =
  (mongoose.models.V2DeliveryException as mongoose.Model<IV2DeliveryException>) ||
  mongoose.model<IV2DeliveryException>("V2DeliveryException", V2DeliveryExceptionSchema);

export async function recordCodCollection(
  riderId: string,
  deliveryId: string,
  collectedPaise: number
) {
  const delivery = await V2Delivery.findOne({ _id: deliveryId, riderId });
  if (!delivery) {
    throw new PortalError("NOT_FOUND", "Delivery assignment not found.");
  }
  if (delivery.codAmountPaise <= 0) {
    throw new PortalError("CONFLICT", "Prepaid orders do not require COD collection.");
  }

  if (collectedPaise !== delivery.codAmountPaise) {
    await V2DeliveryException.create({
      deliveryId: delivery._id,
      riderId: delivery.riderId,
      reason: "COD_MISMATCH",
      notes: `Expected ${delivery.codAmountPaise} paise, collected ${collectedPaise} paise.`,
      resolved: false,
    });
    throw new PortalError(
      "CONFLICT",
      "Collected COD amount does not match authoritative payable amount. Exception recorded."
    );
  }

  const idempotencyKey = `cod:${deliveryId}:${riderId}`;
  const existing = await V2RiderCashLedger.findOne({ idempotencyKey });
  if (existing) {
    return {
      ledgerId: existing._id.toString(),
      amountPaise: existing.amountPaise,
      idempotent: true,
    };
  }

  const entry = await V2RiderCashLedger.create({
    riderId: delivery.riderId,
    deliveryId: delivery._id,
    entryType: "COD_COLLECTION",
    amountPaise: delivery.codAmountPaise,
    idempotencyKey,
  });

  await V2RiderAvailability.updateOne(
    { riderId },
    { $inc: { cashInHandPaise: delivery.codAmountPaise } }
  );

  await recordAudit({
    actorId: riderId,
    actorRole: "rider",
    portal: RIDER_PORTAL,
    correlationId: new mongoose.Types.ObjectId().toString(),
    action: "rider.cod.collected",
    resource: "V2RiderCashLedger",
    resourceId: entry._id.toString(),
  });

  return {
    ledgerId: entry._id.toString(),
    amountPaise: entry.amountPaise,
    idempotent: false,
  };
}

export async function getRiderCashSummary(riderId: string) {
  const entries = await V2RiderCashLedger.find({ riderId }).sort({ createdAt: -1 }).limit(50);
  const cashInHandPaise = entries.reduce((sum, e) => sum + e.amountPaise, 0);

  return {
    cashInHandPaise,
    currency: "INR",
    entries: entries.map((e) => ({
      id: e._id.toString(),
      entryType: e.entryType,
      amountPaise: e.amountPaise,
      deliveryId: e.deliveryId?.toString() ?? null,
      createdAt: e.createdAt.toISOString(),
    })),
  };
}

export async function reportDeliveryFailure(
  riderId: string,
  deliveryId: string,
  reason: DeliveryFailureReason,
  notes?: string
) {
  const delivery = await V2Delivery.findOne({ _id: deliveryId, riderId });
  if (!delivery) {
    throw new PortalError("NOT_FOUND", "Delivery assignment not found.");
  }

  const exception = await V2DeliveryException.create({
    deliveryId: delivery._id,
    riderId: delivery.riderId,
    reason,
    notes: notes?.trim(),
    resolved: false,
  });

  await recordAudit({
    actorId: riderId,
    actorRole: "rider",
    portal: RIDER_PORTAL,
    correlationId: new mongoose.Types.ObjectId().toString(),
    action: `rider.delivery.failed.${reason.toLowerCase()}`,
    resource: "V2DeliveryException",
    resourceId: exception._id.toString(),
  });

  return {
    exceptionId: exception._id.toString(),
    reason: exception.reason,
    resolved: exception.resolved,
  };
}
