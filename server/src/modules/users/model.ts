import mongoose, { Schema, Document } from "mongoose";

export interface IUser extends Document {
  phone: string;
  role: "customer" | "pharmacy_staff" | "pharmacist" | "admin";
  name?: string;
  pharmacyId?: mongoose.Types.ObjectId;
  status: "active" | "suspended";
  suspensionReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    phone: { type: String, required: true, unique: true, index: true },
    role: {
      type: String,
      enum: ["customer", "pharmacy_staff", "pharmacist", "admin"],
      required: true,
    },
    name: { type: String },
    pharmacyId: { type: Schema.Types.ObjectId, ref: "Pharmacy", index: true },
    status: { type: String, enum: ["active", "suspended"], default: "active" },
    suspensionReason: { type: String },
  },
  { timestamps: true }
);

export const User = mongoose.model<IUser>("User", UserSchema);
