import mongoose, { Schema, type Document } from "mongoose";
import { PortalError } from "@amicure/shared";
import { consumeRateLimit } from "../../../lib/redis";
import { V2Rider } from "./models";
import { V2RiderAvailability } from "./dispatch.service";

const LOCATION_TTL_SECONDS = 3600; // 1 hour ephemeral operational TTL
const MAX_ACCURACY_METERS = 250;
const MAX_AGE_MS = 120_000;
const MAX_PLAUSIBLE_SPEED_KMH = 120;

export interface IV2RiderLocation extends Document {
  riderId: mongoose.Types.ObjectId;
  deliveryId?: mongoose.Types.ObjectId;
  lat: number;
  lng: number;
  accuracyMeters: number;
  recordedAt: Date;
  expiresAt: Date;
}

const V2RiderLocationSchema = new Schema<IV2RiderLocation>(
  {
    riderId: { type: Schema.Types.ObjectId, ref: "V2Rider", required: true, index: true },
    deliveryId: { type: Schema.Types.ObjectId, index: true },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    accuracyMeters: { type: Number, required: true },
    recordedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
  },
  { timestamps: true }
);

export const V2RiderLocation =
  (mongoose.models.V2RiderLocation as mongoose.Model<IV2RiderLocation>) ||
  mongoose.model<IV2RiderLocation>("V2RiderLocation", V2RiderLocationSchema);

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function recordRiderLocation(
  riderId: string,
  input: {
    lat: number;
    lng: number;
    accuracyMeters: number;
    recordedAt: string;
    deliveryId?: string;
  }
) {
  await consumeRateLimit(`v2:rider:loc:${riderId}`, 30, 60);

  const rider = await V2Rider.findById(riderId).select("status consentLocation");
  if (!rider || rider.status !== "approved") {
    throw new PortalError("FORBIDDEN", "Only approved riders can submit location updates.");
  }
  if (!rider.consentLocation) {
    throw new PortalError("FORBIDDEN", "Location consent has been withdrawn.");
  }

  const availability = await V2RiderAvailability.findOne({ riderId });
  if (!availability || (!availability.online && !availability.activeDeliveryId)) {
    throw new PortalError("FORBIDDEN", "Location updates are only accepted while online or on an active delivery.");
  }

  if (input.accuracyMeters > MAX_ACCURACY_METERS) {
    throw new PortalError("VALIDATION_ERROR", "GPS accuracy is too low.");
  }

  const recordedAt = new Date(input.recordedAt);
  if (Number.isNaN(recordedAt.getTime()) || Date.now() - recordedAt.getTime() > MAX_AGE_MS) {
    throw new PortalError("VALIDATION_ERROR", "Location update is stale.");
  }

  if (
    availability.lat !== undefined &&
    availability.lng !== undefined &&
    availability.locationUpdatedAt
  ) {
    const dtHours = Math.max((recordedAt.getTime() - availability.locationUpdatedAt.getTime()) / 3_600_000, 0.0005);
    const distKm = haversineKm(availability.lat, availability.lng, input.lat, input.lng);
    if (distKm / dtHours > MAX_PLAUSIBLE_SPEED_KMH) {
      throw new PortalError("VALIDATION_ERROR", "Implausible location speed detected.");
    }
  }

  await V2RiderLocation.create({
    riderId,
    deliveryId: input.deliveryId ? new mongoose.Types.ObjectId(input.deliveryId) : undefined,
    lat: input.lat,
    lng: input.lng,
    accuracyMeters: input.accuracyMeters,
    recordedAt,
    expiresAt: new Date(Date.now() + LOCATION_TTL_SECONDS * 1000),
  });

  await V2RiderAvailability.updateOne(
    { riderId },
    { $set: { lat: input.lat, lng: input.lng, locationUpdatedAt: recordedAt } }
  );

  return { accepted: true, recordedAt: recordedAt.toISOString() };
}

export function estimateDeliveryEta(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number }
) {
  const distanceKm = haversineKm(from.lat, from.lng, to.lat, to.lng);
  const etaMinutes = Math.max(2, Math.round((distanceKm / 22) * 60));
  return {
    distanceKm: Number(distanceKm.toFixed(2)),
    etaMinutes,
    etaSource: "haversine_fallback" as const,
  };
}
