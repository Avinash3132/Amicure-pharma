import mongoose, { Schema } from "mongoose";
import { partnerKinds, pilotNames, queueKinds } from "@amicure/shared";
const opts = {
  timestamps: true as const,
  autoIndex: false,
  autoCreate: false,
  strict: "throw" as const,
};
const required = { type: String, required: true } as const,
  revision = { type: Number, default: 1, required: true } as const;
const partner = new Schema(
  {
    name: required,
    kind: { ...required, enum: partnerKinds },
    zone: required,
    evidence: { ...required, select: false },
    capacity: Number,
    hours: String,
    expiresAt: { type: Date, required: true },
    doctorCredential: String,
    applicant: required,
    reviewer: String,
    state: {
      ...required,
      default: "PENDING",
      enum: ["PENDING", "VERIFIED", "SUSPENDED"],
    },
    revision,
  },
  opts,
);
partner.index({ kind: 1, name: 1, zone: 1 }, { unique: true });
export const Partner = mongoose.model("V4CommunityPartner", partner);
export const Zone = mongoose.model(
  "V4CommunityZone",
  new Schema(
    {
      _id: required,
      name: required,
      pilots: [{ type: String, enum: pilotNames }],
      revision,
    },
    opts,
  ),
);
const task = new Schema(
  {
    kind: { ...required, enum: queueKinds },
    source: required,
    store: required,
    zone: required,
    title: required,
    owner: String,
    leaseUntil: Date,
    state: { ...required, default: "OPEN" },
    partner: String,
    orderId: String,
    patient: { type: String, select: false },
    manufacturer: String,
    batch: String,
    expiry: Date,
    evidence: { type: String, select: false },
    grantId: String,
    requestedFields: [String],
    payablePaise: Number,
    basket: String,
    policy: String,
    revision,
  },
  opts,
);
task.index({ kind: 1, source: 1 }, { unique: true });
task.index({ store: 1, kind: 1, state: 1 });
export const Work = mongoose.model("V4CommunityWork", task);
const event = new Schema(
  {
    eventId: { ...required, unique: true },
    schemaVersion: { type: Number, default: 4 },
    type: required,
    entityId: required,
    revision: { type: Number, required: true },
    occurredAt: { type: Date, default: Date.now },
    recipient: required,
    deliveryState: { type: String, default: "PENDING" },
    token: { type: String, select: false },
    leaseUntil: Date,
    availableAt: { type: Date, default: Date.now },
    attempts: { type: Number, default: 0 },
  },
  opts,
);
event.index({ entityId: 1, revision: 1, type: 1 }, { unique: true });
export const Outbox = mongoose.model("V4CommunityEvent", event);
const history = new Schema(
  {
    actor: required,
    entityId: required,
    action: required,
    reason: { ...required, select: false },
    revision,
    at: { type: Date, default: Date.now },
  },
  opts,
);
export const History = mongoose.model("V4CommunityAudit", history);
export const EvidenceGrant = mongoose.model(
  "V4EvidenceGrant",
  new Schema(
    {
      patient: required,
      claim: required,
      order: required,
      store: required,
      partner: required,
      fields: [String],
      expiresAt: { type: Date, required: true },
      revokedAt: Date,
    },
    opts,
  ),
);
export const CaseControl = mongoose.model(
  "V4IncidentControl",
  new Schema(
    {
      _id: required,
      zone: required,
      owner: String,
      deadline: Date,
      firstArrival: Date,
      partner: String,
      doctor: String,
      origin: { type: String, enum: ["SIMULATED", "LIVE"], required: true },
      state: { type: String, default: "REQUESTED" },
      revision,
    },
    opts,
  ),
);
export const communityModels = [
  Partner,
  Zone,
  Work,
  Outbox,
  History,
  EvidenceGrant,
  CaseControl,
] as const;
