import { z } from "zod";
import { MongoIdSchema } from "./base";

/**
 * Order, payment, leg and delivery state machines.
 *
 * These four machines are distinct and are synchronized only by guarded domain commands.
 * A single `status` field cannot express them (V1 defect V2-C-01-05).
 *
 * Contract owner: Consumer (V2-C-02). Frozen after Phase 2.
 */

/** V1 rows carry schemaVersion 1; every V2 row carries 2. */
export const ORDER_SCHEMA_VERSION_V1 = 1;
export const ORDER_SCHEMA_VERSION_V2 = 2;

/** Business constants. The Guide may change these; until it does, they are authoritative. */
export const PAYMENT_HOLD_MINUTES = 15;
export const DEFAULT_NEARBY_RADIUS_METERS = 2000;
export const MAX_ITEMS_PER_ORDER = 50;

// ─── Order state machine ─────────────────────────────────────────────────────

export const OrderStateSchema = z.enum([
  "PENDING_PRESCRIPTION",
  "PENDING_PAYMENT",
  "PLACED",
  "ACCEPTED",
  "PACKED",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "REJECTED",
  "CANCELLED",
  "EXPIRED",
]);
export type OrderState = z.infer<typeof OrderStateSchema>;

export const ORDER_TRANSITIONS: Readonly<Record<OrderState, readonly OrderState[]>> = {
  PENDING_PRESCRIPTION: ["PENDING_PAYMENT", "PLACED", "REJECTED", "CANCELLED", "EXPIRED"],
  PENDING_PAYMENT: ["PLACED", "CANCELLED", "EXPIRED"],
  PLACED: ["ACCEPTED", "REJECTED", "CANCELLED"],
  ACCEPTED: ["PACKED", "REJECTED", "CANCELLED"],
  PACKED: ["OUT_FOR_DELIVERY"],
  OUT_FOR_DELIVERY: ["DELIVERED"],
  DELIVERED: [],
  REJECTED: [],
  CANCELLED: [],
  EXPIRED: [],
};

/** Terminal states never transition again. */
export const ORDER_TERMINAL_STATES: readonly OrderState[] = [
  "DELIVERED",
  "REJECTED",
  "CANCELLED",
  "EXPIRED",
];

/** Rx orders may not progress beyond this state until a pharmacist approves. */
export const RX_GATE_STATE: OrderState = "PENDING_PRESCRIPTION";

export function canTransitionOrder(from: OrderState, to: OrderState): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}

// ─── Payment state machine ───────────────────────────────────────────────────

export const PaymentStateSchema = z.enum([
  "NOT_REQUIRED",
  "PENDING",
  "AUTHORIZED",
  "CAPTURED",
  "FAILED",
  "REFUNDED",
  "PARTIALLY_REFUNDED",
]);
export type PaymentState = z.infer<typeof PaymentStateSchema>;

export const PAYMENT_TRANSITIONS: Readonly<Record<PaymentState, readonly PaymentState[]>> = {
  NOT_REQUIRED: [],
  PENDING: ["AUTHORIZED", "CAPTURED", "FAILED"],
  AUTHORIZED: ["CAPTURED", "FAILED"],
  CAPTURED: ["PARTIALLY_REFUNDED", "REFUNDED"],
  FAILED: [],
  PARTIALLY_REFUNDED: ["PARTIALLY_REFUNDED", "REFUNDED"],
  REFUNDED: [],
};

export function canTransitionPayment(from: PaymentState, to: PaymentState): boolean {
  return PAYMENT_TRANSITIONS[from].includes(to);
}

// ─── Leg state machine (one leg per normal order) ────────────────────────────

export const LegStateSchema = z.enum([
  "PENDING",
  "ACCEPTED",
  "PACKED",
  "PICKED_UP",
  "DELIVERED",
  "FAILED",
  "CANCELLED",
]);
export type LegState = z.infer<typeof LegStateSchema>;

export const LEG_TRANSITIONS: Readonly<Record<LegState, readonly LegState[]>> = {
  PENDING: ["ACCEPTED", "CANCELLED"],
  ACCEPTED: ["PACKED", "CANCELLED"],
  PACKED: ["PICKED_UP", "CANCELLED"],
  PICKED_UP: ["DELIVERED", "FAILED"],
  DELIVERED: [],
  FAILED: [],
  CANCELLED: [],
};

