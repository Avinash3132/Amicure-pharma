import mongoose, { Schema, type Document } from "mongoose";
import {
  V4ClaimStatusSchema,
  V4DonationStatusSchema,
  V4EligibilityOutcomeSchema,
  V4LabBookingStatusSchema,
  V4PassportFieldSourceSchema,
  V4RefillDraftStatusSchema,
  V4ResponderStatusSchema,
  V4TriageAnswerChoiceSchema,
  V4VisitBookingModeSchema,
  V4VisitStatusSchema,
  type V4ClaimStatus,
  type V4DonationStatus,
  type V4EligibilityOutcome,
  type V4FamilyContact,
  type V4LabBookingStatus,
  type V4PassportEntry,
  type V4PassportFieldSource,
  type V4RefillDraftStatus,
  type V4ResponderStatus,
  type V4TriageAnswerChoice,
  type V4VisitBookingMode,
  type V4VisitStatus,
} from "@amicure/shared";

// ─── Emergency Passport & Incident Consent ───────────────────────────────────

export interface IV4EmergencyPassport extends Document {
  patientId: string;
  bloodGroup: { value: string; source: V4PassportFieldSource; unknown: boolean };
  allergies: V4PassportEntry[];
  currentMedicines: V4PassportEntry[];
  familyContacts: V4FamilyContact[];
  updatedAt: Date;
}

const PassportEntrySubSchema = new Schema(
  {
    label: { type: String, required: true },
    source: { type: String, enum: V4PassportFieldSourceSchema.options, required: true },
    updatedAt: { type: String, required: true },
    unknown: { type: Boolean, default: false },
  },
  { _id: false },
);

