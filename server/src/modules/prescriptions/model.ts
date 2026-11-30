import mongoose, { Schema, type Document } from "mongoose";

/**
 * V1 prescription store (V1-501 / V1-503 / V1-504).
 *
 * One private object per uploaded document, plus the review decision. The document itself never
 * lives in Mongo — only its storage key does — so the private prescription store stays the only
 * place the image/PDF is readable, and every read goes through a short-lived signed URL.
 *
 * `status` is the small state machine the pharmacist console renders:
 *   QUEUED → REVIEWING → APPROVED | REJECTED
 */

export const V1_PRESCRIPTION_STATUSES = [
  "QUEUED",
  "REVIEWING",
  "APPROVED",
  "REJECTED",
] as const;
export type V1PrescriptionStatus = (typeof V1_PRESCRIPTION_STATUSES)[number];

export interface IPrescription extends Document {
  customerId: mongoose.Types.ObjectId;
  orderId: mongoose.Types.ObjectId | null;
  pharmacyId: mongoose.Types.ObjectId | null;
  /** Key in the private object store; the document bytes are never persisted here. */
  storageKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  status: V1PrescriptionStatus;
  reviewerId: mongoose.Types.ObjectId | null;
  reason: string | null;
  note: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const PrescriptionSchema = new Schema<IPrescription>(
  {
    customerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: "Order", default: null, index: true },
    pharmacyId: { type: Schema.Types.ObjectId, ref: "Pharmacy", default: null, index: true },
    storageKey: { type: String, required: true },
    fileName: { type: String, required: true },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true, min: 1 },
    status: { type: String, enum: V1_PRESCRIPTION_STATUSES, default: "QUEUED", index: true },
    reviewerId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    reason: { type: String, default: null },
    note: { type: String, default: null },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// The pharmacist queue is "oldest waiting first", so the status+age index answers it directly.
PrescriptionSchema.index({ status: 1, createdAt: 1 });

export const Prescription = mongoose.model<IPrescription>("Prescription", PrescriptionSchema);
