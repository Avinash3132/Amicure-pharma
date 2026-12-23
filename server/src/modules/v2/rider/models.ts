import mongoose, { Schema, type Document } from "mongoose";
import type { Portal } from "@amicure/shared";

export const RIDER_PORTAL: Portal = "rider";
export const RIDER_REFRESH_TTL_DAYS = 14;
export const RIDER_REFRESH_TTL_MS = RIDER_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000;
export const RIDER_REFRESH_COOKIE = "amicure_rider_refresh";

export type RiderAccountStatus = "pending" | "approved" | "suspended";
export type RiderVehicleType = "TWO_WHEELER" | "BICYCLE";

export interface IRiderKycDocument {
  docType: "driving_license" | "vehicle_rc" | "id_proof";
  storageKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: Date;
}

export interface IV2Rider extends Document {
  phone: string;
  fullName?: string;
  vehicleType?: RiderVehicleType;
  vehicleNumber?: string;
  zone?: string;
  status: RiderAccountStatus;
  suspensionReason?: string;
  consentLocation: boolean;
  consentUpdatedAt?: Date;
  applicationSubmittedAt?: Date;
  kycDocuments: IRiderKycDocument[];
  createdAt: Date;
  updatedAt: Date;
}

const RiderKycDocumentSchema = new Schema<IRiderKycDocument>(
  {
    docType: {
      type: String,
      enum: ["driving_license", "vehicle_rc", "id_proof"],
      required: true,
    },
    storageKey: { type: String, required: true },
    fileName: { type: String, required: true },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    uploadedAt: { type: Date, required: true, default: Date.now },
  },
  { _id: false }
);

const V2RiderSchema = new Schema<IV2Rider>(
  {
    phone: { type: String, required: true, unique: true, index: true },
    fullName: { type: String },
    vehicleType: { type: String, enum: ["TWO_WHEELER", "BICYCLE"] },
    vehicleNumber: { type: String },
    zone: { type: String, default: "211001" },
    status: {
      type: String,
      enum: ["pending", "approved", "suspended"],
      default: "pending",
      required: true,
      index: true,
    },
    suspensionReason: { type: String },
    consentLocation: { type: Boolean, default: false, required: true },
    consentUpdatedAt: { type: Date },
    applicationSubmittedAt: { type: Date },
    kycDocuments: { type: [RiderKycDocumentSchema], default: [] },
  },
  { timestamps: true }
);

export const V2Rider =
  (mongoose.models.V2Rider as mongoose.Model<IV2Rider>) ||
  mongoose.model<IV2Rider>("V2Rider", V2RiderSchema);

export interface IV2RiderOtpChallenge extends Document {
  phone: string;
  otpHash: string;
  expiresAt: Date;
  attempts: number;
  lockedUntil?: Date;
  consumedAt?: Date;
  createdAt: Date;
}

const V2RiderOtpChallengeSchema = new Schema<IV2RiderOtpChallenge>(
  {
    phone: { type: String, required: true, index: true },
    otpHash: { type: String, required: true },
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
    attempts: { type: Number, default: 0, required: true },
    lockedUntil: { type: Date },
    consumedAt: { type: Date },
  },
  { timestamps: true }
);

export const V2RiderOtpChallenge =
  (mongoose.models.V2RiderOtpChallenge as mongoose.Model<IV2RiderOtpChallenge>) ||
  mongoose.model<IV2RiderOtpChallenge>("V2RiderOtpChallenge", V2RiderOtpChallengeSchema);

export interface IV2RiderSession extends Document {
  riderId: mongoose.Types.ObjectId;
  sid: string;
  refreshTokenHash: string;
  expiresAt: Date;
  revokedAt?: Date;
  createdAt: Date;
}

const V2RiderSessionSchema = new Schema<IV2RiderSession>(
  {
    riderId: { type: Schema.Types.ObjectId, ref: "V2Rider", required: true, index: true },
    sid: { type: String, required: true, index: true },
    refreshTokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
    revokedAt: { type: Date },
  },
  { timestamps: true }
);

export const V2RiderSession =
  (mongoose.models.V2RiderSession as mongoose.Model<IV2RiderSession>) ||
  mongoose.model<IV2RiderSession>("V2RiderSession", V2RiderSessionSchema);
