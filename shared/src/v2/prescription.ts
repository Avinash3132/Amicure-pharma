import { z } from "zod";
import { MongoIdSchema } from "./base";

/**
 * Prescription upload and review contract.
 *
 * Ownership split: the Consumer prompt owns **upload** and the review-pending UI. The
 * Pharmacist prompt owns the **review decision**. This module is the frozen interface
 * between them, so the Consumer side can be built and tested against the contract while
 * the review implementation is owned elsewhere.
 *
 * Contract owner: Consumer (V2-C-02). Frozen after Phase 2.
 */

export const PrescriptionStatusSchema = z.enum([
  "UPLOADED",
  "PENDING_REVIEW",
  "APPROVED",
  "REJECTED",
  "EXPIRED",
]);
export type PrescriptionStatus = z.infer<typeof PrescriptionStatusSchema>;

/** Canonical rejection reason codes. Neither portal may invent new ones. */
export const PRESCRIPTION_REJECTION_REASONS = [
  { code: "ILLEGIBLE", label: "Prescription is illegible" },
  { code: "INCOMPLETE", label: "Prescription is incomplete" },
  { code: "EXPIRED_RX", label: "Prescription has expired" },
  { code: "PRESCRIBER_INVALID", label: "Prescriber details are not valid" },
  { code: "ITEM_MISMATCH", label: "Requested items do not match the prescription" },
  { code: "SCHEDULED_DRUG", label: "Item cannot be dispensed on this prescription" },
] as const;

export const PrescriptionRejectionReasonSchema = z.enum(
  PRESCRIPTION_REJECTION_REASONS.map((reason) => reason.code) as [
    (typeof PRESCRIPTION_REJECTION_REASONS)[number]["code"],
    ...(typeof PRESCRIPTION_REJECTION_REASONS)[number]["code"][],
  ],
);
export type PrescriptionRejectionReason = z.infer<typeof PrescriptionRejectionReasonSchema>;

/** Accepted upload types, checked on declared type AND magic bytes. */
export const ALLOWED_PRESCRIPTION_MIME_TYPES = ["image/jpeg", "image/png", "application/pdf"] as const;
export type AllowedPrescriptionMimeType = (typeof ALLOWED_PRESCRIPTION_MIME_TYPES)[number];

export const MAX_PRESCRIPTION_BYTES = 8 * 1024 * 1024; // 8 MB
export const MIN_PRESCRIPTION_BYTES = 1024;

/** Signed URLs are short-lived and authorization-checked on every read. */
export const PRESCRIPTION_SIGNED_URL_TTL_SECONDS = 5 * 60;

export const PrescriptionUploadResponseDtoSchema = z.object({
  id: MongoIdSchema,
  status: PrescriptionStatusSchema,
  uploadedAt: z.string(),
  expiresAt: z.string().nullable(),
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int().positive(),
});
export type PrescriptionUploadResponseDto = z.infer<typeof PrescriptionUploadResponseDtoSchema>;

/** What the customer is allowed to see about their own prescription. */
export const PrescriptionStatusDtoSchema = z.object({
  id: MongoIdSchema,
  orderId: MongoIdSchema.nullable(),
  status: PrescriptionStatusSchema,
  /** Populated only when REJECTED, so the customer can act on it. */
  rejectionReason: PrescriptionRejectionReasonSchema.nullable(),
  rejectionNote: z.string().nullable(),
  reviewedAt: z.string().nullable(),
  uploadedAt: z.string(),
});
export type PrescriptionStatusDto = z.infer<typeof PrescriptionStatusDtoSchema>;

/**
 * The Pharmacist → Consumer decision payload. The Consumer portal consumes it; the
 * Pharmacist portal produces it.
 */
export const PrescriptionReviewDecisionSchema = z.object({
  prescriptionId: MongoIdSchema,
  decision: z.enum(["approve", "reject"]),
  pharmacistId: MongoIdSchema,
  reviewedAt: z.string(),
  reason: PrescriptionRejectionReasonSchema.optional(),
  note: z.string().max(500).optional(),
  /** Version of the order the review was performed against. */
  orderVersion: z.number().int().positive(),
});
export type PrescriptionReviewDecision = z.infer<typeof PrescriptionReviewDecisionSchema>;

/**
 * Magic-byte signatures used to confirm the file really is what it claims to be.
 * The declared MIME type alone is never trusted.
 */
export const PRESCRIPTION_MAGIC_BYTES: ReadonlyArray<{
  mime: AllowedPrescriptionMimeType;
  bytes: readonly number[];
}> = [
  { mime: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
  { mime: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: "application/pdf", bytes: [0x25, 0x50, 0x44, 0x46] },
];

export function detectPrescriptionMime(buffer: Uint8Array): AllowedPrescriptionMimeType | null {
  for (const signature of PRESCRIPTION_MAGIC_BYTES) {
    if (buffer.length < signature.bytes.length) continue;
    if (signature.bytes.every((byte, index) => buffer[index] === byte)) {
      return signature.mime;
    }
  }
  return null;
}
