import mongoose, { Schema, Document } from "mongoose";

export interface IDeliverySlot extends Document {
  date: Date;
  startTime: string; // e.g., "09:00"
  endTime: string;   // e.g., "11:00"
  capacity: number;
  currentLoad: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const DeliverySlotSchema = new Schema<IDeliverySlot>(
  {
    date: { type: Date, required: true, index: true },
    startTime: { type: String, required: true },
    endTime: { type: String, required: true },
    capacity: { type: Number, required: true, default: 10 },
    currentLoad: { type: Number, required: true, default: 0 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

// Compound index to ensure slots are unique for a given time on a date
DeliverySlotSchema.index({ date: 1, startTime: 1, endTime: 1 }, { unique: true });

export const DeliverySlot = mongoose.model<IDeliverySlot>("DeliverySlot", DeliverySlotSchema);
