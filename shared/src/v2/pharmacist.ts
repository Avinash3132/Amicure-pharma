import { z } from "zod";
import { PrescriptionRejectionReasonSchema } from "./prescription";
export const PHARMACIST_CONTRACT_VERSION = "v2-pharmacist-1";
export const PharmacyPhoneSchema = z.string().regex(/^\+91[6-9]\d{9}$/);
export const PharmacyReasonSchema = z.string().trim().min(8).max(300);
export const PartnerApplicationSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    ownerName: z.string().trim().min(2).max(80),
    phone: PharmacyPhoneSchema,
    licenseNumber: z.string().trim().min(3).max(80),
    pharmacistRegistration: z.string().trim().max(100).default(""),
    address: z
      .object({
        street: z.string().trim().min(5).max(200),
        city: z.string().trim().min(2).max(80),
        state: z.string().trim().min(2).max(80),
        zipCode: z.string().regex(/^\d{6}$/),
      })
      .strict(),
    longitude: z.number().min(-180).max(180),
    latitude: z.number().min(-90).max(90),
    consent: z.literal(true),
  })
  .strict();
export const PharmacyInventorySchema = z
  .object({
    medicineId: z.string().regex(/^[a-f\d]{24}$/i),
    onHandQty: z.number().int().min(0).max(1_000_000),
    pricePaise: z.number().int().positive().max(100_000_000),
    version: z.number().int().min(0).optional(),
    reason: PharmacyReasonSchema,
  })
  .strict();
export const PharmacyReviewSchema = z
  .object({
    version: z.number().int().positive(),
    leaseToken: z.string().min(30).max(100),
    decision: z.enum(["approve", "reject"]),
    reason: PrescriptionRejectionReasonSchema.optional(),
    note: z.string().trim().max(300).default(""),
    checkedItemIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).max(50),
    verificationConfirmed: z.boolean(),
    severeAcknowledged: z.boolean().default(false),
    datasetVersion: z.string().max(150),
  })
  .strict();
export interface PharmacyIdentity {
  id: string;
  name: string;
  role: "store_staff" | "pharmacist";
  owner: boolean;
  storeId: string;
  storeName: string;
  storeStatus: string;
  status: string;
  phoneMasked: string;
}
export interface PharmacyOrderRow {
  id: string;
  state: string;
  paymentState: string;
  paymentMethod: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  totalPaise: number;
  requiresPrescription: boolean;
  prescriptionId: string | null;
  itemCount: number;
  allowedActions: string[];
}
