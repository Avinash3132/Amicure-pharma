import { z } from "zod";
import { MongoIdSchema } from "./base";
import { StockBucketSchema } from "./order";

/**
 * Commerce reads: serviceable stores, store ranking, cart validation, saved templates.
 *
 * Contract owner: Consumer (V2-C-02). Frozen after Phase 2.
 */

// ─── Store ranking ───────────────────────────────────────────────────────────

export const ServiceableStoreSchema = z.object({
  storeId: MongoIdSchema,
  name: z.string(),
  distanceMeters: z.number().nonnegative(),
  etaMinutes: z.number().nonnegative(),
  /** True only when every cart item is available in this store at request time. */
  canFulfilAll: z.boolean(),
  /** Item-level availability so the UI can offer explicit removal. */
  availableCount: z.number().int().nonnegative(),
  requestedCount: z.number().int().nonnegative(),
});
export type ServiceableStore = z.infer<typeof ServiceableStoreSchema>;

/**
 * Ranking is fulfil-all → ETA → distance. Price is deliberately absent, and this list
 * exists so a reviewer can see that ranking by price is excluded by design
 * (V2-C-03 exit evidence: "ranking independence from prices").
 */
export const STORE_RANKING_KEYS = ["canFulfilAll", "etaMinutes", "distanceMeters"] as const;
export const STORE_RANKING_FORBIDDEN_KEYS = ["price", "sellingPrice", "discount", "margin"] as const;

export function compareStoresForRanking(a: ServiceableStore, b: ServiceableStore): number {
  if (a.canFulfilAll !== b.canFulfilAll) return a.canFulfilAll ? -1 : 1;
  if (a.etaMinutes !== b.etaMinutes) return a.etaMinutes - b.etaMinutes;
  if (a.distanceMeters !== b.distanceMeters) return a.distanceMeters - b.distanceMeters;
  return a.storeId.localeCompare(b.storeId);
}

export function rankServiceableStores(stores: readonly ServiceableStore[]): ServiceableStore[] {
  return [...stores].sort(compareStoresForRanking);
}

// ─── Cart validation ─────────────────────────────────────────────────────────

export const CartValidateRequestSchema = z.object({
  storeId: MongoIdSchema,
  items: z
    .array(
      z.object({
        medicineId: MongoIdSchema,
        quantity: z.number().int().min(1),
      }),
    )
    .min(1)
    .max(50),
  /** Version the client believes it holds, so a stale validation is detectable. */
  cartVersion: z.number().int().nonnegative().optional(),
});
export type CartValidateRequest = z.infer<typeof CartValidateRequestSchema>;

export const CartLineDtoSchema = z.object({
  medicineId: MongoIdSchema,
  name: z.string(),
  packSize: z.string().optional(),
  /** Integer paise. */
  mrpPaise: z.number().int().nonnegative().nullable(),
  sellingPaise: z.number().int().nonnegative(),
  quantity: z.number().int().positive(),
  linePaise: z.number().int().nonnegative(),
  /** Bucket only — exact counts are never sent to a customer. */
  stockBucket: StockBucketSchema,
  /** Server-authoritative per-line problem, so the UI can offer remove/switch. */
  issue: z.enum(["NONE", "OUT_OF_STOCK", "INSUFFICIENT_STOCK", "UNAVAILABLE_AT_STORE"]),
  rxRequired: z.boolean(),
  ddiCovered: z.boolean(),
});
export type CartLineDto = z.infer<typeof CartLineDtoSchema>;

export const CartFeeBreakdownSchema = z.object({
  itemsPaise: z.number().int().nonnegative(),
  deliveryFeePaise: z.number().int().nonnegative(),
  handlingFeePaise: z.number().int().nonnegative(),
  discountPaise: z.number().int().nonnegative(),
  payablePaise: z.number().int().nonnegative(),
});

export const CartValidateResponseDtoSchema = z.object({
  storeId: MongoIdSchema,
  cartVersion: z.number().int().nonnegative(),
  lines: z.array(CartLineDtoSchema),
  fees: CartFeeBreakdownSchema,
  /** True when the whole cart is orderable at this store right now. */
  orderable: z.boolean(),
  requiresPrescription: z.boolean(),
  ddi: z
    .object({
      severity: z.enum(["SEVERE", "MODERATE", "MINOR", "UNKNOWN", "NONE"]),
      /** Fixed copy. Never "safe". */
      message: z.string(),
      requiresPharmacistVerification: z.boolean(),
    })
    .optional(),
  flags: z.array(z.string()),
});
export type CartValidateResponseDto = z.infer<typeof CartValidateResponseDtoSchema>;

// ─── Saved medicine templates ────────────────────────────────────────────────

