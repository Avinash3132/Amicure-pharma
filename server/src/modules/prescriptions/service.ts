import mongoose from "mongoose";
import {
  ALLOWED_PRESCRIPTION_MIME_TYPES,
  MAX_PRESCRIPTION_BYTES,
  MIN_PRESCRIPTION_BYTES,
  PRESCRIPTION_SIGNED_URL_TTL_SECONDS,
  detectPrescriptionMime,
  type AllowedPrescriptionMimeType,
} from "@amicure/shared";
import { getStorageProvider } from "../../providers";
import { recordAudit } from "../audit/service";
import { Order, type IOrder } from "../orders/model";
import { OrderService } from "../orders/service";
import { refundOrderIfCaptured } from "../payments/service";
import { User } from "../users/model";
import { Prescription, type IPrescription, type V1PrescriptionStatus } from "./model";

/**
 * V1 prescription service (V1-501 upload, V1-503 review, V1-504 rejection).
 *
 * Upload validates the real file type from its magic bytes, never the declared MIME alone, then
 * stores the object through the shared `StorageProvider` seam — so a renamed executable cannot
 * enter the private prescription store, and nothing is recorded as uploaded unless the object was
 * really stored. An unbound storage provider throws PROVIDER_NOT_CONFIGURED (blocker B3); it is
 * never papered over with a stub.
 *
 * Approval is the only path out of the Rx gate. It re-prices nothing: it moves
 * PENDING_PRESCRIPTION → PENDING_PAYMENT (online) or PLACED (COD). Rejection releases the stock
 * reservation and records the `rejected_prescription` exception the admin console filters on.
 */

const EXTENSION_BY_MIME: Record<AllowedPrescriptionMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "application/pdf": "pdf",
};

function fail(
  status: number,
  code: string,
  message: string,
  details: unknown = {},
): Error & { status: number; code: string; details: unknown } {
  return Object.assign(new Error(message), { status, code, details });
}

export interface PrescriptionActor {
  userId: string;
  role: "customer" | "pharmacy_staff" | "pharmacist" | "admin";
}