const V4EmergencyPassportSchema = new Schema<IV4EmergencyPassport>(
  {
    patientId: { type: String, required: true, unique: true },
    bloodGroup: {
      value: { type: String, default: "" },
      source: { type: String, enum: V4PassportFieldSourceSchema.options, default: "PATIENT_ENTERED" },
      unknown: { type: Boolean, default: true },
    },
    allergies: { type: [PassportEntrySubSchema], default: [] },
    currentMedicines: { type: [PassportEntrySubSchema], default: [] },
    familyContacts: {
      type: [
        new Schema(
          {
            contactId: { type: String, required: true },
            name: { type: String, required: true },
            relation: { type: String, required: true },
            maskedPhone: { type: String, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);
export const V4EmergencyPassport = mongoose.model<IV4EmergencyPassport>(
  "V4EmergencyPassport",
  V4EmergencyPassportSchema,
);

export interface IV4PassportConsent extends Document {
  patientId: string;
  sosIncidentId: string;
  responderId: string;
  responderLabel: string;
  sharedFields: Array<"bloodGroup" | "allergies" | "currentMedicines">;
  state: "ACTIVE" | "REVOKED" | "EXPIRED";
  expiresAt: Date;
  revokedAt: Date | null;
  accessHistory: Array<{ accessedBy: string; accessedAt: Date; fieldsRead: string[] }>;
}

const V4PassportConsentSchema = new Schema<IV4PassportConsent>(
  {
    patientId: { type: String, required: true, index: true },
    sosIncidentId: { type: String, required: true, index: true },
    responderId: { type: String, required: true },
    responderLabel: { type: String, required: true },
    sharedFields: { type: [String], default: [] },
    state: { type: String, enum: ["ACTIVE", "REVOKED", "EXPIRED"], default: "ACTIVE" },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    accessHistory: {
      type: [
        new Schema(
          {
            accessedBy: { type: String, required: true },
            accessedAt: { type: Date, required: true },
            fieldsRead: { type: [String], default: [] },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);
export const V4PassportConsent = mongoose.model<IV4PassportConsent>(
  "V4PassportConsent",
  V4PassportConsentSchema,
);

// ─── SOS Incident ────────────────────────────────────────────────────────────

export interface IV4SosIncident extends Document {
  patientId: string;
  idempotencyKey: string;
  revision: number;
  zonePinCode: string;
  manualAddress: string;
  landmark: string | null;
  triage: {
    whatHappened: string;
    isResponsive: V4TriageAnswerChoice;
    breathingNormally: V4TriageAnswerChoice;
    aiStructuredNote: string | null;
  };
  ambulanceStatus: V4ResponderStatus;
  doctorStatus: V4ResponderStatus;
  partnerConfirmed: boolean;
  ambulanceDetail: string | null;
  doctorDetail: string | null;
  familyAlerts: Array<{
    contactId: string;
    contactName: string;
    status: "SENT" | "FAILED" | "UNAVAILABLE";
    includedLocation: boolean;
    passportAttached: false;
    detail: string;
  }>;
  passportConsentId: string | null;
  cancelRequested: boolean;
  cancelNotice: string | null;
  lastVerifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const V4SosIncidentSchema = new Schema<IV4SosIncident>(
  {
    patientId: { type: String, required: true, index: true },
    idempotencyKey: { type: String, required: true },
    revision: { type: Number, required: true, default: 1 },
    zonePinCode: { type: String, required: true },
    manualAddress: { type: String, required: true },
    landmark: { type: String, default: null },
    triage: {
      whatHappened: { type: String, default: "" },
      isResponsive: { type: String, enum: V4TriageAnswerChoiceSchema.options, default: "SKIPPED" },
      breathingNormally: { type: String, enum: V4TriageAnswerChoiceSchema.options, default: "SKIPPED" },
      aiStructuredNote: { type: String, default: null },
    },
    ambulanceStatus: { type: String, enum: V4ResponderStatusSchema.options, default: "REQUESTED" },
    doctorStatus: { type: String, enum: V4ResponderStatusSchema.options, default: "NOT_REQUESTED" },
    partnerConfirmed: { type: Boolean, default: false },
    ambulanceDetail: { type: String, default: null },
    doctorDetail: { type: String, default: null },
    familyAlerts: {
      type: [
        new Schema(
          {
            contactId: { type: String, required: true },
            contactName: { type: String, required: true },
            status: { type: String, enum: ["SENT", "FAILED", "UNAVAILABLE"], required: true },
            includedLocation: { type: Boolean, required: true },
            passportAttached: { type: Boolean, default: false },
            detail: { type: String, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    passportConsentId: { type: String, default: null },
    cancelRequested: { type: Boolean, default: false },
    cancelNotice: { type: String, default: null },
    lastVerifiedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
V4SosIncidentSchema.index({ patientId: 1, idempotencyKey: 1 }, { unique: true });
export const V4SosIncident = mongoose.model<IV4SosIncident>("V4SosIncident", V4SosIncidentSchema);

// ─── Visits (/visits) ────────────────────────────────────────────────────────

export interface IV4VisitSlot extends Document {
  doctorId: string;
  doctorName: string;
  specialty: string;
  zonePinCode: string;
  slotLabel: string;
  slotStart: Date;
  mode: V4VisitBookingMode;
  feePaise: number;
  bookedCount: number;
  capacity: number;
  revision: number;
}

const V4VisitSlotSchema = new Schema<IV4VisitSlot>(
  {
    doctorId: { type: String, required: true },
    doctorName: { type: String, required: true },
    specialty: { type: String, required: true },
    zonePinCode: { type: String, required: true },
    slotLabel: { type: String, required: true },
    slotStart: { type: Date, required: true },
    mode: { type: String, enum: V4VisitBookingModeSchema.options, required: true },
    feePaise: { type: Number, required: true },
    bookedCount: { type: Number, default: 0 },
    capacity: { type: Number, default: 1 },
    revision: { type: Number, default: 1 },
  },
  { timestamps: true },
);
export const V4VisitSlot = mongoose.model<IV4VisitSlot>("V4VisitSlot", V4VisitSlotSchema);

export interface IV4VisitBooking extends Document {
  patientId: string;
  idempotencyKey: string;
  doctorId: string;
  doctorName: string;
  slotId: string;
  mode: V4VisitBookingMode;
  zonePinCode: string;
  addressLine: string;
  chiefConcern: string;
  feePaise: number;
  etaTargetMinutes: number | null;
  cancellationTerms: string;
  status: V4VisitStatus;
  refundPaise: number;
  linkedV3PrescriptionId: string | null;
  revision: number;
  createdAt: Date;
}

const V4VisitBookingSchema = new Schema<IV4VisitBooking>(
  {
    patientId: { type: String, required: true, index: true },
    idempotencyKey: { type: String, required: true },
    doctorId: { type: String, required: true },
    doctorName: { type: String, required: true },
    slotId: { type: String, required: true },
    mode: { type: String, enum: V4VisitBookingModeSchema.options, required: true },
    zonePinCode: { type: String, required: true },
    addressLine: { type: String, required: true },
    chiefConcern: { type: String, required: true },
    feePaise: { type: Number, required: true },
    etaTargetMinutes: { type: Number, default: null },
    cancellationTerms: { type: String, required: true },
    status: { type: String, enum: V4VisitStatusSchema.options, required: true },
    refundPaise: { type: Number, default: 0 },
    linkedV3PrescriptionId: { type: String, default: null },
    revision: { type: Number, default: 1 },
  },
  { timestamps: true },
);
V4VisitBookingSchema.index({ patientId: 1, idempotencyKey: 1 }, { unique: true });
export const V4VisitBooking = mongoose.model<IV4VisitBooking>("V4VisitBooking", V4VisitBookingSchema);

// ─── Lab Bookings (/lab-bookings) ────────────────────────────────────────────

export interface IV4LabBooking extends Document {
  patientId: string;
  idempotencyKey: string;
  testCode: string;
  testName: string;
  preparationInstructions: string;
  partnerName: string;
  slotWindow: string;
  zonePinCode: string;
  collectionAddress: string;
  pricePaise: number;
  status: V4LabBookingStatus;
  reportBlobId: string | null;
  savedToHealthRecordId: string | null;
  logisticsTaskId: string | null;
  revision: number;
  createdAt: Date;
}

const V4LabBookingSchema = new Schema<IV4LabBooking>(
  {
    patientId: { type: String, required: true, index: true },
    idempotencyKey: { type: String, required: true },
    testCode: { type: String, required: true },
    testName: { type: String, required: true },
    preparationInstructions: { type: String, required: true },
    partnerName: { type: String, required: true },
    slotWindow: { type: String, required: true },
    zonePinCode: { type: String, required: true },
    collectionAddress: { type: String, required: true },
    pricePaise: { type: Number, required: true },
    status: { type: String, enum: V4LabBookingStatusSchema.options, default: "BOOKED" },
    reportBlobId: { type: String, default: null },
    savedToHealthRecordId: { type: String, default: null },
    logisticsTaskId: { type: String, default: null },
    revision: { type: Number, default: 1 },
  },
  { timestamps: true },
);
V4LabBookingSchema.index({ patientId: 1, idempotencyKey: 1 }, { unique: true });
export const V4LabBooking = mongoose.model<IV4LabBooking>("V4LabBooking", V4LabBookingSchema);

// ─── Donations (/donations) ──────────────────────────────────────────────────

export interface IV4Donation extends Document {
  patientId: string;
  idempotencyKey: string;
  medicineName: string;
  packDescription: string;
  batchNumber: string;
  expiryDate: Date;
  quantity: number;
  sealIntact: boolean;
  storageDeclaration: string;
  piiRemovedConfirmed: boolean;
  labelBlobId: string | null;
  status: V4DonationStatus;
  rejectionReason: string | null;
  ngoPartnerName: string | null;
  pickupAddress: string | null;
  pickupWindow: string | null;
  logisticsTaskId: string | null;
  ngoCallbackKeys: string[];
  acknowledgementId: string | null;
  acknowledgementText: string | null;
  taxEligible: false;
  revision: number;
  createdAt: Date;
}

const V4DonationSchema = new Schema<IV4Donation>(
  {
    patientId: { type: String, required: true, index: true },
    idempotencyKey: { type: String, required: true },
    medicineName: { type: String, required: true },
    packDescription: { type: String, required: true },
    batchNumber: { type: String, required: true },
    expiryDate: { type: Date, required: true },
    quantity: { type: Number, required: true },
    sealIntact: { type: Boolean, required: true },
    storageDeclaration: { type: String, required: true },
    piiRemovedConfirmed: { type: Boolean, default: true },
    labelBlobId: { type: String, default: null },
    status: { type: String, enum: V4DonationStatusSchema.options, required: true },
    rejectionReason: { type: String, default: null },
    ngoPartnerName: { type: String, default: null },
    pickupAddress: { type: String, default: null },
    pickupWindow: { type: String, default: null },
    logisticsTaskId: { type: String, default: null },
    ngoCallbackKeys: { type: [String], default: [] },
    acknowledgementId: { type: String, default: null },
    acknowledgementText: { type: String, default: null },
    taxEligible: { type: Boolean, default: false },
    revision: { type: Number, default: 1 },
  },
  { timestamps: true },
);
V4DonationSchema.index({ patientId: 1, idempotencyKey: 1 }, { unique: true });
export const V4Donation = mongoose.model<IV4Donation>("V4Donation", V4DonationSchema);

// ─── Insurance, Employer Benefits, AYUSH & Refill Drafts ─────────────────────

export interface IV4EligibilityCheck extends Document {
  patientId: string;
  partnerCode: string;
  maskedMemberId: string;
  consentAccepted: boolean;
  outcome: V4EligibilityOutcome;
  coverageLimitPaise: number;
  notice: string;
  createdAt: Date;
}

const V4EligibilityCheckSchema = new Schema<IV4EligibilityCheck>(
  {
    patientId: { type: String, required: true, index: true },
    partnerCode: { type: String, required: true },
    maskedMemberId: { type: String, required: true },
    consentAccepted: { type: Boolean, required: true },
    outcome: { type: String, enum: V4EligibilityOutcomeSchema.options, required: true },
    coverageLimitPaise: { type: Number, default: 0 },
    notice: { type: String, required: true },
  },
  { timestamps: true },
);
export const V4EligibilityCheck = mongoose.model<IV4EligibilityCheck>(
  "V4EligibilityCheck",
  V4EligibilityCheckSchema,
);

export interface IV4InsuranceClaim extends Document {
  partnerId?:string;
  patientId: string;
  idempotencyKey: string;
  eligibilityCheckId: string;
  amountPaise: number;
  evidenceRecordIds: string[];
  status: V4ClaimStatus;
  infoRequestPrompt: string | null;
  notes: string;
  rejectionReason: string | null;
  settledPaise: number;
  revision: number;
  createdAt: Date;
}

const V4InsuranceClaimSchema = new Schema<IV4InsuranceClaim>(
  {
    partnerId:String,
    patientId: { type: String, required: true, index: true },
    idempotencyKey: { type: String, required: true },
    eligibilityCheckId: { type: String, required: true },
    amountPaise: { type: Number, required: true },
    evidenceRecordIds: { type: [String], default: [] },
    status: { type: String, enum: V4ClaimStatusSchema.options, default: "SUBMITTED" },
    infoRequestPrompt: { type: String, default: null },
    notes: { type: String, required: true },
    rejectionReason: { type: String, default: null },
    settledPaise: { type: Number, default: 0 },
    revision: { type: Number, default: 1 },
  },
  { timestamps: true },
);
V4InsuranceClaimSchema.index({ patientId: 1, idempotencyKey: 1 }, { unique: true });
export const V4InsuranceClaim = mongoose.model<IV4InsuranceClaim>(
  "V4InsuranceClaim",
  V4InsuranceClaimSchema,
);

export interface IV4BenefitPlan extends Document {
  patientId: string;
  employerLabel: string;
  planName: string;
  annualCapPaise: number;
  usedPaise: number;
  expiresAt: Date;
}

const V4BenefitPlanSchema = new Schema<IV4BenefitPlan>(
  {
    patientId: { type: String, required: true, unique: true },
    employerLabel: { type: String, required: true },
    planName: { type: String, required: true },
    annualCapPaise: { type: Number, required: true },
    usedPaise: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);
export const V4BenefitPlan = mongoose.model<IV4BenefitPlan>("V4BenefitPlan", V4BenefitPlanSchema);

export interface IV4AyushItem extends Document {
  code: string;
  name: string;
  classicalReference: string;
  packSize: string;
  pricePaise: number;
  approvalStatus: "APPROVED" | "SUSPENDED" | "REJECTED";
  suspensionReason: string | null;
}

const V4AyushItemSchema = new Schema<IV4AyushItem>(
  {
    code: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    classicalReference: { type: String, required: true },
    packSize: { type: String, required: true },
    pricePaise: { type: Number, required: true },
    approvalStatus: {
      type: String,
      enum: ["APPROVED", "SUSPENDED", "REJECTED"],
      default: "APPROVED",
    },
    suspensionReason: { type: String, default: null },
  },
  { timestamps: true },
);
export const V4AyushItem = mongoose.model<IV4AyushItem>("V4AyushItem", V4AyushItemSchema);

export interface IV4RefillDraft extends Document {
  patientId: string;
  sourceChannel: "ALEXA_LINKED" | "GOOGLE_ASSISTANT_LINKED" | "VOICE_INTENT";
  spokenText: string;
  status: V4RefillDraftStatus;
  ambiguousMatches: Array<{
    medicineId: string;
    name: string;
    packSize: string | null;
    rxRequired: boolean;
  }>;
  selectedMedicineId: string | null;
  selectedQuantity: number | null;
  revision: number;
  createdAt: Date;
}

const V4RefillDraftSchema = new Schema<IV4RefillDraft>(
  {
    patientId: { type: String, required: true, index: true },
    sourceChannel: {
      type: String,
      enum: ["ALEXA_LINKED", "GOOGLE_ASSISTANT_LINKED", "VOICE_INTENT"],
      required: true,
    },
    spokenText: { type: String, required: true },
    status: { type: String, enum: V4RefillDraftStatusSchema.options, required: true },
    ambiguousMatches: {
      type: [
        new Schema(
          {
            medicineId: { type: String, required: true },
            name: { type: String, required: true },
            packSize: { type: String, default: null },
            rxRequired: { type: Boolean, default: false },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    selectedMedicineId: { type: String, default: null },
    selectedQuantity: { type: Number, default: null },
    revision: { type: Number, default: 1 },
  },
  { timestamps: true },
);
export const V4RefillDraft = mongoose.model<IV4RefillDraft>("V4RefillDraft", V4RefillDraftSchema);
