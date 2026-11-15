import mongoose, { Schema, Document } from "mongoose";

export interface IPharmacy extends Document {
  name: string;
  address: {
    street: string;
    city: string;
    state: string;
    zipCode: string;
  };
  location: {
    type: "Point";
    coordinates: [number, number]; // [longitude, latitude]
  };
  contactNumber: string;
  licenseNumber: string;
  status: "pending" | "active" | "suspended";
  onboardingStep: number;
  createdAt: Date;
  updatedAt: Date;
}

const PharmacySchema = new Schema<IPharmacy>(
  {
    name: { type: String, required: true, index: true },
    address: {
      street: { type: String, required: true },
      city: { type: String, required: true },
      state: { type: String, required: true },
      zipCode: { type: String, required: true },
    },
    location: {
      type: {
        type: String,
        enum: ["Point"],
        required: true,
      },
      coordinates: {
        type: [Number],
        required: true,
      },
    },
    contactNumber: { type: String, required: true },
    licenseNumber: { type: String, required: true, unique: true },
    status: {
      type: String,
      enum: ["pending", "active", "suspended"],
      default: "pending",
    },
    onboardingStep: { type: Number, default: 1 },
  },
  { timestamps: true }
);

// Add 2dsphere index for geo-queries
PharmacySchema.index({ location: "2dsphere" });

export const Pharmacy = mongoose.model<IPharmacy>("Pharmacy", PharmacySchema);
