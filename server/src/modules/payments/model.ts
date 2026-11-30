import mongoose, { Schema, type Document } from "mongoose";

/**
 * V1 payment ledger (Phase 8).
 *
 * One payment row per order. It stores only what the V1 order surface needs: the provider
 * identifiers, the rupee amount the order was charged, and the refund trail. The authoritative
 * *payment state* still lives on the order (`Order.paymentStatus`) so the order document remains
 * the single source the customer and pharmacy consoles read; this collection carries the
 * provider-side reconciliation detail the order does not.
 *
 * Money is stored in rupee floats here, matching the V1 order / medicine / inventory models.
 * Razorpay is billed in paise; the boundary conversion happens in the payments service.
 *
 * No second Razorpay integration exists: every provider call goes through the shared
 * `PaymentProvider` registry (`server/src/providers`).
 */

export const PAYMENT_METHODS = ["razorpay", "cod"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = [
  "PENDING",
  "CAPTURED",
  "FAILED",
  "COD_PENDING",
  "COD_COLLECTED",
  "REFUNDED",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export interface IPaymentRefund {
  refundId: string;
  amount: number;
  status: "pending" | "processed" | "failed";
  reason: string | null;
  at: Date;
}

export interface IPayment extends Document {
  orderId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  pharmacyId: mongoose.Types.ObjectId;
  method: PaymentMethod;
  status: PaymentStatus;
  /** Amount in rupees, mirroring `Order.total`. */
  amount: number;
  refundedAmount: number;
  razorpayOrderId: string | null;
  razorpayPaymentId: string | null;
  refunds: IPaymentRefund[];
  capturedAt: Date | null;
  failedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const PaymentRefundSchema = new Schema<IPaymentRefund>(
  {
    refundId: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    status: { type: String, required: true, enum: ["pending", "processed", "failed"] },
    reason: { type: String, default: null },
    at: { type: Date, required: true },
  },
  { _id: false },
);

const PaymentSchema = new Schema<IPayment>(
  {
    orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    pharmacyId: { type: Schema.Types.ObjectId, ref: "Pharmacy", required: true },
    method: { type: String, required: true, enum: PAYMENT_METHODS },
    status: { type: String, required: true, enum: PAYMENT_STATUSES, default: "PENDING" },
    amount: { type: Number, required: true, min: 0 },
    refundedAmount: { type: Number, required: true, default: 0, min: 0 },
    razorpayOrderId: { type: String, default: null },
    razorpayPaymentId: { type: String, default: null },
    refunds: { type: [PaymentRefundSchema], default: [] },
    capturedAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// Exactly one payment row per order: this is what makes a repeated verify/webhook idempotent.
PaymentSchema.index({ orderId: 1 }, { unique: true });
PaymentSchema.index({ razorpayPaymentId: 1 });
PaymentSchema.index({ razorpayOrderId: 1 });
PaymentSchema.index({ status: 1, updatedAt: -1 });

export const Payment = mongoose.model<IPayment>("Payment", PaymentSchema);

// ─── Provider webhook ledger ─────────────────────────────────────────────────

export const WEBHOOK_OUTCOMES = ["APPLIED", "IGNORED", "UNMATCHED", "DUPLICATE"] as const;
export type WebhookOutcome = (typeof WEBHOOK_OUTCOMES)[number];

export interface IV1WebhookEvent extends Document {
  /** Deduplication identity (`webhookDedupeKey()` from the shared payment contract). */
  key: string;
  event: string;
  provider: "razorpay";
  orderId: mongoose.Types.ObjectId | null;
  outcome: WebhookOutcome;
  processedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const V1WebhookEventSchema = new Schema<IV1WebhookEvent>(
  {
    key: { type: String, required: true, unique: true },
    event: { type: String, required: true },
    provider: { type: String, required: true, enum: ["razorpay"], default: "razorpay" },
    orderId: { type: Schema.Types.ObjectId, ref: "Order", default: null },
    outcome: { type: String, required: true, enum: WEBHOOK_OUTCOMES },
    processedAt: { type: Date, required: true },
  },
  { timestamps: true },
);

export const V1WebhookEvent = mongoose.model<IV1WebhookEvent>(
  "V1WebhookEvent",
  V1WebhookEventSchema,
);
