import mongoose, { Schema, type Document } from "mongoose";
import {
  V3AbhaLinkStateSchema,
  V3ConsentStateSchema,
  V3ConsultationStatusSchema,
  V3DoctorVerificationStatusSchema,
  V3FunnelEventNameSchema,
  V3HandoffStatusSchema,
  V3HealthRecordCategorySchema,
  V3HealthRecordProvenanceSchema,
  V3LaunchLanguageSchema,
  V3OcrJobStatusSchema,
  V3PrescriptionReviewStatusSchema,
  type V3AbhaLinkState,
  type V3ConsentState,
  type V3ConsultationStatus,
  type V3DoctorVerificationStatus,
  type V3FunnelEventName,
  type V3HandoffStatus,
  type V3HealthRecordCategory,
  type V3HealthRecordProvenance,
  type V3LaunchLanguage,
  type V3OcrCandidate,
  type V3OcrJobStatus,
  type V3PrescriptionReviewStatus,
} from "@amicure/shared";

/**
 * Amicure Pharma V3 Consumer Companion Collections.
 *
 * Non-conflicting `V3*` Mongoose models extending the shared database without altering V1/V2
 * schemas or adding uncoordinated Admin migrations (`v3-dev-adapter-0.1`).
 */

// ─── Private File Blob (Dev Storage Adapter Only) ────────────────────────────

export interface IV3PrivateBlob extends Document {
  patientId: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  data: Buffer;
  createdAt: Date;
}

const V3PrivateBlobSchema = new Schema<IV3PrivateBlob>(
  {
    patientId: { type: String, required: true, index: true },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    sha256: { type: String, required: true },
    data: { type: Buffer, required: true },
  },
  { timestamps: true },
);
export const V3PrivateBlob = mongoose.model<IV3PrivateBlob>("V3PrivateBlob", V3PrivateBlobSchema);

// ─── Prescription Revisions & OCR Jobs ───────────────────────────────────────

export interface IV3PrescriptionRevision {
  revision: number;
  storageKey: string;
  blobId: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  rotationDeg: number;
  purpose: string;
  reviewerScopeNotice: string;
  uploadedAt: Date;
  ocrStatus: V3OcrJobStatus;
  reviewStatus: V3PrescriptionReviewStatus;
  clarificationRequest: string | null;
  rejectionReason: string | null;
  rejectionNote: string | null;
  invalidatedPreviousApproval: boolean;
  candidates: V3OcrCandidate[];
  approvedItems: Array<{
    medicineId: string;
    name: string;
    strength: string | null;
    dosageForm: string | null;
    unit: string | null;
    approvedQuantity: number;
    rxRequired: boolean;
  }>;
  reviewedByPharmacistId: string | null;
  reviewedAt: Date | null;
}

export interface IV3Prescription extends Document {
  patientId: string;
  orderId: string | null;
  sourceType: "patient_upload" | "doctor_eprescription";
  sourceLabel: string;
  currentRevision: number;
  approvalInvalidated: boolean;
  revisions: IV3PrescriptionRevision[];
  createdAt: Date;
  updatedAt: Date;
}

const V3PrescriptionSchema = new Schema<IV3Prescription>(
  {
    patientId: { type: String, required: true, index: true },
    orderId: { type: String, default: null, index: true },
    sourceType: {
      type: String,
      enum: ["patient_upload", "doctor_eprescription"],
      default: "patient_upload",
    },
    sourceLabel: { type: String, required: true },
    currentRevision: { type: Number, required: true, default: 1 },
    approvalInvalidated: { type: Boolean, default: false },
    revisions: [
      {
        _id: false,
        revision: { type: Number, required: true },
        storageKey: { type: String, required: true },
        blobId: { type: String, default: null },
        fileName: { type: String, required: true },
        mimeType: { type: String, required: true },
        sizeBytes: { type: Number, required: true },
        rotationDeg: { type: Number, default: 0 },
        purpose: { type: String, required: true },
        reviewerScopeNotice: { type: String, required: true },
        uploadedAt: { type: Date, required: true },
        ocrStatus: { type: String, enum: V3OcrJobStatusSchema.options, required: true },
        reviewStatus: { type: String, enum: V3PrescriptionReviewStatusSchema.options, required: true },
        clarificationRequest: { type: String, default: null },
        rejectionReason: { type: String, default: null },
        rejectionNote: { type: String, default: null },
        invalidatedPreviousApproval: { type: Boolean, default: false },
        candidates: { type: [Schema.Types.Mixed], default: [] },
        approvedItems: { type: [Schema.Types.Mixed], default: [] },
        reviewedByPharmacistId: { type: String, default: null },
        reviewedAt: { type: Date, default: null },
      },
    ],
  },
  { timestamps: true },
);
V3PrescriptionSchema.index({ patientId: 1, createdAt: -1 });
export const V3Prescription = mongoose.model<IV3Prescription>("V3Prescription", V3PrescriptionSchema);

