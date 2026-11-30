import { z } from "zod";
import { MongoIdSchema } from "./base";
import { DEFAULT_NEARBY_RADIUS_METERS, MAX_ITEMS_PER_ORDER } from "./order";
import { ServiceableStoreSchema } from "./commerce";

/**
 * Catalog read contract.
 *
 * Two data-minimization rules are encoded here rather than left to a handler:
 *  - a customer never receives an exact stock count, only a bucket;
 *  - a serviceable-store list never carries a price, so a ranking by price is not
 *    expressible from the payload.
 *
 * Contract owner: Consumer (V2-C-03). Frozen after Phase 3.
 */

export const MedicineSummaryDtoSchema = z.object({
  id: MongoIdSchema,
  name: z.string(),
  genericName: z.string().nullable(),
  manufacturer: z.string().nullable(),
  packSize: z.string().nullable(),
  composition: z.array(z.string()),
  /** Integer paise. `null` when the catalogue has no MRP, never 0. */
  mrpPaise: z.number().int().nonnegative().nullable(),
  /** Best selling price across serviceable stores at request time, integer paise. */
  sellingPaise: z.number().int().nonnegative().nullable(),
  rxRequired: z.boolean(),
  ddiCovered: z.boolean(),
});
export type MedicineSummaryDto = z.infer<typeof MedicineSummaryDtoSchema>;

export const MedicineDetailDtoSchema = MedicineSummaryDtoSchema.extend({
  /** Prescription handling note; explains the gate without naming a drug schedule. */
  prescriptionNote: z.string().nullable(),
});
export type MedicineDetailDto = z.infer<typeof MedicineDetailDtoSchema>;

export const CatalogSearchQuerySchema = z.object({
  q: z.string().max(80).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  rxOnly: z
    .preprocess((value) => {
      if (value === "true") return true;
      if (value === "false") return false;
      return value;
    }, z.boolean())
    .default(false),
});
export type CatalogSearchQuery = z.infer<typeof CatalogSearchQuerySchema>;

export const CatalogSearchResponseDtoSchema = z.object({
  data: z.array(MedicineSummaryDtoSchema),
  meta: z.object({
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    total: z.number().int().nonnegative(),
  }),
});
export type CatalogSearchResponseDto = z.infer<typeof CatalogSearchResponseDtoSchema>;

// ─── Serviceable stores ──────────────────────────────────────────────────────

/**
 * The nearby-store request optionally carries the cart so `canFulfilAll` can be answered for the
 * real basket rather than for a single item.
 */
export const NearbyStoresRequestSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  radiusMeters: z
    .number()
    .int()
    .min(100)
    .max(20_000)
    .default(DEFAULT_NEARBY_RADIUS_METERS),
  items: z
    .array(
      z.object({
        medicineId: MongoIdSchema,
        quantity: z.number().int().min(1),
      }),
    )
    .max(MAX_ITEMS_PER_ORDER)
    .default([]),
});
export type NearbyStoresRequest = z.infer<typeof NearbyStoresRequestSchema>;

/**
 * `priceRankingUsed` is a literal `false`. Publishing it in the response makes "ranking is
 * independent of price" an observable, testable property instead of only a code comment.
 */
export const ServiceableStoresResponseDtoSchema = z.object({
  stores: z.array(ServiceableStoreSchema),
  radiusMeters: z.number().int().positive(),
  priceRankingUsed: z.literal(false),
});
export type ServiceableStoresResponseDto = z.infer<typeof ServiceableStoresResponseDtoSchema>;

/** Fields that must never appear in a customer catalog or store payload. */
export const CUSTOMER_FORBIDDEN_CATALOG_FIELDS = [
  "stockQuantity",
  "onHandQty",
  "reservedQuantity",
  "reservedQty",
  "availableQty",
  "price",
  "margin",
  "cost",
] as const;
