import { z } from "zod";
import { MongoIdSchema } from "./v2/base";

/**
 * Common Zod schemas for Amicure Pharma.
 * Shared between client and server for strict validation.
 *
 * V2 contracts live under `./v2` and are re-exported at the bottom of this file.
 */

// ─── Base Schemas ────────────────────────────────────────────────────────────

// `MongoIdSchema` is re-exported from `./v2/base` so there is exactly one definition.

// ─── Auth ────────────────────────────────────────────────────────────────────

export const RequestOtpSchema = z.object({
  phone: z.string().regex(/^\+91[6-9]\d{9}$/, "Enter a valid 10-digit Indian mobile number"),
});

export const VerifyOtpSchema = z.object({
  phone: z.string().regex(/^\+91[6-9]\d{9}$/, "Invalid phone number"),
  otp: z.string().length(6, "OTP must be exactly 6 digits"),
});

// ─── Medicine ────────────────────────────────────────────────────────────────

export const MedicineSchema = z.object({
  _id: MongoIdSchema.optional(),
  name: z.string().min(1, "Name is required"),
  genericName: z.string().optional(),
  composition: z.array(z.string()).optional(),
  manufacturer: z.string().optional(),
  packSize: z.string().optional(),
  mrp: z.number().min(0).optional(),
  sellingPrice: z.number().min(0).optional(),
  rxRequired: z.boolean().default(false),
  ddiCovered: z.boolean().default(false),
  status: z.enum(["active", "retired"]).default("active"),
  isTestData: z.boolean().default(false),
});

export const MedicineSearchSchema = z.object({
  q: z.string().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  rxRequired: z
    .preprocess((value) => {
      if (value === "true") return true;
      if (value === "false") return false;
      return value;
    }, z.boolean())
    .optional(),
  status: z.enum(["active", "retired"]).default("active"),
});

export const MedicineImportSchema = z.array(MedicineSchema);

// ─── Pharmacy ────────────────────────────────────────────────────────────────

export const PharmacyOnboardingSchema = z.object({
  name: z.string().min(2, "Pharmacy name is required"),
  licenceNo: z.string().min(5, "Valid licence number is required"),
  location: z.object({
    type: z.literal("Point"),
    coordinates: z.tuple([z.number(), z.number()]), // [lng, lat]
  }),
  pinCode: z.string().regex(/^\d{6}$/, "Invalid 6-digit pin code"),
  slotConfig: z.object({
    standardSlotMinutes: z.number().default(120),
    maxConcurrentOrders: z.number().default(50),
  }),
  documents: z.array(z.string()).min(1, "At least one document is required"),
});

// ─── Order ───────────────────────────────────────────────────────────────────

export const OrderAddressSchema = z.object({
  line1: z.string().min(1, "Address line 1 is required"),
  line2: z.string().optional(),
  city: z.string().min(1, "City is required"),
  pinCode: z.string().regex(/^\d{6}$/, "Invalid 6-digit pin code"),
  state: z.string().min(1, "State is required"),
});

export const OrderSlotSchema = z.object({
  type: z.enum(["scheduled", "2-hour"]),
  windowStart: z.string().datetime(),
  windowEnd: z.string().datetime(),
});

export const CreateOrderSchema = z.object({
  pharmacyId: MongoIdSchema,
  items: z.array(z.object({
    medicineId: MongoIdSchema,
    quantity: z.number().int().min(1),
  })).min(1, "Cart cannot be empty"),
  address: OrderAddressSchema,
  slot: OrderSlotSchema,
  paymentMethod: z.enum(["cod", "razorpay"]),
});

// ─── Audit ───────────────────────────────────────────────────────────────────

export const AuditRoleSchema = z.enum(["pharmacist", "admin", "system", "pharmacy_staff", "customer"]);
export const AuditEntitySchema = z.enum(["order", "prescription", "payment", "pharmacy", "medicine", "user"]);

// ─── V2 contracts ────────────────────────────────────────────────────────────

export * from "./v2";

export * from "./pharmacist-v3";

export * from "./healthcare-v3";
// ─── V3 contracts (development adapter layer pending Admin V3 integration) ────

export * from "./v3";

// ─── V4 consumer contracts (local adapter pending V4 foundation) ───────────────

export * from "./v4";
