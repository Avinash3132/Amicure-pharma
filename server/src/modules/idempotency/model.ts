import mongoose, { Schema, type Document } from "mongoose";
import { IDEMPOTENCY_TTL_HOURS } from "@amicure/shared";

/**
 * Idempotency ledger for retried mutations.
 *
 * The stored `key` is already scoped to `resource:actorId:key`, so the same client-generated key
 * used by two different actors, or against two different resources, can never collide. A TTL
 * index reclaims records once the retry window has passed.
 */

export interface IIdempotencyRecord extends Document {
  key: string;
  actorId: string;
  resource: string;
  requestHash: string;
  state: "IN_PROGRESS" | "COMPLETED";
  statusCode: number | null;
  responseBody: unknown;
  expiresAt: Date;
}

const IdempotencyRecordSchema = new Schema<IIdempotencyRecord>(
  {
    key: { type: String, required: true, unique: true },
    actorId: { type: String, required: true },
    resource: { type: String, required: true },
    requestHash: { type: String, required: true },
    state: { type: String, enum: ["IN_PROGRESS", "COMPLETED"], required: true },
    statusCode: { type: Number, default: null },
    responseBody: { type: Schema.Types.Mixed, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: false, strict: true },
);

IdempotencyRecordSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0, name: "idempotency_ttl" },
);

export const IdempotencyRecord = mongoose.model<IIdempotencyRecord>(
  "IdempotencyRecord",
  IdempotencyRecordSchema,
);

export const IDEMPOTENCY_TTL_SECONDS = IDEMPOTENCY_TTL_HOURS * 60 * 60;