export interface PrescriptionDetailDto {
  _id: string;
  customerId: string;
  orderId?: string;
  pharmacyId?: string;
  fileKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  status: V1PrescriptionStatus;
  reviewerId?: string;
  reason?: string;
  note?: string;
  reviewedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PrescriptionQueueItemDto {
  _id: string;
  customerName?: string;
  customerPhone?: string;
  ageMinutes: number;
  status: V1PrescriptionStatus;
  reviewerId?: string;
  createdAt: string;
  pharmacyId?: string;
  orderId?: string;
  orderTotal?: number;
}

export interface UploadResult {
  prescriptionId: string;
  status: V1PrescriptionStatus;
  signedUrl: string;
}

function toDetailDto(prescription: IPrescription): PrescriptionDetailDto {
  return {
    _id: prescription._id.toString(),
    customerId: prescription.customerId.toString(),
    ...(prescription.orderId ? { orderId: prescription.orderId.toString() } : {}),
    ...(prescription.pharmacyId ? { pharmacyId: prescription.pharmacyId.toString() } : {}),
    fileKey: prescription.storageKey,
    fileName: prescription.fileName,
    mimeType: prescription.mimeType,
    sizeBytes: prescription.sizeBytes,
    status: prescription.status,
    ...(prescription.reviewerId ? { reviewerId: prescription.reviewerId.toString() } : {}),
    ...(prescription.reason ? { reason: prescription.reason } : {}),
    ...(prescription.note ? { note: prescription.note } : {}),
    ...(prescription.reviewedAt ? { reviewedAt: prescription.reviewedAt.toISOString() } : {}),
    createdAt: prescription.createdAt.toISOString(),
    updatedAt: prescription.updatedAt.toISOString(),
  };
}

/** Validates the upload from its actual content and returns the real MIME type. */
function validateUpload(declaredMimeType: string, buffer: Buffer): AllowedPrescriptionMimeType {
  if (!(ALLOWED_PRESCRIPTION_MIME_TYPES as readonly string[]).includes(declaredMimeType)) {
    throw fail(
      400,
      "VALIDATION_ERROR",
      `This file type is not accepted. Accepted types: ${ALLOWED_PRESCRIPTION_MIME_TYPES.join(", ")}.`,
      { path: "prescription" },
    );
  }
  if (buffer.length < MIN_PRESCRIPTION_BYTES || buffer.length > MAX_PRESCRIPTION_BYTES) {
    throw fail(
      400,
      "VALIDATION_ERROR",
      `Prescription files must be between ${MIN_PRESCRIPTION_BYTES} and ${MAX_PRESCRIPTION_BYTES} bytes.`,
      { path: "prescription" },
    );
  }
  const detected = detectPrescriptionMime(buffer);
  if (!detected || detected !== declaredMimeType) {
    throw fail(
      400,
      "VALIDATION_ERROR",
      "The file content does not match its declared type (JPEG, PNG or PDF).",
      { path: "prescription" },
    );
  }
  return detected;
}

export class PrescriptionService {
  /**
   * Upload a prescription document for a customer.
   *
   * Order linkage is optional but, when supplied, is authoritative: the order must belong to the
   * uploading customer and must still be waiting at the Rx gate.
   */
  static async upload(
    customerId: string,
    input: { orderId?: string; buffer: Buffer; fileName: string; declaredMimeType: string },
    correlationId: string,
  ): Promise<UploadResult> {
    const mimeType = validateUpload(input.declaredMimeType, input.buffer);

    let order: IOrder | null = null;
    if (input.orderId) {
      if (!mongoose.isValidObjectId(input.orderId)) {
        throw fail(400, "VALIDATION_ERROR", "A valid orderId is required.");
      }
      order = await Order.findOne({ _id: input.orderId, userId: customerId });
      if (!order) throw fail(404, "ORDER_NOT_FOUND", "This order was not found.");
      if (!order.hasRx) {
        throw fail(400, "VALIDATION_ERROR", "This order does not need a prescription.");
      }
      if (order.status !== "PENDING_PRESCRIPTION") {
        throw fail(409, "STATE_TRANSITION_INVALID", "This order is not waiting for a prescription.");
      }
    }

    const storageKey = `prescriptions/${customerId}/${new mongoose.Types.ObjectId().toString()}.${
      EXTENSION_BY_MIME[mimeType]
    }`;
    // Throws PROVIDER_NOT_CONFIGURED while storage is unbound; nothing is recorded as uploaded.
    await getStorageProvider().putObject({
      key: storageKey,
      body: input.buffer,
      contentType: mimeType,
    });
    const signedUrl = await getStorageProvider().createSignedDownloadUrl({
      key: storageKey,
      expiresInSeconds: PRESCRIPTION_SIGNED_URL_TTL_SECONDS,
    });

    const prescription = await Prescription.create({
      customerId,
      orderId: order ? order._id : null,
      pharmacyId: order ? order.pharmacyId : null,
      storageKey,
      fileName: input.fileName,
      mimeType,
      sizeBytes: input.buffer.length,
      status: "QUEUED",
    });

    if (order) {
      await Order.updateOne({ _id: order._id }, { $set: { prescriptionId: prescription._id } });
    }

    await recordAudit({
      portal: "customer",
      actorId: customerId,
      actorRole: "customer",
      action: "prescription.uploaded",
      resource: "prescription",
      resourceId: prescription._id.toString(),
      correlationId,
      meta: { orderId: order ? order._id.toString() : null, mimeType, sizeBytes: input.buffer.length },
    });

    return { prescriptionId: prescription._id.toString(), status: prescription.status, signedUrl };
  }

