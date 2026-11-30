import { z } from "zod";
import { MongoIdSchema, PaginatedSchema } from "./base";
import {
  MAX_ITEMS_PER_ORDER,
  OrderStateSchema,
  OrderSummaryDtoSchema,
  type OrderState,
  type PaymentState,
} from "./order";
import { PaymentMethodSchema } from "./payment";

/**
 * Checkout, cancellation and prescription-upload request contracts.
 *
 * The response shapes already exist in `order.ts`, `payment.ts` and `prescription.ts`; this
 * module adds the **requests** the consumer facade accepts, plus the rule tables that make the
 * server-computed `allowedActions` auditable rather than implicit.
 *
 * Contract owner: Consumer (V2-C-04). Additive to the Phase 2 freeze: no Phase 2 schema is
 * redefined here.
 */

export const ORDER_REASON_MAX_LENGTH = 300;

/** Address is snapshotted onto the order, so a later address edit cannot rewrite history. */
export const OrderAddressSnapshotSchema = z.object({
  label: z.string().min(1).max(60),
  line1: z.string().min(1).max(200),
  line2: z.string().max(200).nullable().optional(),
  city: z.string().min(1).max(80),
  state: z.string().min(1).max(80),
  zipCode: z.string().min(4).max(10),
});
export type OrderAddressSnapshot = z.infer<typeof OrderAddressSnapshotSchema>;

export const CreateOrderRequestSchema = z.object({
  storeId: MongoIdSchema,
  /** Delivery address, owned by the customer making the request. */
  addressId: MongoIdSchema,
  paymentMethod: PaymentMethodSchema,
  items: z
    .array(
      z.object({
        medicineId: MongoIdSchema,
        quantity: z.number().int().min(1),
      }),
    )
    .min(1)
    .max(MAX_ITEMS_PER_ORDER),
  /**
   * The cart version the customer is ordering from (`CartValidateResponseDto.cartVersion`).
   * A creation whose version no longer matches the live store stock is rejected rather than
   * silently ordering a different basket.
   */
  cartVersion: z.number().int().nonnegative(),
  slotId: MongoIdSchema.nullable().optional(),
});
export type CreateOrderRequest = z.infer<typeof CreateOrderRequestSchema>;

export const OrderListQuerySchema = z.object({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  state: OrderStateSchema.optional(),
});
export type OrderListQuery = z.infer<typeof OrderListQuerySchema>;

/** The customer order list uses the frozen pagination envelope. */
export const OrderListResponseDtoSchema = PaginatedSchema(OrderSummaryDtoSchema);
export type OrderListResponseDto = z.infer<typeof OrderListResponseDtoSchema>;

export const CancelOrderRequestSchema = z.object({
  reason: z.string().max(ORDER_REASON_MAX_LENGTH).optional(),
});
export type CancelOrderRequest = z.infer<typeof CancelOrderRequestSchema>;

/** An explicit re-route offer acceptance or refusal — never a silent store switch. */
export const ConfirmRerouteRequestSchema = z.object({
  storeId: MongoIdSchema,
  orderVersion: z.number().int().positive(),
  accept: z.boolean(),
});
export type ConfirmRerouteRequest = z.infer<typeof ConfirmRerouteRequestSchema>;

/**
 * Partial-item consent: the customer states which lines they agree to keep. The remaining lines
 * are removed and the order is re-priced by the server; the client never sends a total.
 */
export const PartialConsentRequestSchema = z.object({
  orderVersion: z.number().int().positive(),
  acceptedMedicineIds: z.array(MongoIdSchema).max(MAX_ITEMS_PER_ORDER),
});
export type PartialConsentRequest = z.infer<typeof PartialConsentRequestSchema>;

export const PrescriptionUploadRequestSchema = z.object({
  orderId: MongoIdSchema.nullable().optional(),
  fileName: z.string().min(1).max(255),
  /** Declared by the client; the server re-derives the real type from the magic bytes. */
  declaredMimeType: z.string().min(3).max(100),
  contentBase64: z.string().min(1),
});
export type PrescriptionUploadRequest = z.infer<typeof PrescriptionUploadRequestSchema>;

export const WEBHOOK_SIGNATURE_HEADER = "x-razorpay-signature";

/**
 * States from which a customer may still cancel. Cancellation is deliberately impossible from
 * PACKED onwards, because the parcel has left the shelf (PLAN-CONSUMER.md §3 Phase 4).
 */
export const ORDER_CANCELABLE_STATES: readonly OrderState[] = [
  "PENDING_PRESCRIPTION",
  "PENDING_PAYMENT",
  "PLACED",
  "ACCEPTED",
];

export function canCustomerCancel(state: OrderState): boolean {
  return ORDER_CANCELABLE_STATES.includes(state);
}

/** An online order is payable only while it is awaiting payment. */
export const ORDER_PAYABLE_STATES: readonly OrderState[] = ["PENDING_PAYMENT"];

export function canCustomerPay(input: {
  state: OrderState;
  paymentState: PaymentState;
  paymentMethod: z.infer<typeof PaymentMethodSchema>;
}): boolean {
  if (input.paymentMethod !== "razorpay") return false;
  if (!ORDER_PAYABLE_STATES.includes(input.state)) return false;
  return input.paymentState === "PENDING" || input.paymentState === "FAILED";
}

/** The customer action set published by `OrderDetailDto.allowedActions`. */
export const ORDER_CUSTOMER_ACTIONS = [
  "cancel",
  "confirm_reroute",
  "consent_partial",
  "pay",
  "upload_prescription",
] as const;
export type OrderCustomerAction = (typeof ORDER_CUSTOMER_ACTIONS)[number];
