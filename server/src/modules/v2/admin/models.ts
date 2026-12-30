import mongoose, { Schema } from "mongoose";

// Additive portal-qualified collections; the consumer account migration is untouched.
const account = new Schema(
  {
    portal: { type: String, enum: ["admin"], default: "admin", required: true },
    email: { type: String, required: true },
    healthCapabilities: {type:[String],default:undefined},
    name: { type: String, required: true },
    role: { type: String, enum: ["admin", "super_admin"], required: true },
    status: {
      type: String,
      enum: ["invited", "active", "suspended"],
      default: "invited",
      required: true,
    },
    passwordHash: { type: String, select: false },
    totpEncrypted: { type: String, select: false },
    lastTotpStep: { type: Number, default: -1, select: false },
    recoveryHashes: { type: [String], select: false, default: [] },
    inviteHash: { type: String, select: false },
    inviteExpiresAt: Date,
    enrollmentEncrypted: { type: String, select: false },
    version: { type: Number, default: 1 },
  },
  { timestamps: true },
);
account.index({ portal: 1, email: 1 }, { unique: true });
export const AdminAccount = mongoose.model("V2AdminAccount", account);

const session = new Schema({
  _id: String,
  accountId: { type: Schema.Types.ObjectId, required: true, index: true },
  familyId: { type: String, required: true, index: true },
  refreshHash: { type: String, required: true, select: false },
  usedHashes: { type: [String], default: [], select: false },
  expiresAt: { type: Date, required: true },
  lastSeenAt: { type: Date, required: true },
  revokedAt: { type: Date, default: null },
  createdAt: { type: Date, required: true },
});
session.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const AdminSession = mongoose.model("V2AdminSession", session);

const attempt = new Schema({
  _id: String,
  count: { type: Number, default: 0 },
  expiresAt: Date,
});
attempt.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const AdminAttempt = mongoose.model("V2AdminAttempt", attempt);

const reset = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, required: true },
    requestedBy: { type: Schema.Types.ObjectId, required: true },
    approvedBy: Schema.Types.ObjectId,
    reason: { type: String, required: true },
    status: { type: String, enum: ["pending", "approved"], default: "pending" },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);
export const AdminRecoveryRequest = mongoose.model(
  "V2AdminRecoveryRequest",
  reset,
);

// Admin workflow requests are not delivery/payment mutations. Owner modules execute them.
const command = new Schema(
  {
    orderId: { type: Schema.Types.ObjectId, required: true },
    actorId: { type: String, required: true },
    key: { type: String, required: true, unique: true },
    requestHash: { type: String, required: true },
    kind: {
      type: String,
      enum: ["REFUND", "CANCEL", "ESCALATE"],
      required: true,
    },
    reason: { type: String, required: true },
    amountPaise: Number,
    orderVersion: { type: Number, required: true },
    status: {
      type: String,
      enum: ["PENDING_REVIEW", "CLOSED"],
      default: "PENDING_REVIEW",
    },
    closedBy: String,
    closeReason: String,
    version: { type: Number, default: 1 },
  },
  { timestamps: true },
);
command.index({ status: 1, createdAt: -1 });
export const AdminCommand = mongoose.model("V2AdminCommand", command);

const receipt = new Schema({
  _id: String,
  hash: { type: String, required: true },
  result: Schema.Types.Mixed,
  revision: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
});
export const AdminMutationReceipt = mongoose.model(
  "V2AdminMutationReceipt",
  receipt,
);

// Immutable snapshots of provider comparisons; never overwrite the payment ledger.
const comparison = new Schema({
  paymentId: { type: Schema.Types.ObjectId, required: true },
  actorId: String,
  ledgerState: String,
  providerState: String,
  ledgerPaise: Number,
  providerPaise: Number,
  matches: Boolean,
  at: { type: Date, default: Date.now },
});
export const AdminReconciliation = mongoose.model(
  "V2AdminReconciliation",
  comparison,
);

export const ADMIN_MODELS = [
  AdminAccount,
  AdminSession,
  AdminAttempt,
  AdminRecoveryRequest,
  AdminCommand,
  AdminMutationReceipt,
  AdminReconciliation,
];
