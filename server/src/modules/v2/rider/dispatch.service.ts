import mongoose, { Schema, type Document } from "mongoose";
import { PortalError } from "@amicure/shared";
import { recordAudit } from "../../audit/service";
import { RIDER_PORTAL, V2Rider } from "./models";

export const OFFER_WINDOW_SECONDS = 45;

export interface IV2RiderAvailability extends Document {
  riderId: mongoose.Types.ObjectId;
  online: boolean;
  connected: boolean;
  zone: string;
  lat?: number;
  lng?: number;
  locationUpdatedAt?: Date;
  activeDeliveryId?: mongoose.Types.ObjectId | null;
  cashInHandPaise: number;
  updatedAt: Date;
}

const V2RiderAvailabilitySchema = new Schema<IV2RiderAvailability>(
  {
    riderId: { type: Schema.Types.ObjectId, ref: "V2Rider", required: true, unique: true, index: true },
    online: { type: Boolean, default: false, required: true, index: true },
    connected: { type: Boolean, default: false, required: true },
    zone: { type: String, default: "211001", required: true, index: true },
    lat: { type: Number },
    lng: { type: Number },
    locationUpdatedAt: { type: Date },
    activeDeliveryId: { type: Schema.Types.ObjectId, default: null, index: true },
    cashInHandPaise: { type: Number, default: 0, required: true },
  },
  { timestamps: true }
);

export const V2RiderAvailability =
  (mongoose.models.V2RiderAvailability as mongoose.Model<IV2RiderAvailability>) ||
  mongoose.model<IV2RiderAvailability>("V2RiderAvailability", V2RiderAvailabilitySchema);

export type OfferStatus = "PENDING" | "ACCEPTED" | "REJECTED" | "EXPIRED" | "CANCELLED";

export interface IV2DeliveryOffer extends Document {
  deliveryId: mongoose.Types.ObjectId;
  riderId: mongoose.Types.ObjectId;
  storeName: string;
  pickupZone: string;
  dropZone: string;
  isExpress: boolean;
  codAmountPaise: number;
  status: OfferStatus;
  expiresAt: Date;
  respondedAt?: Date;
  createdAt: Date;
}

const V2DeliveryOfferSchema = new Schema<IV2DeliveryOffer>(
  {
    deliveryId: { type: Schema.Types.ObjectId, required: true, index: true },
    riderId: { type: Schema.Types.ObjectId, ref: "V2Rider", required: true, index: true },
    storeName: { type: String, required: true },
    pickupZone: { type: String, required: true },
    dropZone: { type: String, required: true },
    isExpress: { type: Boolean, default: false, required: true },
    codAmountPaise: { type: Number, default: 0, required: true },
    status: {
      type: String,
      enum: ["PENDING", "ACCEPTED", "REJECTED", "EXPIRED", "CANCELLED"],
      default: "PENDING",
      required: true,
      index: true,
    },
    expiresAt: { type: Date, required: true, index: true },
    respondedAt: { type: Date },
  },
  { timestamps: true }
);

export const V2DeliveryOffer =
  (mongoose.models.V2DeliveryOffer as mongoose.Model<IV2DeliveryOffer>) ||
  mongoose.model<IV2DeliveryOffer>("V2DeliveryOffer", V2DeliveryOfferSchema);

