import mongoose, { Schema, type Document } from "mongoose";

/**
 * Notification delivery ledger (Phase 9 / V1-804).
 *
 * One row per attempted delivery, so the admin console can answer "was this message sent, on
 * which channel, under which DLT template, and did it need retries".
 *
 * The recipient is stored *masked*. The console needs to distinguish recipients, not to read
 * phone numbers, and an operational log is not a place to accumulate contactable PII.
 */

export const NOTIFICATION_CHANNELS = ["sms", "whatsapp", "push"] as const;
export type NotificationChannelName = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_STATUSES = ["queued", "sent", "delivered", "failed"] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export interface INotificationLog extends Document {
  channel: NotificationChannelName;
  templateId: string;
  /** Masked recipient, e.g. `+91******1234`. Never the full number. */
  recipientMasked: string;
  status: NotificationStatus;
  attempts: number;
  provider: string | null;
  providerMessageId: string | null;
  dlt: {
    entityId: string;
    senderId: string;
    dltTemplateId: string;
  };
  orderId: mongoose.Types.ObjectId | null;
  error: string | null;
  queuedAt: Date;
  sentAt: Date | null;
  deliveredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const NotificationLogSchema = new Schema<INotificationLog>(
  {
    channel: { type: String, required: true, enum: NOTIFICATION_CHANNELS, index: true },
    templateId: { type: String, required: true, index: true },
    recipientMasked: { type: String, required: true },
    status: {
      type: String,
      required: true,
      enum: NOTIFICATION_STATUSES,
      default: "queued",
      index: true,
    },
    attempts: { type: Number, required: true, default: 0, min: 0 },
    provider: { type: String, default: null },
    providerMessageId: { type: String, default: null },
    dlt: {
      entityId: { type: String, default: "" },
      senderId: { type: String, default: "" },
      dltTemplateId: { type: String, default: "" },
    },
    orderId: { type: Schema.Types.ObjectId, ref: "Order", default: null },
    error: { type: String, default: null },
    queuedAt: { type: Date, required: true },
    sentAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
  },
  { timestamps: true },
);

NotificationLogSchema.index({ status: 1, queuedAt: -1 });

export const NotificationLog = mongoose.model<INotificationLog>(
  "NotificationLog",
  NotificationLogSchema,
);
