import mongoose, { Schema, Document } from "mongoose";

/**
 * V1 order domain (Phase 8).
 *
 * The collection is extended from its 5-state stub to the states the customer and admin
 * surfaces actually render (see `client/src/pages/OrdersPage.tsx`,
 * `client/src/api/admin.ts`). It stays the single V1 `orders` collection: no second ledger,
 * no second inventory store — reservation is delegated to `InventoryService`.
 *
 * Money is stored in rupee floats here, matching the existing V1 medicine/inventory models
 * (`Medicine.sellingPrice`, `Inventory.price`). The V2 surface keeps integer paise.
 */

export const V1_ORDER_STATES = [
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
] as const;
export type V1OrderState = (typeof V1_ORDER_STATES)[number];

export const V1_PAYMENT_STATUSES = [
  "NONE",
  "PENDING",
  "CAPTURED",
  "FAILED",
  "COD_PENDING",
  "COD_COLLECTED",
] as const;
export type V1PaymentStatus = (typeof V1_PAYMENT_STATUSES)[number];

export const V1_EXCEPTION_TYPES = [
  "payment_mismatch",
  "stuck_order",
  "rejected_prescription",
] as const;
export type V1ExceptionType = (typeof V1_EXCEPTION_TYPES)[number];

export interface IOrderItem {
  medicineId: mongoose.Types.ObjectId;
  name: string;
  quantity: number;
  /** Unit price in rupees, resolved server-side from the pharmacy's inventory at creation. */
  pricePerUnit: number;
  rxRequired: boolean;
  ddiCovered: boolean;
}

export interface IOrderStatusEntry {
  status: V1OrderState;
  changedAt: Date;
  changedBy?: string | null;
  reason?: string | null;
}

export interface IOrder extends Document {
  userId: mongoose.Types.ObjectId;
  pharmacyId: mongoose.Types.ObjectId;
  items: IOrderItem[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  status: V1OrderState;
  paymentMethod: "cod" | "razorpay";
  paymentStatus: V1PaymentStatus;
  hasRx: boolean;
  prescriptionId: mongoose.Types.ObjectId | null;
  /** Optimistic lock the re-route flow checks (see API.md §11). */
  version: number;
  statusHistory: IOrderStatusEntry[];
  /** Exactly what was reserved, so an expiry/cancel/re-route can release it. */
  reservation: Array<{ medicineId: mongoose.Types.ObjectId; quantity: number }>;
  exceptions: V1ExceptionType[];
  exceptionDetails?: string | null;
  deliverySlotId?: mongoose.Types.ObjectId | null;
  slot: {
    type: "scheduled" | "2-hour";
    windowStart: string;
    windowEnd: string;
  };
  address: {
    line1: string;
    line2?: string | null;
    city: string;
    state: string;
    pinCode: string;
  };
  /** Set for online orders awaiting capture; cleared once payment settles. */
  holdExpiresAt?: Date | null;
  cancelReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const OrderItemSchema = new Schema<IOrderItem>(
  {
    medicineId: { type: Schema.Types.ObjectId, ref: "Medicine", required: true },
    name: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    pricePerUnit: { type: Number, required: true, min: 0 },
    rxRequired: { type: Boolean, default: false },
    ddiCovered: { type: Boolean, default: false },
  },
  { _id: false },
);

const OrderSchema = new Schema<IOrder>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    pharmacyId: { type: Schema.Types.ObjectId, ref: "Pharmacy", required: true, index: true },
    items: { type: [OrderItemSchema], required: true },
    subtotal: { type: Number, required: true, min: 0 },
    deliveryFee: { type: Number, required: true, min: 0, default: 0 },
    total: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      enum: V1_ORDER_STATES,
      default: "PLACED",
      index: true,
    },
    paymentMethod: { type: String, enum: ["cod", "razorpay"], required: true },
    paymentStatus: {
      type: String,
      enum: V1_PAYMENT_STATUSES,
      default: "NONE",
    },
    hasRx: { type: Boolean, default: false },
    prescriptionId: { type: Schema.Types.ObjectId, ref: "Prescription", default: null },
    version: { type: Number, required: true, default: 1, min: 1 },
    statusHistory: [
      {
        _id: false,
        status: { type: String, required: true, enum: V1_ORDER_STATES },
        changedAt: { type: Date, required: true },
        changedBy: { type: String, default: null },
        reason: { type: String, default: null },
      },
    ],
    reservation: [
      {
        _id: false,
        medicineId: { type: Schema.Types.ObjectId, ref: "Medicine", required: true },
        quantity: { type: Number, required: true, min: 1 },
      },
    ],
    exceptions: {
      type: [{ type: String, enum: V1_EXCEPTION_TYPES }],
      default: [],
    },
    exceptionDetails: { type: String, default: null },
    deliverySlotId: { type: Schema.Types.ObjectId, ref: "DeliverySlot", default: null },
    slot: {
      type: new Schema(
        {
          type: { type: String, enum: ["scheduled", "2-hour"], required: true },
          windowStart: { type: String, required: true },
          windowEnd: { type: String, required: true },
        },
        { _id: false },
      ),
      required: true,
    },
    address: {
      line1: { type: String, required: true },
      line2: { type: String, default: null },
      city: { type: String, required: true },
      state: { type: String, required: true },
      pinCode: { type: String, required: true },
    },
    holdExpiresAt: { type: Date, default: null },
    cancelReason: { type: String, default: null },
  },
  { timestamps: true },
);

OrderSchema.index({ userId: 1, createdAt: -1 });
OrderSchema.index({ pharmacyId: 1, createdAt: -1 });

export const Order = mongoose.model<IOrder>("Order", OrderSchema);
