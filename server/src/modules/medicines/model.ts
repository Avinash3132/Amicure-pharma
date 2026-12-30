import mongoose, { Schema, Document } from "mongoose";

export interface IMedicine extends Document {
  name: string;
  genericName?: string;
  composition: string[];
  manufacturer?: string;
  packSize?: string;
  mrp?: number;
  sellingPrice?: number;
  rxRequired: boolean;
  ddiCovered: boolean;
  status: "active" | "retired";
  isTestData: boolean;
  adminProvenance?: string;
  createdAt: Date;
  updatedAt: Date;
}

const MedicineSchema = new Schema<IMedicine>(
  {
    name: { type: String, required: true, index: true },
    genericName: { type: String, index: true },
    composition: [{ type: String }],
    manufacturer: { type: String },
    packSize: { type: String },
    mrp: { type: Number },
    sellingPrice: { type: Number },
    rxRequired: { type: Boolean, default: false },
    ddiCovered: { type: Boolean, default: false },
    status: { type: String, enum: ["active", "retired"], default: "active" },
    isTestData: { type: Boolean, default: false },
    adminProvenance: { type: String, maxlength: 300 },
  },
  { timestamps: true }
);

// Add text index for search
MedicineSchema.index(
  {
    name: "text",
    genericName: "text",
    composition: "text",
    manufacturer: "text",
  },
  {
    weights: {
      name: 10,
      genericName: 5,
      composition: 2,
      manufacturer: 1,
    },
    name: "MedicineTextIndex",
  }
);

export const Medicine = mongoose.model<IMedicine>("Medicine", MedicineSchema);
