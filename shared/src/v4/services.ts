import { z } from "zod";
import { MongoIdSchema } from "../v2/base";
import { ALLOWED_PRESCRIPTION_MIME_TYPES } from "../v2/prescription";

// ─── Visits (/visits) ────────────────────────────────────────────────────────

export const V4VisitBookingModeSchema = z.enum(["IMMEDIATE", "SCHEDULED"]);
export type V4VisitBookingMode = z.infer<typeof V4VisitBookingModeSchema>;

export const V4VisitStatusSchema = z.enum([
  "REQUESTED",
  "CONFIRMED",
  "REASSIGNED",
  "COMPLETED",
  "CANCELLED",
  "REFUNDED",
  "SLOT_LOST",
]);
export type V4VisitStatus = z.infer<typeof V4VisitStatusSchema>;

export const V4BookVisitInputSchema = z.object({
  doctorId: MongoIdSchema,
  slotId: z.string().trim().min(1),
  mode: V4VisitBookingModeSchema,
  zonePinCode: z.string().regex(/^\d{6}$/, "Enter a 6-digit PIN code"),
  addressLine: z.string().trim().min(4).max(300),
  chiefConcern: z.string().trim().min(3).max(400),
});
export type V4BookVisitInput = z.infer<typeof V4BookVisitInputSchema>;

// ─── Lab Bookings (/lab-bookings) ────────────────────────────────────────────

export const V4LabBookingStatusSchema = z.enum([
  "BOOKED",
  "SAMPLE_COLLECTED",
  "PROCESSING",
  "REPORT_READY",
  "CANCELLED",
]);
export type V4LabBookingStatus = z.infer<typeof V4LabBookingStatusSchema>;

export const V4CreateLabBookingInputSchema = z.object({
  testCode: z.string().trim().min(2).max(40),
  slotWindow: z.string().trim().min(3).max(80),
  zonePinCode: z.string().regex(/^\d{6}$/, "Enter a 6-digit PIN code"),
  collectionAddress: z.string().trim().min(4).max(300),
});
export type V4CreateLabBookingInput = z.infer<typeof V4CreateLabBookingInputSchema>;

// ─── Donations (/donations) ──────────────────────────────────────────────────

export const V4DonationStatusSchema = z.enum([
  "SUBMITTED",
  "SCREENING",
  "APPROVED",
  "REJECTED",
  "PICKUP_SCHEDULED",
  "PICKED_UP",
  "RECEIVED",
  "QUARANTINE_CHECK",
  "ACCEPTED",
]);
export type V4DonationStatus = z.infer<typeof V4DonationStatusSchema>;

export const V4CreateDonationInputSchema = z.object({
  medicineName: z.string().trim().min(2).max(120),
  packDescription: z.string().trim().min(2).max(120),
  batchNumber: z.string().trim().min(2).max(60),
  expiryDate: z.string().datetime(),
  quantity: z.number().int().min(1).max(200),
  sealIntact: z.boolean(),
  storageDeclaration: z.string().trim().min(5).max(300),
  piiRemovedConfirmed: z.boolean().default(true),
  labelFileName: z.string().max(160).optional(),
  labelMimeType: z.enum(ALLOWED_PRESCRIPTION_MIME_TYPES).optional(),
  labelContentBase64: z.string().optional(),
});
export type V4CreateDonationInput = z.infer<typeof V4CreateDonationInputSchema>;

export const V4ScheduleDonationPickupInputSchema = z.object({
  expectedRevision: z.number().int().min(1),
  ngoPartnerName: z.string().trim().min(2).max(120),
  pickupAddress: z.string().trim().min(4).max(300),
  pickupWindow: z.string().trim().min(3).max(80),
});
export type V4ScheduleDonationPickupInput = z.infer<typeof V4ScheduleDonationPickupInputSchema>;
