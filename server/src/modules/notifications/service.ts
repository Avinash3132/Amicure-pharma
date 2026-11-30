import mongoose from "mongoose";
import { logger } from "../../utils/logger";
import { optionalEnv } from "../../config/env";
import { getNotificationProvider } from "../../providers";
import {
  NotificationLog,
  type NotificationChannelName,
  type NotificationStatus,
} from "./model";
import { notificationTemplateIds } from "./templates";

/**
 * Notification delivery service (Phase 9 / V1-804).
 *
 * Delivery goes through the shared `NotificationProvider` registry, so there is one SMS/WhatsApp
 * integration rather than a per-module one. Until a vendor is bound, `getNotificationProvider()`
 * throws PROVIDER_NOT_CONFIGURED — which is recorded in the log as a failed attempt with the
 * real reason, never swallowed.
 */

export interface NotificationLogDto {
  _id: string;
  channel: string;
  templateId: string;
  recipient: string;
  status: string;
  attempts: number;
  provider: string | null;
  providerMessageId: string | null;
  dlt: { entityId: string; senderId: string; dltTemplateId: string };
  orderId: string | null;
  error: string | null;
  queuedAt: string;
  sentAt: string | null;
  deliveredAt: string | null;
}

export interface NotificationLogPage {
  data: NotificationLogDto[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

/** Keeps only the last four digits, so the log is not a phone-number store. */
export function maskRecipient(to: string): string {
  const digits = to.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `+${digits.slice(0, 2)}******${digits.slice(-4)}`;
}

export interface SendNotificationInput {
  channel: NotificationChannelName;
  templateId: string;
  to: string;
  body: string;
  title?: string;
  orderId?: string | null;
  data?: Record<string, string>;
}

export interface SendNotificationResult {
  status: NotificationStatus;
  providerMessageId: string | null;
  error: string | null;
}

/**
 * Send one notification and record the attempt.
 *
 * A failed send is logged and returned, not thrown: a delivery failure must not roll back the
 * order transition that caused it.
 */
export async function sendNotification(
  input: SendNotificationInput,
): Promise<SendNotificationResult> {
  if (!notificationTemplateIds().includes(input.templateId)) {
    throw Object.assign(new Error(`Unknown notification template: ${input.templateId}`), {
      status: 400,
      code: "VALIDATION_ERROR",
    });
  }

  const dlt = {
    entityId: optionalEnv("DLT_ENTITY_ID") ?? "",
    senderId: optionalEnv("DLT_SENDER_ID") ?? optionalEnv("SMS_SENDER") ?? "",
    dltTemplateId: "",
  };

  let status: NotificationStatus = "queued";
  let providerMessageId: string | null = null;
  let error: string | null = null;
  let provider: string | null = null;

  try {
    const result = await getNotificationProvider().send({
      channel: input.channel,
      to: input.to,
      body: input.body,
      ...(input.title ? { title: input.title } : {}),
      ...(input.data ? { data: input.data } : {}),
    });
    providerMessageId = result.providerMessageId;
    provider = "notification-provider";
    status = "sent";
  } catch (sendError) {
    error = sendError instanceof Error ? sendError.message : String(sendError);
    status = "failed";
  }

  try {
    await NotificationLog.create({
      channel: input.channel,
      templateId: input.templateId,
      recipientMasked: maskRecipient(input.to),
      status,
      attempts: 1,
      provider,
      providerMessageId,
      dlt,
      orderId: input.orderId && mongoose.isValidObjectId(input.orderId) ? input.orderId : null,
      error,
      queuedAt: new Date(),
      sentAt: status === "sent" ? new Date() : null,
    });
  } catch (logError) {
    logger.error({ err: logError, templateId: input.templateId }, "Notification log write failed");
  }

  return { status, providerMessageId, error };
}

/** Read-only query for the admin console. */
export async function queryNotificationLogs(params: {
  channel?: string;
  status?: string;
  page?: number;
  limit?: number;
}): Promise<NotificationLogPage> {
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const limit = Math.min(200, Math.max(1, Math.floor(params.limit ?? 50)));

  const filter: Record<string, unknown> = {};
  if (params.channel) filter.channel = params.channel;
  if (params.status) filter.status = params.status;

  const [total, rows] = await Promise.all([
    NotificationLog.countDocuments(filter),
    NotificationLog.find(filter)
      .sort({ queuedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
  ]);

  return {
    data: rows.map((row) => ({
      _id: row._id.toString(),
      channel: row.channel,
      templateId: row.templateId,
      recipient: row.recipientMasked,
      status: row.status,
      attempts: row.attempts,
      provider: row.provider,
      providerMessageId: row.providerMessageId,
      dlt: row.dlt,
      orderId: row.orderId ? row.orderId.toString() : null,
      error: row.error,
      queuedAt: row.queuedAt.toISOString(),
      sentAt: row.sentAt ? row.sentAt.toISOString() : null,
      deliveredAt: row.deliveredAt ? row.deliveredAt.toISOString() : null,
    })),
    meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
  };
}
