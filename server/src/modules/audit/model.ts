import mongoose, { Schema, type Document } from "mongoose";

/**
 * Append-only audit store.
 *
 * Records are the minimum needed to answer "who did what to what, why, when". They never hold
 * secrets, codes, personal data, prescription content, health templates or location trails —
 * the writer redacts before insert.
 */

export interface IAuditRecord extends Document {
  portal: string;
  actorId: string | null;
  actorRole: string;
  action: string;
  resource: string;
  resourceId: string | null;
  reason: string | null;
  correlationId: string;
  at: Date;
  meta?: Record<string, unknown>;
}

const AuditRecordSchema = new Schema<IAuditRecord>(
  {
    portal: { type: String, required: true, index: true },
    actorId: { type: String, default: null },
    actorRole: { type: String, required: true },
    action: { type: String, required: true, index: true },
    resource: { type: String, required: true },
    resourceId: { type: String, default: null },
    reason: { type: String, default: null },
    correlationId: { type: String, required: true, index: true },
    at: { type: Date, required: true },
    meta: { type: Schema.Types.Mixed },
  },
  { timestamps: false, strict: true },
);

AuditRecordSchema.index({ resource: 1, resourceId: 1, at: -1 });

// Append-only enforcement: the application has no update or delete path, and these guards stop
// one being added by accident.
for (const operation of ["updateOne", "updateMany", "findOneAndUpdate", "deleteOne", "deleteMany", "findOneAndDelete"] as const) {
  AuditRecordSchema.pre(operation, function () {
    throw new Error("Audit records are append-only and cannot be modified or deleted.");
  });
}

export const AuditRecord = mongoose.model<IAuditRecord>("AuditRecord", AuditRecordSchema);