  /** The active pharmacist review queue: oldest waiting first. */
  static async queue(limit = 50): Promise<PrescriptionQueueItemDto[]> {
    const capped = Math.min(200, Math.max(1, Math.floor(limit)));
    const rows = await Prescription.find({ status: { $in: ["QUEUED", "REVIEWING"] } })
      .sort({ createdAt: 1 })
      .limit(capped);

    const now = Date.now();
    return Promise.all(
      rows.map(async (row) => {
        const [customer, order] = await Promise.all([
          User.findById(row.customerId).select("name phone"),
          row.orderId ? Order.findById(row.orderId).select("total") : null,
        ]);
        return {
          _id: row._id.toString(),
          ...(customer?.name ? { customerName: customer.name } : {}),
          ...(customer?.phone ? { customerPhone: customer.phone } : {}),
          ageMinutes: Math.floor((now - row.createdAt.getTime()) / 60000),
          status: row.status,
          ...(row.reviewerId ? { reviewerId: row.reviewerId.toString() } : {}),
          createdAt: row.createdAt.toISOString(),
          ...(row.pharmacyId ? { pharmacyId: row.pharmacyId.toString() } : {}),
          ...(row.orderId ? { orderId: row.orderId.toString() } : {}),
          ...(order ? { orderTotal: order.total } : {}),
        };
      }),
    );
  }

  /**
   * Open one prescription for review, claiming it if it is still unclaimed.
   *
   * The claim is an atomic conditional update, so two pharmacists opening the same row cannot
   * both take it.
   */
  static async getForReview(
    prescriptionId: string,
    actor: PrescriptionActor,
  ): Promise<{
    prescription: PrescriptionDetailDto;
    signedUrl: string;
    order?: Awaited<ReturnType<typeof OrderService.toOrderDto>> & { customerName?: string };
  }> {
    const prescription = await this.loadOrThrow(prescriptionId);
    if (actor.role === "customer" && prescription.customerId.toString() !== actor.userId) {
      throw fail(403, "FORBIDDEN", "This prescription does not belong to you.");
    }

    if (prescription.status === "QUEUED") {
      await Prescription.findOneAndUpdate(
        { _id: prescription._id, status: "QUEUED" },
        { $set: { status: "REVIEWING", reviewerId: actor.userId } },
      );
    }

    const fresh = (await Prescription.findById(prescription._id)) ?? prescription;
    const signedUrl = await getStorageProvider().createSignedDownloadUrl({
      key: fresh.storageKey,
      expiresInSeconds: PRESCRIPTION_SIGNED_URL_TTL_SECONDS,
    });

    if (!fresh.orderId) {
      return { prescription: toDetailDto(fresh), signedUrl };
    }

    const order = await Order.findById(fresh.orderId);
    if (!order) return { prescription: toDetailDto(fresh), signedUrl };

    const customer = await User.findById(order.userId).select("name");
    const orderDto = await OrderService.toOrderDto(order);
    return {
      prescription: toDetailDto(fresh),
      signedUrl,
      order: { ...orderDto, ...(customer?.name ? { customerName: customer.name } : {}) },
    };
  }

