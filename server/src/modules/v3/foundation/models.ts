import mongoose, { Schema } from "mongoose";
import {
  clinicalStates,
  credentialStates,
  healthLocales,
  healthModes,
  healthFeatures,
} from "@amicure/shared";
// Collections and indexes are provisioned explicitly by migration, including on rollback/re-enable.
const options = {
  timestamps: true,
  autoCreate: false,
  autoIndex: false,
  strict: "throw" as const,
};
const required = { type: String, required: true } as const;
const version = { type: Number, required: true, default: 1 } as const;
const oid = { type: Schema.Types.ObjectId, required: true } as const;
const auditFields = {
  version,
  reason: { type: String, select: false },
  reviewer: String,
};
const credential = new Schema(
  {
    kind: { ...required, enum: ["pharmacist", "doctor"] },
    professionalId: required,
    name: required,
    registration: { ...required, select: false },
    source: required,
    evidenceRef: { ...required, select: false },
    specialty: String,
    state: { ...required, enum: credentialStates, default: "PENDING" },
    applicant: required,
    checkedAt: Date,
    expiresAt: Date,
    ...auditFields,
  },
  options,
);
credential.index({ kind: 1, professionalId: 1 }, { unique: true });
credential.index({ state: 1, expiresAt: 1 });
export const Credential = mongoose.model("V3Credential", credential);
const knowledge = new Schema(
  {
    key: required,
    edition: { type: Number, required: true },
    locale: { ...required, enum: healthLocales },
    title: required,
    answer: { ...required, select: false },
    source: required,
    permission: required,
    freshUntil: { type: Date, required: true },
    author: required,
    state: {
      ...required,
      enum: ["DRAFT", "APPROVED", "PUBLISHED", "RETRACTED"],
      default: "DRAFT",
    },
    reviewedAt: Date,
    localeValidated: Boolean,
    ...auditFields,
  },
  options,
);
knowledge.index({ key: 1, locale: 1, edition: 1 }, { unique: true });
knowledge.index(
  { key: 1, locale: 1 },
  { unique: true, partialFilterExpression: { state: "PUBLISHED" } },
);
export const Knowledge = mongoose.model("V3KnowledgeVersion", knowledge);
const rollout = new Schema(
  {
    _id: { ...required, enum: healthFeatures },
    mode: { ...required, enum: healthModes },
    version,
  },
  options,
);
export const Rollout = mongoose.model("V3Rollout", rollout);
const incident = new Schema(
  {
    requestRef: required,
    category: {
      ...required,
      enum: ["RETENTION", "DELETION", "ACCESS_INCIDENT"],
    },
    state: {
      ...required,
      enum: ["OPEN", "IN_REVIEW", "CLOSED"],
      default: "OPEN",
    },
    ...auditFields,
  },
  options,
);
incident.index({ requestRef: 1, category: 1 }, { unique: true });
export const PrivacyCase = mongoose.model("V3PrivacyCase", incident);
const grant = new Schema(
  {
    requestKey: String,
    patient: oid,
    grantee: oid,
    purpose: { ...required, enum: ["DISPENSING", "CONSULTATION"] },
    recordIds: [Schema.Types.ObjectId],
    actions: [String],
    assignment: oid,
    validFrom: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: Date,
    provenance: required,
    version,
  },
  options,
);
grant.index(
  { patient: 1, requestKey: 1 },
  {
    unique: true,
    partialFilterExpression: { requestKey: { $type: "string" } },
  },
);
grant.index({ patient: 1, grantee: 1, assignment: 1, expiresAt: 1 });
export const ConsentGrant = mongoose.model("V3ConsentGrant", grant);
const access = new Schema(
  {
    requestRef: required,
    grantee: oid,
    purpose: required,
    outcome: { ...required, enum: ["ALLOWED", "DENIED"] },
    at: { type: Date, default: Date.now },
    grant: Schema.Types.ObjectId,
  },
  options,
);
access.index({ requestRef: 1, at: -1 });
export const ClinicalAccess = mongoose.model("V3ClinicalAccess", access);
const revision = new Schema(
  {
    consultation: Schema.Types.ObjectId,
    prescription: oid,
    patient: oid,
    revision: { type: Number, required: true },
    store: oid,
    order: oid,
    source: { ...required, enum: ["UPLOAD", "PROVIDER"] },
    sourceRef: { ...required, select: false },
    storageKey: { ...required, select: false },
    basketHash: required,
  },
  options,
);
revision.index({ prescription: 1, revision: 1 }, { unique: true });
revision.index({ source: 1, sourceRef: 1 }, { unique: true });
export const RxRevision = mongoose.model("V3RxRevision", revision);
const job = new Schema(
  {
    rxRevision: oid,
    extraction: { type: Number, required: true },
    state: { ...required, enum: clinicalStates.ocr, default: "QUEUED" },
    disposition: {
      ...required,
      enum: ["NORMAL", "QUARANTINED", "ESCALATED"],
      default: "NORMAL",
    },
    attempts: { type: Number, default: 0 },
    leaseUntil: Date,
    leaseOwner: { type: String, select: false },
    resultRef: { type: String, select: false },
    failure: {
      type: String,
      enum: ["TIMEOUT", "UNAVAILABLE", "UNSUPPORTED", "INVALID_OUTPUT"],
    },
    version,
  },
  options,
);
job.index({ rxRevision: 1, extraction: 1 }, { unique: true });
job.index({ state: 1, disposition: 1, leaseUntil: 1 });
export const OcrJob = mongoose.model("V3OcrJob", job);
const handoff = new Schema(
  {
    patient: oid,
    store: oid,
    order: oid,
    locale: { ...required, enum: healthLocales },
    state: { ...required, enum: clinicalStates.handoff, default: "QUEUED" },
    requestKey: required,
    owner: Schema.Types.ObjectId,
    acceptedAt: Date,
    resolvedAt: Date,
    priority: {
      ...required,
      enum: ["STANDARD", "URGENT"],
      default: "STANDARD",
    },
    version,
  },
  options,
);
handoff.index(
  { owner: 1 },
  { unique: true, partialFilterExpression: { state: "ASSIGNED" } },
);
handoff.index({ patient: 1, requestKey: 1 }, { unique: true });
handoff.index({ state: 1, store: 1, createdAt: 1 });
export const Handoff = mongoose.model("V3HandoffThread", handoff);
const msg = new Schema(
  {
    thread: oid,
    author: oid,
    key: required,
    text: { ...required, select: false },
    role: { ...required, enum: ["patient", "pharmacist"] },
  },
  options,
);
msg.index({ thread: 1, author: 1, key: 1 }, { unique: true });
export const ChatMessage = mongoose.model("V3ChatMessage", msg);
const consultation = new Schema(
  {
    patient: oid,
    doctor: oid,
    providerName: required,
    boundPrescription: Schema.Types.ObjectId,
    providerRef: required,
    state: { ...required, enum: clinicalStates.consultation },
    completedAt: Date,
    version,
  },
  options,
);
consultation.index({ providerName: 1, providerRef: 1 }, { unique: true });
consultation.index({ state: 1, completedAt: 1 });
export const Consultation = mongoose.model("V3Consultation", consultation);
const metric = new Schema(
  {
    kind: {
      ...required,
      enum: [
        "CONVERSION",
        "ESCALATION_EVAL",
        "DISPATCH",
        "BYPASS_ATTEMPT",
        "CALLBACK_FAILURE",
        "DEFLECTION",
      ],
    },
    sourceId: required,
    cohortAt: { type: Date, required: true },
    observedAt: { type: Date, required: true },
    locale: { type: String, enum: healthLocales },
    outcome: {
      ...required,
      enum: ["VERIFIED", "FAILED", "UNKNOWN", "CRITICAL", "RESOLVED"],
    },
    testSet: String,
  },
  options,
);
metric.index({ kind: 1, sourceId: 1 }, { unique: true });
metric.index({ kind: 1, cohortAt: 1 });
export const HealthMetric = mongoose.model("V3HealthMetric", metric);
const record = new Schema(
  {
    patient: oid,
    provenance: { ...required, enum: ["PATIENT_REPORTED", "PROVIDER"] },
    sourceRef: required,
    revision: { type: Number, required: true },
    text: { ...required, select: false },
  },
  options,
);
record.index({ patient: 1, sourceRef: 1, revision: 1 }, { unique: true });
export const HealthRecord = mongoose.model("V3HealthRecordRevision", record);
const review = new Schema(
  {
    rxRevision: oid,
    pharmacist: oid,
    store: oid,
    patient: oid,
    order: oid,
    basketHash: required,
    decision: { ...required, enum: ["APPROVED", "REJECTED"] },
    at: { type: Date, required: true },
  },
  options,
);
review.index({ rxRevision: 1 }, { unique: true });
export const SignedReview = mongoose.model("V3PrescriptionReview", review);
const govLog = new Schema(
  {
    actor: required,
    operation: required,
    resource: required,
    reason: { type: String, select: false },
  },
  options,
);
govLog.index({ resource: 1, createdAt: -1 });
export const GovernanceLog = mongoose.model("V3GovernanceEvent", govLog);
const callback = new Schema(
  {
    eventId: required,
    provider: required,
    state: { ...required, enum: ["APPLIED", "QUARANTINED"] },
    binding: required,
    receivedAt: { type: Date, default: Date.now },
  },
  options,
);
callback.index({ provider: 1, eventId: 1 }, { unique: true });
export const CallbackReceipt = mongoose.model("V3ProviderReceipt", callback);
export const foundationModels = [
  Credential,
  Knowledge,
  Rollout,
  PrivacyCase,
  ConsentGrant,
  ClinicalAccess,
  RxRevision,
  OcrJob,
  Handoff,
  ChatMessage,
  Consultation,
  HealthMetric,
  HealthRecord,
  SignedReview,
  GovernanceLog,
  CallbackReceipt,
] as const;