export async function setRiderAvailability(
  riderId: string,
  online: boolean,
  coords?: { lat: number; lng: number }
) {
  const rider = await V2Rider.findById(riderId);
  if (!rider) {
    throw new PortalError("NOT_FOUND", "Rider account not found.");
  }
  if (rider.status !== "approved") {
    throw new PortalError("FORBIDDEN", "Only approved riders can go online.");
  }
  if (online && !rider.consentLocation) {
    throw new PortalError("FORBIDDEN", "Location consent is required before going online.");
  }

  const update: Record<string, unknown> = {
    online,
    connected: online,
    zone: rider.zone ?? "211001",
  };
  if (online && coords) {
    update.lat = coords.lat;
    update.lng = coords.lng;
    update.locationUpdatedAt = new Date();
  }

  const availability = await V2RiderAvailability.findOneAndUpdate(
    { riderId: rider._id },
    { $set: update },
    { upsert: true, new: true }
  );

  await recordAudit({
    actorId: riderId,
    actorRole: "rider",
    portal: RIDER_PORTAL,
    correlationId: new mongoose.Types.ObjectId().toString(),
    action: online ? "rider.availability.online" : "rider.availability.offline",
    resource: "V2RiderAvailability",
    resourceId: availability._id.toString(),
  });

  return {
    online: availability.online,
    zone: availability.zone,
    hasActiveDelivery: Boolean(availability.activeDeliveryId),
    locationUpdatedAt: availability.locationUpdatedAt?.toISOString() ?? null,
  };
}

export async function getCurrentOffer(riderId: string) {
  const now = new Date();
  await V2DeliveryOffer.updateMany(
    { riderId, status: "PENDING", expiresAt: { $lte: now } },
    { $set: { status: "EXPIRED", respondedAt: now } }
  );

  const offer = await V2DeliveryOffer.findOne({
    riderId,
    status: "PENDING",
    expiresAt: { $gt: now },
  }).sort({ createdAt: -1 });

  if (!offer) return null;

  return {
    offerId: offer._id.toString(),
    deliveryId: offer.deliveryId.toString(),
    storeName: offer.storeName,
    pickupZone: offer.pickupZone,
    dropZone: offer.dropZone,
    isExpress: offer.isExpress,
    codAmountPaise: offer.codAmountPaise,
    expiresAt: offer.expiresAt.toISOString(),
  };
}

export async function acceptDeliveryOffer(riderId: string, offerId: string) {
  const rider = await V2Rider.findById(riderId);
  if (!rider || rider.status !== "approved") {
    throw new PortalError("FORBIDDEN", "Only approved riders can accept offers.");
  }

  const now = new Date();
  // Atomic claim on the offer: must belong to rider, be PENDING, and not expired
  const offer = await V2DeliveryOffer.findOneAndUpdate(
    {
      _id: offerId,
      riderId: rider._id,
      status: "PENDING",
      expiresAt: { $gt: now },
    },
    { $set: { status: "ACCEPTED", respondedAt: now } },
    { new: true }
  );

  if (!offer) {
    throw new PortalError("CONFLICT", "Offer is expired, already consumed, or unavailable.");
  }

  // Atomic active-assignment guard: rider must be online and have no activeDeliveryId
  const availability = await V2RiderAvailability.findOneAndUpdate(
    {
      riderId: rider._id,
      online: true,
      activeDeliveryId: null,
    },
    { $set: { activeDeliveryId: offer.deliveryId } },
    { new: true }
  );

  if (!availability) {
    // Rollback offer acceptance if rider already has an active delivery or went offline
    await V2DeliveryOffer.updateOne(
      { _id: offer._id },
      { $set: { status: "CANCELLED", respondedAt: new Date() } }
    );
    throw new PortalError("CONFLICT", "Rider is offline or already has an active delivery.");
  }

  await recordAudit({
    actorId: riderId,
    actorRole: "rider",
    portal: RIDER_PORTAL,
    correlationId: new mongoose.Types.ObjectId().toString(),
    action: "rider.offer.accepted",
    resource: "V2DeliveryOffer",
    resourceId: offer._id.toString(),
  });

  return {
    deliveryId: offer.deliveryId.toString(),
    status: "ASSIGNED",
  };
}

export async function rejectDeliveryOffer(riderId: string, offerId: string) {
  const offer = await V2DeliveryOffer.findOneAndUpdate(
    {
      _id: offerId,
      riderId,
      status: "PENDING",
    },
    { $set: { status: "REJECTED", respondedAt: new Date() } },
    { new: true }
  );

  if (!offer) {
    throw new PortalError("NOT_FOUND", "Pending offer not found.");
  }

  return { offerId: offer._id.toString(), status: "REJECTED" };
}