export function canTransitionLeg(from: LegState, to: LegState): boolean {
  return LEG_TRANSITIONS[from].includes(to);
}

// ─── Delivery state machine ──────────────────────────────────────────────────

export const DeliveryStateSchema = z.enum([
  "UNASSIGNED",
  "ASSIGNED",
  "PICKED_UP",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "FAILED",
]);
export type DeliveryState = z.infer<typeof DeliveryStateSchema>;

export const DELIVERY_TRANSITIONS: Readonly<Record<DeliveryState, readonly DeliveryState[]>> = {
  UNASSIGNED: ["ASSIGNED"],
  ASSIGNED: ["PICKED_UP", "FAILED"],
  PICKED_UP: ["OUT_FOR_DELIVERY", "FAILED"],
  OUT_FOR_DELIVERY: ["DELIVERED", "FAILED"],
  DELIVERED: [],
  FAILED: [],
};

export function canTransitionDelivery(from: DeliveryState, to: DeliveryState): boolean {
  return DELIVERY_TRANSITIONS[from].includes(to);
}

// ─── Stock buckets for customer-facing DTOs ──────────────────────────────────

export const StockBucketSchema = z.enum(["IN_STOCK", "LOW_STOCK", "OUT_OF_STOCK"]);
export type StockBucket = z.infer<typeof StockBucketSchema>;

/** A customer never learns an exact stock count (V2-C-03 exit evidence). */
export function stockBucket(availableQty: number): StockBucket {
  if (!Number.isFinite(availableQty) || availableQty <= 0) return "OUT_OF_STOCK";
  if (availableQty <= 5) return "LOW_STOCK";
  return "IN_STOCK";
}

// ─── DTOs (explicit allowlists, never raw documents) ─────────────────────────

export const OrderItemDtoSchema = z.object({
  medicineId: MongoIdSchema,
  name: z.string(),
  packSize: z.string().optional(),
  unitPaise: z.number().int().nonnegative(),
  quantity: z.number().int().positive(),
  linePaise: z.number().int().nonnegative(),
  rxRequired: z.boolean(),
});
export type OrderItemDto = z.infer<typeof OrderItemDtoSchema>;

export const OrderTotalsDtoSchema = z.object({
  itemsPaise: z.number().int().nonnegative(),
  deliveryFeePaise: z.number().int().nonnegative(),
  handlingFeePaise: z.number().int().nonnegative(),
  discountPaise: z.number().int().nonnegative(),
  payablePaise: z.number().int().nonnegative(),
});
export type OrderTotalsDto = z.infer<typeof OrderTotalsDtoSchema>;

export const OrderSummaryDtoSchema = z.object({
  id: MongoIdSchema,
  version: z.number().int().positive(),
  state: OrderStateSchema,
  paymentState: PaymentStateSchema,
  deliveryState: DeliveryStateSchema,
  storeId: MongoIdSchema,
  storeName: z.string(),
  itemsCount: z.number().int().nonnegative(),
  totals: OrderTotalsDtoSchema,
  requiresPrescription: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OrderSummaryDto = z.infer<typeof OrderSummaryDtoSchema>;

export const OrderDetailDtoSchema = OrderSummaryDtoSchema.extend({
  items: z.array(OrderItemDtoSchema),
  slot: z
    .object({
      type: z.enum(["scheduled", "express"]),
      windowStart: z.string(),
      windowEnd: z.string(),
    })
    .optional(),
  timeline: z.array(
    z.object({
      state: OrderStateSchema,
      at: z.string(),
    }),
  ),
  /** Server-computed next actions. The client never decides these. */
  allowedActions: z.array(
    z.enum(["cancel", "confirm_reroute", "consent_partial", "pay", "upload_prescription"]),
  ),
});
export type OrderDetailDto = z.infer<typeof OrderDetailDtoSchema>;

/** Fields the rider DTO must never carry, enforced server-side. */
export const RIDER_FORBIDDEN_ORDER_FIELDS = [
  "items[].name",
  "items[].genericName",
  "items[].composition",
  "prescription",
  "ddi",
  "reminders",
] as const;