export interface IV3OcrJob extends Document {
  patientId: string;
  prescriptionId: string;
  revision: number;
  status: V3OcrJobStatus;
  failureReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const V3OcrJobSchema = new Schema<IV3OcrJob>(
  {
    patientId: { type: String, required: true, index: true },
    prescriptionId: { type: String, required: true, index: true },
    revision: { type: Number, required: true },
    status: { type: String, enum: V3OcrJobStatusSchema.options, required: true },
    failureReason: { type: String, default: null },
  },
  { timestamps: true },
);
export const V3OcrJob = mongoose.model<IV3OcrJob>("TrainingV3OcrJob", V3OcrJobSchema);

// ─── Knowledge Corpus, Assistant Sessions & Handoff Tickets ──────────────────

export interface IV3KnowledgeDocument extends Document {
  sourceId: string;
  title: string;
  url: string;
  version: string;
  reviewedAt: Date;
  keywords: string[];
  summaryByLocale: Record<V3LaunchLanguage, string>;
  active: boolean;
}

const V3KnowledgeDocumentSchema = new Schema<IV3KnowledgeDocument>(
  {
    sourceId: { type: String, required: true, unique: true },
    title: { type: String, required: true },
    url: { type: String, required: true },
    version: { type: String, required: true },
    reviewedAt: { type: Date, required: true },
    keywords: { type: [String], default: [] },
    summaryByLocale: { type: Schema.Types.Mixed, required: true },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);
export const V3KnowledgeDocument = mongoose.model<IV3KnowledgeDocument>(
  "V3KnowledgeDocument",
  V3KnowledgeDocumentSchema,
);

export interface IV3AssistantSession extends Document {
  patientId: string;
  locale: V3LaunchLanguage;
  turns: Array<{
    role: "user" | "assistant";
    text: string;
    outcome?: string;
    at: Date;
  }>;
  createdAt: Date;
  updatedAt: Date;
}

const V3AssistantSessionSchema = new Schema<IV3AssistantSession>(
  {
    patientId: { type: String, required: true, index: true },
    locale: { type: String, enum: V3LaunchLanguageSchema.options, default: "en" },
    turns: {
      type: [
        new Schema(
          {
            role: { type: String, enum: ["user", "assistant"], required: true },
            text: { type: String, required: true },
            outcome: { type: String },
            at: { type: Date, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);
export const V3AssistantSession = mongoose.model<IV3AssistantSession>(
  "V3AssistantSession",
  V3AssistantSessionSchema,
);

export interface IV3HandoffTicket extends Document {
  patientId: string;
  sessionId: string | null;
  target: "pharmacist" | "doctor";
  status: V3HandoffStatus;
  professionalsAvailable: boolean;
  availabilityMessage: string;
  reason: string;
  summarySnapshot: string;
  shareSummaryConsentGranted: boolean;
  attachmentPrescriptionId: string | null;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
}

const V3HandoffTicketSchema = new Schema<IV3HandoffTicket>(
  {
    patientId: { type: String, required: true, index: true },
    sessionId: { type: String, default: null },
    target: { type: String, enum: ["pharmacist", "doctor"], required: true },
    status: { type: String, enum: V3HandoffStatusSchema.options, required: true },
    professionalsAvailable: { type: Boolean, required: true },
    availabilityMessage: { type: String, required: true },
    reason: { type: String, required: true },
    summarySnapshot: { type: String, default: "" },
    shareSummaryConsentGranted: { type: Boolean, required: true },
    attachmentPrescriptionId: { type: String, default: null },
    revision: { type: Number, required: true, default: 1 },
  },
  { timestamps: true },
);
export const V3HandoffTicket = mongoose.model<IV3HandoffTicket>("V3HandoffTicket", V3HandoffTicketSchema);

// ─── Verified Pharmacist Chat ────────────────────────────────────────────────

export interface IV3ChatThread extends Document {
  patientId: string;
  topic: "general_medicine" | "prescription" | "order";
  status: "OPEN" | "UNAVAILABLE" | "CLOSED";
  pharmacistId: string | null;
  pharmacistName: string | null;
  pharmacyName: string | null;
  pharmacistVerified: boolean;
  pharmacistAvailable: boolean;
  availabilityNotice: string;
  consentGranted: boolean;
  sharedPrescriptionId: string | null;
  sharedOrderId: string | null;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
}

const V3ChatThreadSchema = new Schema<IV3ChatThread>(
  {
    patientId: { type: String, required: true, index: true },
    topic: { type: String, enum: ["general_medicine", "prescription", "order"], required: true },
    status: { type: String, enum: ["OPEN", "UNAVAILABLE", "CLOSED"], required: true },
    pharmacistId: { type: String, default: null },
    pharmacistName: { type: String, default: null },
    pharmacyName: { type: String, default: null },
    pharmacistVerified: { type: Boolean, default: false },
    pharmacistAvailable: { type: Boolean, default: false },
    availabilityNotice: { type: String, required: true },
    consentGranted: { type: Boolean, default: false },
    sharedPrescriptionId: { type: String, default: null },
    sharedOrderId: { type: String, default: null },
    revision: { type: Number, default: 1 },
  },
  { timestamps: true },
);
export const V3ChatThread = mongoose.model<IV3ChatThread>("V3ChatThread", V3ChatThreadSchema);

export interface IV3ChatMessage extends Document {
  threadId: string;
  patientId: string;
  clientMessageId: string;
  senderRole: "customer" | "pharmacist" | "system";
  body: string;
  attachmentPrescriptionId: string | null;
  createdAt: Date;
}

const V3ChatMessageSchema = new Schema<IV3ChatMessage>(
  {
    threadId: { type: String, required: true, index: true },
    patientId: { type: String, required: true, index: true },
    clientMessageId: { type: String, required: true },
    senderRole: { type: String, enum: ["customer", "pharmacist", "system"], required: true },
    body: { type: String, required: true },
    attachmentPrescriptionId: { type: String, default: null },
  },
  { timestamps: true },
);
V3ChatMessageSchema.index({ threadId: 1, clientMessageId: 1 }, { unique: true });
export const V3ChatMessage = mongoose.model<IV3ChatMessage>("TrainingV3ChatMessage", V3ChatMessageSchema);

// ─── Doctor Verification, Consultations & E-Prescriptions ────────────────────

export interface IV3DoctorVerification extends Document {
  name: string;
  registrationNumber: string;
  specialty: string;
  languages: V3LaunchLanguage[];
  verificationStatus: V3DoctorVerificationStatus;
  feePaise: number;
  available: boolean;
  availableSlots: string[];
  providerName: string;
}

const V3DoctorVerificationSchema = new Schema<IV3DoctorVerification>(
  {
    name: { type: String, required: true },
    registrationNumber: { type: String, required: true, unique: true },
    specialty: { type: String, required: true },
    languages: { type: [String], default: ["en"] },
    verificationStatus: {
      type: String,
      enum: V3DoctorVerificationStatusSchema.options,
      required: true,
    },
    feePaise: { type: Number, required: true, min: 0 },
    available: { type: Boolean, default: true },
    availableSlots: { type: [String], default: [] },
    providerName: { type: String, default: "dev-telehealth-directory" },
  },
  { timestamps: true },
);
export const V3DoctorVerification = mongoose.model<IV3DoctorVerification>(
  "V3DoctorVerification",
  V3DoctorVerificationSchema,
);

export interface IV3Consultation extends Document {
  patientId: string;
  doctorId: string;
  doctorName: string;
  doctorRegistrationNumber: string;
  doctorVerificationStatus: V3DoctorVerificationStatus;
  specialty: string;
  locale: V3LaunchLanguage;
  slotStart: Date;
  chiefConcern: string;
  consentAccepted: boolean;
  feePaise: number;
  paymentRequired: boolean;
  paymentStatus: "NOT_REQUIRED" | "PENDING" | "PAID" | "REFUNDED";
  status: V3ConsultationStatus;
  recordingEnabled: boolean;
  linkedEPrescriptionId: string | null;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
}

const V3ConsultationSchema = new Schema<IV3Consultation>(
  {
    patientId: { type: String, required: true, index: true },
    doctorId: { type: String, required: true, index: true },
    doctorName: { type: String, required: true },
    doctorRegistrationNumber: { type: String, required: true },
    doctorVerificationStatus: {
      type: String,
      enum: V3DoctorVerificationStatusSchema.options,
      required: true,
    },
    specialty: { type: String, required: true },
    locale: { type: String, enum: V3LaunchLanguageSchema.options, default: "en" },
    slotStart: { type: Date, required: true },
    chiefConcern: { type: String, required: true },
    consentAccepted: { type: Boolean, required: true },
    feePaise: { type: Number, required: true },
    paymentRequired: { type: Boolean, default: false },
    paymentStatus: {
      type: String,
      enum: ["NOT_REQUIRED", "PENDING", "PAID", "REFUNDED"],
      default: "NOT_REQUIRED",
    },
    status: { type: String, enum: V3ConsultationStatusSchema.options, required: true },
    recordingEnabled: { type: Boolean, default: false },
    linkedEPrescriptionId: { type: String, default: null },
    revision: { type: Number, default: 1 },
  },
  { timestamps: true },
);
export const V3Consultation = mongoose.model<IV3Consultation>("TrainingV3Consultation", V3ConsultationSchema);

export interface IV3DoctorEPrescription extends Document {
  patientId: string;
  consultationId: string;
  issuerDoctorId: string;
  issuerName: string;
  registrationNumber: string;
  providerReference: string;
  provenanceLabel: string;
  issuedAt: Date;
  linkedV3PrescriptionId: string;
  blobId: string;
  items: Array<{
    medicineId: string | null;
    name: string;
    strength: string | null;
    dosageForm: string | null;
    instructions: string;
    quantity: number;
  }>;
}

const V3DoctorEPrescriptionSchema = new Schema<IV3DoctorEPrescription>(
  {
    patientId: { type: String, required: true, index: true },
    consultationId: { type: String, required: true, index: true },
    issuerDoctorId: { type: String, required: true },
    issuerName: { type: String, required: true },
    registrationNumber: { type: String, required: true },
    providerReference: { type: String, required: true },
    provenanceLabel: { type: String, required: true },
    issuedAt: { type: Date, required: true },
    linkedV3PrescriptionId: { type: String, required: true },
    blobId: { type: String, required: true },
    items: {
      type: [
        new Schema(
          {
            medicineId: { type: String, default: null },
            name: { type: String, required: true },
            strength: { type: String, default: null },
            dosageForm: { type: String, default: null },
            instructions: { type: String, required: true },
            quantity: { type: Number, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);
export const V3DoctorEPrescription = mongoose.model<IV3DoctorEPrescription>(
  "V3DoctorEPrescription",
  V3DoctorEPrescriptionSchema,
);

// ─── Personal Health Records, Consents & ABHA ────────────────────────────────

export interface IV3HealthRecord extends Document {
  patientId: string;
  category: V3HealthRecordCategory;
  provenance: V3HealthRecordProvenance;
  source: string;
  author: string;
  encounterDate: Date;
  revision: number;
  title: string;
  summary: string;
  blobId: string | null;
  deletionRequested: boolean;
  correctionNote: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const V3HealthRecordSchema = new Schema<IV3HealthRecord>(
  {
    patientId: { type: String, required: true, index: true },
    category: { type: String, enum: V3HealthRecordCategorySchema.options, required: true },
    provenance: { type: String, enum: V3HealthRecordProvenanceSchema.options, required: true },
    source: { type: String, required: true },
    author: { type: String, required: true },
    encounterDate: { type: Date, required: true },
    revision: { type: Number, required: true, default: 1 },
    title: { type: String, required: true },
    summary: { type: String, required: true },
    blobId: { type: String, default: null },
    deletionRequested: { type: Boolean, default: false },
    correctionNote: { type: String, default: null },
  },
  { timestamps: true },
);
export const V3HealthRecord = mongoose.model<IV3HealthRecord>("V3HealthRecord", V3HealthRecordSchema);

export interface IV3ConsentGrant extends Document {
  patientId: string;
  purpose: "PHARMACIST_CONSULTATION_SHARE" | "DOCTOR_TELEHEALTH_SHARE" | "ABHA_RECORDS_EXCHANGE";
  grantedToLabel: string;
  state: V3ConsentState;
  recordIds: string[];
  expiresAt: Date;
  revokedAt: Date | null;
  accessHistory: Array<{
    accessedBy: string;
    accessedAt: Date;
    action: string;
  }>;
  createdAt: Date;
  updatedAt: Date;
}

const V3ConsentGrantSchema = new Schema<IV3ConsentGrant>(
  {
    patientId: { type: String, required: true, index: true },
    purpose: {
      type: String,
      enum: ["PHARMACIST_CONSULTATION_SHARE", "DOCTOR_TELEHEALTH_SHARE", "ABHA_RECORDS_EXCHANGE"],
      required: true,
    },
    grantedToLabel: { type: String, required: true },
    state: { type: String, enum: V3ConsentStateSchema.options, required: true },
    recordIds: { type: [String], default: [] },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    accessHistory: {
      type: [
        new Schema(
          {
            accessedBy: { type: String, required: true },
            accessedAt: { type: Date, required: true },
            action: { type: String, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);
export const V3ConsentGrant = mongoose.model<IV3ConsentGrant>("TrainingV3ConsentGrant", V3ConsentGrantSchema);

export interface IV3AbhaLink extends Document {
  patientId: string;
  state: V3AbhaLinkState;
  maskedIdentifier: string | null;
  recordsExchangeAuthorized: boolean;
  pendingNonceHash: string | null;
  pendingExpiresAt: Date | null;
  lastError: string | null;
  updatedAt: Date;
}

const V3AbhaLinkSchema = new Schema<IV3AbhaLink>(
  {
    patientId: { type: String, required: true, unique: true },
    state: { type: String, enum: V3AbhaLinkStateSchema.options, required: true, default: "UNLINKED" },
    maskedIdentifier: { type: String, default: null },
    recordsExchangeAuthorized: { type: Boolean, default: false },
    pendingNonceHash: { type: String, default: null },
    pendingExpiresAt: { type: Date, default: null },
    lastError: { type: String, default: null },
  },
  { timestamps: true },
);
export const V3AbhaLink = mongoose.model<IV3AbhaLink>("V3AbhaLink", V3AbhaLinkSchema);

// ─── Accessibility Preferences (Non-Clinical Only) & Funnel Analytics ────────

export interface IV3AccessibilityPreference extends Document {
  patientId: string;
  elderlyMode: boolean;
  largeText: boolean;
  highContrast: boolean;
  preferredLanguage: V3LaunchLanguage;
}

const V3AccessibilityPreferenceSchema = new Schema<IV3AccessibilityPreference>(
  {
    patientId: { type: String, required: true, unique: true },
    elderlyMode: { type: Boolean, default: false },
    largeText: { type: Boolean, default: false },
    highContrast: { type: Boolean, default: false },
    preferredLanguage: { type: String, enum: V3LaunchLanguageSchema.options, default: "en" },
  },
  { timestamps: true },
);
export const V3AccessibilityPreference = mongoose.model<IV3AccessibilityPreference>(
  "V3AccessibilityPreference",
  V3AccessibilityPreferenceSchema,
);

export interface IV3FunnelEvent extends Document {
  patientId: string;
  event: V3FunnelEventName;
  consultationId: string | null;
  orderId: string | null;
  ePrescriptionId: string | null;
  revision: number | null;
  createdAt: Date;
}

const V3FunnelEventSchema = new Schema<IV3FunnelEvent>(
  {
    patientId: { type: String, required: true, index: true },
    event: { type: String, enum: V3FunnelEventNameSchema.options, required: true },
    consultationId: { type: String, default: null },
    orderId: { type: String, default: null },
    ePrescriptionId: { type: String, default: null },
    revision: { type: Number, default: null },
  },
  { timestamps: true },
);
export const V3FunnelEvent = mongoose.model<IV3FunnelEvent>("V3FunnelEvent", V3FunnelEventSchema);
