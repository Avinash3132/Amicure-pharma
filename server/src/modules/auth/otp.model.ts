import mongoose, { Schema, Document } from "mongoose";

export interface IOtpChallenge extends Document {
  phone: string;
  otpHash: string;
  expiresAt: Date;
  attempts: number;
  lastAttemptAt?: Date;
  lockedUntil?: Date;
}

const OtpChallengeSchema = new Schema<IOtpChallenge>(
  {
    phone: { type: String, required: true, unique: true, index: true },
    otpHash: { type: String, required: true },
    expiresAt: { type: Date, required: true, index: { expires: 0 } }, // TTL index
    attempts: { type: Number, default: 0 },
    lastAttemptAt: { type: Date },
    lockedUntil: { type: Date },
  },
  { timestamps: true },
);

export const OtpChallenge = mongoose.model<IOtpChallenge>(
  "OtpChallenge",
  OtpChallengeSchema,
);