  /**
   * Approve or reject a prescription.
   *
   * Approval releases the Rx gate on the linked order (online → PENDING_PAYMENT, COD → PLACED).
   * Rejection releases the order's stock reservation, refunds any captured payment, and records
   * the `rejected_prescription` exception so the admin console surfaces it.
   */
  static async review(
    prescriptionId: string,
    actor: PrescriptionActor,
    input: { action: "approve" | "reject"; reasonCode?: string; note?: string },
    correlationId: string,
  ): Promise<{ prescription: PrescriptionDetailDto; orderStatus: string }> {
    const prescription = await this.loadOrThrow(prescriptionId);
    if (prescription.status === "APPROVED" || prescription.status === "REJECTED") {
      throw fail(409, "CONFLICT", `This prescription was already ${prescription.status.toLowerCase()}.`);
    }

    const order = prescription.orderId ? await Order.findById(prescription.orderId) : null;

    if (input.action === "reject") {
      if (typeof input.reasonCode !== "string" || input.reasonCode.trim().length === 0) {
        throw fail(400, "VALIDATION_ERROR", "A rejection reason code is required.");
      }
      const note = typeof input.note === "string" ? input.note.trim() : "";

      await Prescription.updateOne(
        { _id: prescription._id },
        {
          $set: {
            status: "REJECTED",
            reviewerId: actor.userId,
            reason: input.reasonCode,
            note: note || null,
            reviewedAt: new Date(),
          },
        },
      );

      let orderStatus = order?.status ?? "REJECTED";
      if (order && order.status === "PENDING_PRESCRIPTION") {
        await OrderService.releaseReservations(order.pharmacyId.toString(), order.reservation);
        order.status = "REJECTED";
        order.cancelReason = `prescription_rejected:${input.reasonCode}`;
        order.exceptions = Array.from(new Set([...order.exceptions, "rejected_prescription"]));
        order.exceptionDetails = note || `Prescription rejected: ${input.reasonCode}`;
        order.version += 1;
        order.statusHistory.push({
          status: "REJECTED",
          changedAt: new Date(),
          changedBy: actor.userId,
          reason: `prescription_rejected:${input.reasonCode}`,
        });
        await order.save();
        await refundOrderIfCaptured(order, `prescription_rejected:${input.reasonCode}`, actor.userId);
        orderStatus = order.status;
      }

      await recordAudit({
        portal: "customer",
        actorId: actor.userId,
        actorRole: actor.role,
        action: "prescription.reviewed",
        resource: "prescription",
        resourceId: prescription._id.toString(),
        reason: input.reasonCode,
        correlationId,
        meta: { decision: "reject", orderId: order ? order._id.toString() : null },
      });

      const updated = (await Prescription.findById(prescription._id)) ?? prescription;
      return { prescription: toDetailDto(updated), orderStatus };
    }

    const note = typeof input.note === "string" ? input.note.trim() : "";
    await Prescription.updateOne(
      { _id: prescription._id },
      {
        $set: {
          status: "APPROVED",
          reviewerId: actor.userId,
          reason: null,
          note: note || null,
          reviewedAt: new Date(),
        },
      },
    );

    let orderStatus = order?.status ?? "PENDING_PRESCRIPTION";
    if (order && order.status === "PENDING_PRESCRIPTION") {
      const now = new Date();
      const next: IOrder["status"] =
        order.paymentMethod === "razorpay" ? "PENDING_PAYMENT" : "PLACED";
      order.status = next;
      order.paymentStatus = order.paymentMethod === "razorpay" ? "PENDING" : "COD_PENDING";
      order.holdExpiresAt =
        next === "PENDING_PAYMENT"
          ? new Date(now.getTime() + 15 * 60 * 1000)
          : null;
      order.version += 1;
      order.statusHistory.push({
        status: next,
        changedAt: now,
        changedBy: actor.userId,
        reason: "prescription_approved",
      });
      await order.save();
      orderStatus = order.status;
    }

    await recordAudit({
      portal: "customer",
      actorId: actor.userId,
      actorRole: actor.role,
      action: "prescription.reviewed",
      resource: "prescription",
      resourceId: prescription._id.toString(),
      correlationId,
      meta: { decision: "approve", orderId: order ? order._id.toString() : null },
    });

    const updated = (await Prescription.findById(prescription._id)) ?? prescription;
    return { prescription: toDetailDto(updated), orderStatus };
  }

  private static async loadOrThrow(prescriptionId: string): Promise<IPrescription> {
    if (!mongoose.isValidObjectId(prescriptionId)) {
      throw fail(400, "VALIDATION_ERROR", "A valid prescription id is required.");
    }
    const prescription = await Prescription.findById(prescriptionId);
    if (!prescription) throw fail(404, "PRESCRIPTION_NOT_FOUND", "Prescription not found.");
    return prescription;
  }
}
