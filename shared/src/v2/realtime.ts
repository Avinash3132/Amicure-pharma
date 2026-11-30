import { z } from "zod";
import { MongoIdSchema } from "./base";
import { OrderStateSchema } from "./order";

/**
 * Realtime transport contract (Socket.IO v4 + Redis adapter).
 *
 * Rules encoded here: versioned event names, monotonically increasing `seq` per order,
 * events emitted only after commit, minimized payloads, and a hard cap on stock
 * subscriptions. Sockets never perform business mutations.
 *
 * Contract owner: Consumer (V2-C-02). Frozen after Phase 2.
 */

export const MAX_STOCK_SUBSCRIPTIONS = 50;

export const RealtimeEventNameSchema = z.enum([
  "v2:order.updated",
  "v2:order.state_changed",
  "v2:payment.updated",
  "v2:delivery.location",
  "v2:stock.updated",
  "v2:prescription.updated",
]);
export type RealtimeEventName = z.infer<typeof RealtimeEventNameSchema>;

/** Every emitted envelope carries ordering and freshness metadata. */
export const RealtimeEnvelopeSchema = z.object({
  event: RealtimeEventNameSchema,
  seq: z.number().int().nonnegative(),
  ts: z.string(),
  orderId: MongoIdSchema.optional(),
  data: z.unknown(),
});
export type RealtimeEnvelope = z.infer<typeof RealtimeEnvelopeSchema>;

export const OrderStateChangedPayloadSchema = z.object({
  orderId: MongoIdSchema,
  state: OrderStateSchema,
  version: z.number().int().positive(),
});
export type OrderStateChangedPayload = z.infer<typeof OrderStateChangedPayloadSchema>;

export const StockUpdatedPayloadSchema = z.object({
  medicineId: MongoIdSchema,
  storeId: MongoIdSchema,
  bucket: z.enum(["IN_STOCK", "LOW_STOCK", "OUT_OF_STOCK"]),
});
export type StockUpdatedPayload = z.infer<typeof StockUpdatedPayloadSchema>;

/** Rider location is only ever broadcast while an order is OUT_FOR_DELIVERY. */
export const DeliveryLocationPayloadSchema = z.object({
  orderId: MongoIdSchema,
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyMeters: z.number().nonnegative().optional(),
  recordedAt: z.string(),
});
export type DeliveryLocationPayload = z.infer<typeof DeliveryLocationPayloadSchema>;

/** Client → server control messages. These are not business mutations. */
export const SubscribeStockSchema = z.object({
  medicineIds: z.array(MongoIdSchema).max(MAX_STOCK_SUBSCRIPTIONS),
});
export const SubscribeOrderSchema = z.object({
  orderId: MongoIdSchema,
});

/**
 * Client-side gap policy: on a sequence gap, disconnect or outage, the client refetches
 * over REST and resumes polling. Socket messages are never the source of truth.
 */
export const REALTIME_GAP_POLICY = {
  onSequenceGap: "refetch_and_poll",
  onDisconnect: "refetch_and_poll",
  restIsAuthoritative: true,
  pollIntervalMs: 10_000,
} as const;
