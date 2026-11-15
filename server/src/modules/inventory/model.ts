import mongoose, { Schema, Document } from "mongoose";

export interface IInventory extends Document {
  pharmacyId: mongoose.Types.ObjectId;
  medicineId: mongoose.Types.ObjectId;
  stockQuantity: number;
  reservedQuantity: number;
  price: number;
  status: "in_stock" | "out_of_stock" | "discontinued";
  lastVerifiedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const InventorySchema = new Schema<IInventory>(
  {
    pharmacyId: {
      type: Schema.Types.ObjectId,
      ref: "Pharmacy",
      required: true,
      index: true,
    },
    medicineId: {
      type: Schema.Types.ObjectId,
      ref: "Medicine",
      required: true,
      index: true,
    },
    stockQuantity: { type: Number, required: true, min: 0, default: 0 },
    reservedQuantity: { type: Number, default: 0, min: 0 },
    price: { type: Number, required: true, min: 0.01 },
    lastVerifiedAt: { type: Date },
    status: {
      type: String,
      enum: ["in_stock", "out_of_stock", "discontinued"],
      default: "in_stock",
    },
  },
  { timestamps: true },
);

// Compound index for unique medicine per pharmacy
InventorySchema.index({ pharmacyId: 1, medicineId: 1 }, { unique: true });

export const Inventory = mongoose.model<IInventory>(
  "Inventory",
  InventorySchema,
);
