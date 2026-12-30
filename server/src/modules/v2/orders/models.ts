import mongoose, { Schema, type Document } from "mongoose";
import {
  DeliveryStateSchema,
  OrderStateSchema,
  PaymentStateSchema,
  type DeliveryState,
  type OrderState,
  type PaymentMethod,
  type PaymentState,
} from "@amicure/shared";

/**
 * V2 commerce collections: orders, prescriptions, payments and the webhook ledger.
 *
 * Like the Phase 3 identity collections, these are V2-owned and carry `schemaVersion: 2` on
 * every row. The frozen order contract states the rule — "V1 rows carry schemaVersion 1; every
 * V2 row carries 2" (`shared/src/v2/order.ts`) — and the V1 `orders` collection is left
 * untouched, because its single `status` column cannot express the four state machines
 * (`order`, `payment`, `leg`, `delivery`) the contract requires.
 *
 * Money is stored in integer paise. No document here is ever returned to a portal directly;
 * every response is built by an explicit DTO in the service layer.
 *
 * Contract: docs/v2/SHARED-BACKEND-CONTRACT.md §5, shared/src/v2/order.ts
 */

export const ORDER_SCHEMA_VERSION_V2 = 2 as const;

// ─── Order ───────────────────────────────────────────────────────────────────

export interface IV2OrderItem {
  medicineId: mongoose.Types.ObjectId;
  name: string;
  packSize?: string | null;
  unitPaise: number;
  quantity: number;
  linePaise: number;
  rxRequired: boolean;
}

export interface IV2OrderTotals {
  itemsPaise: number;
  deliveryFeePaise: number;
  handlingFeePaise: number;
  discountPaise: number;
  payablePaise: number;
}

export interface IV2OrderOffer {
  offeredAt: Date;
  /**
   * Lines the current store can no longer serve. No alternative store is attached: choosing one
   * needs the customer's location, and the geo provider is unbound (blocker B3), so the customer
   * picks a store from the ranked list instead of being offered a fabricated distance.
   */
  unavailableMedicineIds: mongoose.Types.ObjectId[];
}

/**
 * Delivery-partner facts about a started delivery.
 *
 * Written by the delivery partner once a rider is assigned; read by the owner-scoped tracking
 * endpoints. `handoverOtp` is the code the customer reads to the rider — the pharmacy pickup code
 * is a different secret and is deliberately not modelled on the customer order at all, so no
 * consumer projection can leak it. `lastLocation` is the REST-authoritative last known fix, which
 * is what makes polling recovery work after a realtime gap (`REALTIME_GAP_POLICY`).
 */
export interface IV2OrderDelivery {
  assignmentId: mongoose.Types.ObjectId | null;
  riderId: mongoose.Types.ObjectId | null;
  handoverOtp: string | null;
  otpExpiresAt: Date | null;
  lastLocation: {
    lat: number;
    lng: number;
    accuracyMeters?: number | null;
    recordedAt: Date;
  } | null;
}