/**
 * The Guide did not specify template limits (blocker B1), so no Guide-derived limit is
 * asserted anywhere. `TEMPLATE_SAFETY_CAP` is a defensive bound against unbounded
 * document growth, explicitly not a product rule, and the feature flag stays OFF.
 */
export const TEMPLATE_SAFETY_CAP = 20;
export const GUIDE_TEMPLATE_LIMIT_SOURCE = "UNRESOLVED" as const;

export const MedicineTemplateItemSchema = z.object({
  medicineId: MongoIdSchema,
  quantity: z.number().int().min(1),
  /** True when the medicine is a regular (non-Rx) item, requiring explicit consent. */
  regularMedicine: z.boolean(),
});

export const MedicineTemplateSchema = z.object({
  id: MongoIdSchema,
  name: z.string().min(1).max(80),
  items: z.array(MedicineTemplateItemSchema).min(1).max(TEMPLATE_SAFETY_CAP),
  /** Consent captured for storing a regular-medicine list. */
  regularMedicineConsent: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type MedicineTemplate = z.infer<typeof MedicineTemplateSchema>;

export const CreateMedicineTemplateSchema = z.object({
  name: z.string().min(1).max(80),
  items: z.array(MedicineTemplateItemSchema).min(1).max(TEMPLATE_SAFETY_CAP),
  regularMedicineConsent: z.boolean(),
});
export type CreateMedicineTemplate = z.infer<typeof CreateMedicineTemplateSchema>;

/**
 * Applying a template never reuses old approvals. An old approval is context only.
 */
export const TEMPLATE_REVALIDATION_RULES = {
  revalidatePrices: true,
  revalidateStock: true,
  revalidateSlots: true,
  revalidatePrescriptions: true,
  previousApprovalIsContextOnly: true,
  excludeContentsFromLogs: true,
} as const;

// ─── DDI ─────────────────────────────────────────────────────────────────────

export const DdiSeveritySchema = z.enum(["SEVERE", "MODERATE", "MINOR", "UNKNOWN"]);
export type DdiSeverity = z.infer<typeof DdiSeveritySchema>;

/**
 * Fixed user-facing copy. The absence of a finding is reported as "no interaction found
 * in our data" — the word "safe" must never appear.
 */
export const DDI_COPY = {
  SEVERE: "A severe interaction was found in our data. A pharmacist must review this.",
  MODERATE: "A moderate interaction was found in our data. A pharmacist will review this.",
  MINOR: "A minor interaction was found in our data.",
  UNKNOWN: "Interaction coverage is incomplete. A pharmacist will verify this.",
  NONE: "No interaction found in our data.",
} as const;

export const DDI_FORBIDDEN_WORDS = ["safe", "no risk", "harmless", "guaranteed"] as const;

export const DdiFindingSchema = z.object({
  medicineAId: MongoIdSchema,
  medicineBId: MongoIdSchema,
  severity: DdiSeveritySchema,
  summary: z.string(),
  sourceVersion: z.string(),
});
export type DdiFinding = z.infer<typeof DdiFindingSchema>;

export const DdiCheckRequestSchema = z.object({
  medicineIds: z.array(MongoIdSchema).min(2).max(50),
});
export type DdiCheckRequest = z.infer<typeof DdiCheckRequestSchema>;

export const DdiCheckResponseDtoSchema = z.object({
  severity: z.enum(["SEVERE", "MODERATE", "MINOR", "UNKNOWN", "NONE"]),
  message: z.string(),
  findings: z.array(DdiFindingSchema),
  requiresPharmacistVerification: z.boolean(),
  /** Dataset version the result was computed against; part of the cache key. */
  datasetVersion: z.string(),
  /** True when `datasetVersion` is a licensed production dataset rather than a fixture. */
  licensed: z.boolean(),
});
export type DdiCheckResponseDto = z.infer<typeof DdiCheckResponseDtoSchema>;

/** Severity is computed on every cart change; no cached approval survives a change. */
export function severityFromFindings(findings: readonly DdiFinding[]): DdiSeverity | "NONE" {
  if (findings.length === 0) return "NONE";
  for (const severity of ["SEVERE", "MODERATE", "MINOR", "UNKNOWN"] as const) {
    if (findings.some((finding) => finding.severity === severity)) return severity;
  }
  return "UNKNOWN";
}

export function requiresPharmacistVerification(severity: DdiSeverity | "NONE"): boolean {
  return severity === "SEVERE" || severity === "MODERATE" || severity === "UNKNOWN";
}

/** DDI performance target from the master prompt. */
export const DDI_P95_TARGET_MS = 150;
export const DDI_TARGET_ITEM_COUNT = 20;
