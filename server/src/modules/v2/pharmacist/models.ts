import mongoose, { Schema } from "mongoose";
const account = new Schema(
  {
    portal: { type: String, default: "pharmacist", enum: ["pharmacist"] },
    phone: { type: String, required: true },
    name: { type: String, required: true },
    storeId: { type: Schema.Types.ObjectId, required: true, index: true },
    role: {
      type: String,
      enum: ["store_staff", "pharmacist"],
      default: "store_staff",
    },
    owner: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ["active", "suspended", "invited"],
      default: "active",
    },
    availableUntil:Date,
    credentialValidUntil: Date,
    credentialGoverned: Boolean,
    clinicalApproved: { type: Boolean, default: false },
    pharmacistRegistration: { type: String, default: "" },
    inviteHash: { type: String, select: false },
    inviteExpiresAt: Date,
    version: { type: Number, default: 1 },
  },
  { timestamps: true },
);
account.index({ phone: 1, portal: 1 }, { unique: true });
export const PharmacyAccount = mongoose.model("V2PharmacyAccount", account);
const session = new Schema({
  _id: String,
  accountId: { type: Schema.Types.ObjectId, required: true, index: true },
  refreshHash: { type: String, select: false },
  usedHashes: { type: [String], default: [], select: false },
  expiresAt: Date,
  lastSeenAt: Date,
  revokedAt: { type: Date, default: null },
});
session.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const PharmacySession = mongoose.model("V2PharmacySession", session);
const challenge = new Schema({
  _id: String,
  accountId: Schema.Types.ObjectId,
  phone: String,
  codeHash: { type: String, select: false },
  attempts: { type: Number, default: 0 },
  expiresAt: Date,
  consumed: { type: Boolean, default: false },
  purpose: { type: String, enum: ["login", "application"], required: true },
});
challenge.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const PharmacyChallenge = mongoose.model(
  "V2PharmacyChallenge",
  challenge,
);
const rate = new Schema({
  _id: String,
  count: { type: Number, default: 0 },
  expiresAt: Date,
});
rate.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const PharmacyRate = mongoose.model("V2PharmacyRate", rate);
const receipt = new Schema({
  _id: String,
  hash: String,
  result: Schema.Types.Mixed,
  createdAt: { type: Date, default: Date.now },
});
export const PharmacyReceipt = mongoose.model("V2PharmacyReceipt", receipt);
const application = new Schema({
  storeId: { type: Schema.Types.ObjectId, required: true, unique: true },
  accountId: { type: Schema.Types.ObjectId, required: true },
  documentKey: { type: String, select: false },
  documentMime: String,
  documentUploadedAt: Date,
  createdAt: { type: Date, default: Date.now },
});
export const PartnerApplication = mongoose.model(
  "V2PartnerApplication",
  application,
);
const lease = new Schema({
  _id: Schema.Types.ObjectId,
  storeId: Schema.Types.ObjectId,
  actorId: Schema.Types.ObjectId,
  orderVersion: Number,
  tokenHash: { type: String, select: false },
  expiresAt: Date,
  viewedAt: Date,
});
export const ReviewLease = mongoose.model("V2PharmacyReviewLease", lease);
const event = new Schema({
  _id: String,
  storeId: { type: Schema.Types.ObjectId, required: true },
  zoneId: String,
  medicineId: Schema.Types.ObjectId,
  kind: { type: String, enum: ["STOCK_CONFLICT", "STOCK_REJECTION"] },
  bucket: Date,
  at: { type: Date, default: Date.now },
});
event.index({ storeId: 1, bucket: 1, medicineId: 1 });
export const ShortageEvent = mongoose.model("V2ShortageEvent", event);
const signal = new Schema({
  storeId: Schema.Types.ObjectId,
  zoneId: String,
  medicineId: Schema.Types.ObjectId,
  bucket: Date,
  count: Number,
  computedAt: Date,
});
signal.index({ storeId: 1, medicineId: 1, bucket: 1 }, { unique: true });
export const ShortageSignal = mongoose.model("V2ShortageSignal", signal);
const leg = new Schema({
  orderId: { type: Schema.Types.ObjectId, unique: true },
  storeId: Schema.Types.ObjectId,
  state: { type: String, enum: ["ACCEPTED", "PACKED", "REJECTED"] },
  version: Number,
});
export const PharmacyLeg = mongoose.model("V2NormalFulfilmentLeg", leg);
export const PHARMACY_MODELS = [
  PharmacyAccount,
  PharmacySession,
  PharmacyChallenge,
  PharmacyRate,
  PharmacyReceipt,
  PartnerApplication,
  ReviewLease,
  ShortageEvent,
  ShortageSignal,
  PharmacyLeg,
];