export interface IV2Order extends Document {
  schemaVersion: typeof ORDER_SCHEMA_VERSION_V2;
  portal: "customer";
  customerId: mongoose.Types.ObjectId;
  storeId: mongoose.Types.ObjectId;
  storeName: string;
  items: IV2OrderItem[];
  totals: IV2OrderTotals;
  state: OrderState;
  paymentState: PaymentState;
  deliveryState: DeliveryState;
  paymentMethod: PaymentMethod;
  requiresPrescription: boolean;
  prescriptionId: mongoose.Types.ObjectId | null;
  /** Version of the size of the order the customer is allowed to act on. */
  version: number;
  /** The validated cart version this order was created from. */
  cartVersion: number;
  slotId: mongoose.Types.ObjectId | null;
  slot: { type: "scheduled" | "express"; windowStart: string; windowEnd: string } | null;
  address: {
    label: string;
    line1: string;
    line2?: string | null;
    city: string;
    state: string;
    zipCode: string;
  };
  /** Reserved quantities, kept so an expiry or cancellation can release exactly what it took. */
  reservation: Array<{ medicineId: mongoose.Types.ObjectId; quantity: number }>;
  timeline: Array<{ state: OrderState; at: Date }>;
  offer: IV2OrderOffer | null;
  delivery: IV2OrderDelivery | null;
  holdExpiresAt: Date | null;
  /** Set when funds were captured for an order that had already expired — money must be visible. */
  refundDuePaise: number;
  cancelReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const V2OrderItemSchema = new Schema<IV2OrderItem>(
  {
    medicineId: { type: Schema.Types.ObjectId, ref: "Medicine", required: true },
    name: { type: String, required: true },
    packSize: { type: String, default: null },
    unitPaise: { type: Number, required: true, min: 0 },
    quantity: { type: Number, required: true, min: 1 },
    linePaise: { type: Number, required: true, min: 0 },
    rxRequired: { type: Boolean, default: false },
  },
  { _id: false },
);

const V2OrderTotalsSchema = new Schema<IV2OrderTotals>(
  {
    itemsPaise: { type: Number, required: true, min: 0 },
    deliveryFeePaise: { type: Number, required: true, min: 0, default: 0 },
    handlingFeePaise: { type: Number, required: true, min: 0, default: 0 },
    discountPaise: { type: Number, required: true, min: 0, default: 0 },
    payablePaise: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const V2OrderOfferSchema = new Schema<IV2OrderOffer>(
  {
    offeredAt: { type: Date, required: true },
    unavailableMedicineIds: [{ type: Schema.Types.ObjectId, ref: "Medicine" }],
  },
  { _id: false },
);

const V2OrderDeliverySchema = new Schema<IV2OrderDelivery>(
  {
    assignmentId: { type: Schema.Types.ObjectId, default: null },
    riderId: { type: Schema.Types.ObjectId, default: null },
    handoverOtp: { type: String, default: null },
    otpExpiresAt: { type: Date, default: null },
    lastLocation: {
      type: new Schema(
        {
          lat: { type: Number, required: true, min: -90, max: 90 },
          lng: { type: Number, required: true, min: -180, max: 180 },
          accuracyMeters: { type: Number, default: null, min: 0 },
          recordedAt: { type: Date, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
  },
  { _id: false },
);

const V2OrderSchema = new Schema<IV2Order>(
  {
    schemaVersion: { type: Number, required: true, enum: [ORDER_SCHEMA_VERSION_V2], default: 2 },
    portal: { type: String, required: true, enum: ["customer"], default: "customer" },
    customerId: { type: Schema.Types.ObjectId, ref: "V2Customer", required: true, index: true },
    storeId: { type: Schema.Types.ObjectId, ref: "Pharmacy", required: true, index: true },
    storeName: { type: String, required: true },
    items: { type: [V2OrderItemSchema], required: true },
    totals: { type: V2OrderTotalsSchema, required: true },
    state: { type: String, required: true, enum: OrderStateSchema.options },
    paymentState: { type: String, required: true, enum: PaymentStateSchema.options },
    deliveryState: { type: String, required: true, enum: DeliveryStateSchema.options },
    paymentMethod: { type: String, required: true, enum: ["cod", "razorpay"] },
    requiresPrescription: { type: Boolean, default: false },
    prescriptionId: { type: Schema.Types.ObjectId, ref: "V2Prescription", default: null },
    version: { type: Number, required: true, default: 1, min: 1 },
    cartVersion: { type: Number, required: true, min: 0 },
    slotId: { type: Schema.Types.ObjectId, ref: "DeliverySlot", default: null },
    slot: {
      type: new Schema(
        {
          type: { type: String, enum: ["scheduled", "express"], required: true },
          windowStart: { type: String, required: true },
          windowEnd: { type: String, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
    address: {
      label: { type: String, required: true },
      line1: { type: String, required: true },
      line2: { type: String, default: null },
      city: { type: String, required: true },
      state: { type: String, required: true },
      zipCode: { type: String, required: true },
    },
    reservation: [
      {
        _id: false,
        medicineId: { type: Schema.Types.ObjectId, ref: "Medicine", required: true },
        quantity: { type: Number, required: true, min: 1 },
      },
    ],
    timeline: [
      {
        _id: false,
        state: { type: String, required: true, enum: OrderStateSchema.options },
        at: { type: Date, required: true },
      },
    ],
    offer: { type: V2OrderOfferSchema, default: null },
    delivery: { type: V2OrderDeliverySchema, default: null },
    holdExpiresAt: { type: Date, default: null },
    refundDuePaise: { type: Number, required: true, default: 0, min: 0 },
    cancelReason: { type: String, default: null },
  },
  { timestamps: true },
);

// The customer order list is always "my orders, newest first"; the expiry sweep looks for
// live holds, so both access paths are indexed.
V2OrderSchema.index({ customerId: 1, portal: 1, createdAt: -1 });
V2OrderSchema.index({ state: 1, holdExpiresAt: 1 });
V2OrderSchema.index({ customerId: 1, cartVersion: 1 });

export const V2Order = mongoose.model<IV2Order>("V2Order", V2OrderSchema);

// ─── Prescription ────────────────────────────────────────────────────────────

export interface IV2Prescription extends Document {
  schemaVersion: typeof ORDER_SCHEMA_VERSION_V2;
  portal: "customer";
  customerId: mongoose.Types.ObjectId;
  orderId: mongoose.Types.ObjectId | null;
  /** Private object-storage key. Never a public URL. */
  storageKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  status: "UPLOADED" | "PENDING_REVIEW" | "APPROVED" | "REJECTED" | "EXPIRED";
  rejectionReason: string | null;
  rejectionNote: string | null;
  reviewedAt: Date | null;
  reviewedBy: mongoose.Types.ObjectId | null;
  /** Order version the pharmacist reviewed, so a changed order invalidates the approval. */
  reviewedOrderVersion: number | null;
  originalStorageKey?:string;
  clinicalRevisionId?:mongoose.Types.ObjectId;
  reviewedRevisionId?:mongoose.Types.ObjectId;
  reviewedBasketHash?: string;
  reviewedDatasetVersion?: string;
  clinicalVerified?: boolean;
  severeAcknowledged?: boolean;
  expiresAt: Date | null;
  uploadedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const V2PrescriptionSchema = new Schema<IV2Prescription>(
  {
    schemaVersion: { type: Number, required: true, enum: [ORDER_SCHEMA_VERSION_V2], default: 2 },
    portal: { type: String, required: true, enum: ["customer"], default: "customer" },
    customerId: { type: Schema.Types.ObjectId, ref: "V2Customer", required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: "V2Order", default: null, index: true },
    storageKey: { type: String, required: true },
    fileName: { type: String, required: true },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true, min: 1 },
    status: {
      type: String,
      required: true,
      enum: ["UPLOADED", "PENDING_REVIEW", "APPROVED", "REJECTED", "EXPIRED"],
      default: "PENDING_REVIEW",
    },
    rejectionReason: { type: String, default: null },
    rejectionNote: { type: String, default: null, maxlength: 500 },
    reviewedAt: { type: Date, default: null },
    reviewedBy: { type: Schema.Types.ObjectId, default: null },
    reviewedOrderVersion: { type: Number, default: null },
    originalStorageKey:{type:String,select:false,immutable:true},
    clinicalRevisionId:Schema.Types.ObjectId,reviewedRevisionId:Schema.Types.ObjectId,
    reviewedBasketHash: String, reviewedDatasetVersion: String, clinicalVerified: Boolean, severeAcknowledged: Boolean,
    expiresAt: { type: Date, default: null },
    uploadedAt: { type: Date, required: true },
  },
  { timestamps: true },
);

V2PrescriptionSchema.index({ customerId: 1, portal: 1, uploadedAt: -1 });

export const V2Prescription = mongoose.model<IV2Prescription>(
  "V2Prescription",
  V2PrescriptionSchema,
);

// ─── Payment ─────────────────────────────────────────────────────────────────

export interface IV2PaymentRefund {
  refundId: string;
  amountPaise: number;
  status: "pending" | "processed" | "failed";
  at: Date;
}

export interface IV2Payment extends Document {
  schemaVersion: typeof ORDER_SCHEMA_VERSION_V2;
  portal: "customer";
  customerId: mongoose.Types.ObjectId;
  orderId: mongoose.Types.ObjectId;
  method: PaymentMethod;
  state: PaymentState;
  amountPaise: number;
  capturedPaise: number;
  refundedPaise: number;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  refunds: IV2PaymentRefund[];
  authorizedAt: Date | null;
  capturedAt: Date | null;
  failedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const V2PaymentSchema = new Schema<IV2Payment>(
  {
    schemaVersion: { type: Number, required: true, enum: [ORDER_SCHEMA_VERSION_V2], default: 2 },
    portal: { type: String, required: true, enum: ["customer"], default: "customer" },
    customerId: { type: Schema.Types.ObjectId, ref: "V2Customer", required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: "V2Order", required: true },
    method: { type: String, required: true, enum: ["cod", "razorpay"] },
    state: { type: String, required: true, enum: PaymentStateSchema.options },
    amountPaise: { type: Number, required: true, min: 0 },
    capturedPaise: { type: Number, required: true, default: 0, min: 0 },
    refundedPaise: { type: Number, required: true, default: 0, min: 0 },
    providerOrderId: { type: String, default: null },
    providerPaymentId: { type: String, default: null },
    refunds: [
      {
        _id: false,
        refundId: { type: String, required: true },
        amountPaise: { type: Number, required: true, min: 1 },
        status: { type: String, required: true, enum: ["pending", "processed", "failed"] },
        at: { type: Date, required: true },
      },
    ],
    authorizedAt: { type: Date, default: null },
    capturedAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// One payment record per order: the unique index is what makes a repeated webhook safe.
V2PaymentSchema.index({ orderId: 1 }, { unique: true });
V2PaymentSchema.index({ providerPaymentId: 1 });

export const V2Payment = mongoose.model<IV2Payment>("V2Payment", V2PaymentSchema);

// ─── Provider webhook ledger ─────────────────────────────────────────────────

export interface IV2WebhookEvent extends Document {
  /** Deduplication key from `webhookDedupeKey()`. */
  key: string;
  event: string;
  provider: "razorpay";
  orderId: mongoose.Types.ObjectId | null;
  outcome: "APPLIED" | "IGNORED" | "UNMATCHED";
  processedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const V2WebhookEventSchema = new Schema<IV2WebhookEvent>(
  {
    key: { type: String, required: true, unique: true },
    event: { type: String, required: true },
    provider: { type: String, required: true, enum: ["razorpay"], default: "razorpay" },
    orderId: { type: Schema.Types.ObjectId, ref: "V2Order", default: null },
    outcome: { type: String, required: true, enum: ["APPLIED", "IGNORED", "UNMATCHED"] },
    processedAt: { type: Date, required: true },
  },
  { timestamps: true },
);

export const V2WebhookEvent = mongoose.model<IV2WebhookEvent>(
  "V2WebhookEvent",
  V2WebhookEventSchema,
);
