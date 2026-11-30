import { z } from "zod";
import { MongoIdSchema } from "./base";
import { ORDER_REASON_MAX_LENGTH } from "./checkout";
import { DeliveryStateSchema, OrderStateSchema, type OrderState } from "./order";

/**
 * Live tracking, express eligibility and urgent-order contract (V2-C-05).
 *
 * Additive to the Phase 2 freeze: no Phase 2 schema is redefined here. Two rules shape this
 * module:
 *
 *  1. **Owner-scoped reads only.** Every shape is what the customer who owns the order may see.
 *     The pickup code the rider shows the pharmacy is deliberately not modelled at all, so this
 *     surface cannot leak it.
 *  2. **Unavailable means unavailable.** Express gates, fees and deadlines are Guide-defined and
 *     the Guide is absent (B1), and the routing provider is unbound (B3). Those fields are
 *     nullable and stay `null` rather than being filled with an invented value (D5).
 *
 * Contract owner: Consumer (V2-C-05).
 */

// ─── Live tracking ───────────────────────────────────────────────────────────

/**
 * A rider fix older than this is reported as `stale` instead of being drawn as a live position.
 * The value is a client freshness bound, not a Guide threshold.
 */
export const TRACKING_LOCATION_STALE_AFTER_SECONDS = 120;

/**
 * The map is loaded lazily and only once the delivery has actually started. Before that there is
 * nothing to draw, so the client must not fetch the tiles at all.
 */
export const ORDER_MAP_ELIGIBLE_STATES: readonly OrderState[] = ["OUT_FOR_DELIVERY"];

export function isMapEligible(state: OrderState): boolean {
  return ORDER_MAP_ELIGIBLE_STATES.includes(state);
}

export const TrackingLocationDtoSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyMeters: z.number().nonnegative().optional(),
  recordedAt: z.string(),
  /** True when `recordedAt` is older than `TRACKING_LOCATION_STALE_AFTER_SECONDS`. */
  stale: z.boolean(),
});
export type TrackingLocationDto = z.infer<typeof TrackingLocationDtoSchema>;

export const OrderTrackingDtoSchema = z.object({
  orderId: MongoIdSchema,
  state: OrderStateSchema,
  version: z.number().int().positive(),
  deliveryState: DeliveryStateSchema,
  timeline: z.array(
    z.object({
      state: OrderStateSchema,
      at: z.string(),
    }),
  ),
  /** The order's own `updatedAt`; the stepper shows this as "last updated". */
  lastUpdatedAt: z.string(),
  /** Whether the client may load the map, and why not when it may not. */
  map: z.object({
    eligible: z.boolean(),
    reason: z.string().nullable(),
  }),
  /** Last accepted rider position. Null until the delivery partner publishes one. */
  location: TrackingLocationDtoSchema.nullable(),
  /**
   * Null while the routing provider is unbound (B3). The screen shows "estimating" rather than a
   * fabricated number.
   */
  etaMinutes: z.number().int().nonnegative().nullable(),
  /** Delivery-partner facts only; never the rider's name or phone (DTO minimization). */
  rider: z.object({
    assigned: z.boolean(),
  }),
});
export type OrderTrackingDto = z.infer<typeof OrderTrackingDtoSchema>;

// ─── Delivery handover OTP ───────────────────────────────────────────────────

/**
 * The handover code is released only once the parcel is out for delivery. Any earlier read is an
 * explicit "not yet", never an empty string.
 */
export const DELIVERY_OTP_RELEASED_STATES: readonly OrderState[] = ["OUT_FOR_DELIVERY"];

export const DeliveryHandoverOtpDtoSchema = z.object({
  orderId: MongoIdSchema,
  available: z.boolean(),
  /** The code the customer reads to the rider. The pharmacy pickup code is never sent here. */
  otp: z.string().nullable(),
  expiresAt: z.string().nullable(),
  /** Why the code is not available yet, when it is not. */
  reason: z.string().nullable(),
});
export type DeliveryHandoverOtpDto = z.infer<typeof DeliveryHandoverOtpDtoSchema>;

// ─── Express eligibility ─────────────────────────────────────────────────────

/**
 * Zone identity is unresolved (B6), so the pilot pin code is the zone key, exactly as the flag
 * store already assumes.
 */
export const ExpressEligibilityQuerySchema = z.object({
  pinCode: z.string().min(4).max(10),
});
export type ExpressEligibilityQuery = z.infer<typeof ExpressEligibilityQuerySchema>;

/**
 * Guide-configured express gates. The Guide is absent (B1), so no gate is configured and the
 * capability cannot be described as eligible. The list is published empty rather than filled with
 * invented conditions.
 */
export const EXPRESS_GATES: readonly string[] = [];

export const ExpressEligibilityDtoSchema = z.object({
  zoneId: z.string(),
  eligible: z.boolean(),
  /** Null while express is unavailable; never a guessed fee. */
  feePaise: z.number().int().nonnegative().nullable(),
  /** Minutes from pharmacist approval to dispatch (Rx SLA starts at approval). */
  deadlineMinutes: z.number().int().positive().nullable(),
  /** Each configured gate and whether it passes. Empty until the Guide defines them (B1). */
  gates: z.array(z.object({ code: z.string(), satisfied: z.boolean() })),
  reason: z.string().nullable(),
});
export type ExpressEligibilityDto = z.infer<typeof ExpressEligibilityDtoSchema>;

// ─── Urgent (emergency) request ──────────────────────────────────────────────

/**
 * Guide-defined urgent reasons are not available (B1), so the published list is empty and the
 * reason is a bounded free string until the Guide fixes the vocabulary. The whole capability is
 * additionally release-blocked by the outstanding legal review (B7).
 */
export const URGENT_REASONS: readonly { code: string; label: string }[] = [];

export const UrgentOrderRequestSchema = z.object({
  /** The order version the customer is acting on; a change invalidates the request. */
  orderVersion: z.number().int().positive(),
  reason: z.string().min(1).max(ORDER_REASON_MAX_LENGTH).optional(),
});
export type UrgentOrderRequest = z.infer<typeof UrgentOrderRequestSchema>;
