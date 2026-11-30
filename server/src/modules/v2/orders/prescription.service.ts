import { randomUUID } from "node:crypto";
import {
  ALLOWED_PRESCRIPTION_MIME_TYPES,
  MAX_PRESCRIPTION_BYTES,
  MIN_PRESCRIPTION_BYTES,
  PRESCRIPTION_SIGNED_URL_TTL_SECONDS,
  PortalError,
  detectPrescriptionMime,
  type AllowedPrescriptionMimeType,
  type PrescriptionReviewDecision,
  type PrescriptionStatusDto,
  type PrescriptionUploadRequest,
  type PrescriptionUploadResponseDto,
} from "@amicure/shared";
import { getStorageProvider } from "../../../providers";
import { recordAudit } from "../../audit/service";
import { rejectOrder, releaseFromRxGate } from "./order.service";
import { V2Order, V2Prescription, type IV2Order, type IV2Prescription } from "./models";

/**
 * Prescription upload (consumer side) and the consumer half of the review contract.
 *
 * Ownership split from the frozen contract: this module owns **upload** and the review-pending
 * state; the pharmacist portal owns the **decision**. `applyReviewDecision` is the consumer side
 * consuming `PrescriptionReviewDecision`, so the cross-portal flow can be exercised before the
 * pharmacist facade exists — but it is not claimed to be end-to-end until the real pharmacist
 * service produces the decision (`PLAN-CONSUMER.md` §3 Phase 4).
 *
 * Contract: shared/src/v2/prescription.ts
 */

const EXTENSION_BY_MIME: Record<AllowedPrescriptionMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "application/pdf": "pdf",
};

function decodeContent(contentBase64: string): Buffer {
  const normalised = contentBase64.includes(",")
    ? contentBase64.slice(contentBase64.indexOf(",") + 1)
    : contentBase64;
  const buffer = Buffer.from(normalised, "base64");
  if (buffer.length === 0) {
    throw new PortalError("VALIDATION_ERROR", "The request is not valid.", [
      { path: "contentBase64", message: "The uploaded file is empty." },
    ]);
  }
  return buffer;
}

/**
 * Validates the upload before any storage is touched.
 *
 * The declared type alone is never trusted: the real type is derived from the magic bytes, so a
 * renamed executable cannot enter the private prescription store (exit evidence: "Rx-bypass").
 */
function validateUpload(input: PrescriptionUploadRequest, buffer: Buffer): AllowedPrescriptionMimeType {
  if (!(ALLOWED_PRESCRIPTION_MIME_TYPES as readonly string[]).includes(input.declaredMimeType)) {
    throw new PortalError("VALIDATION_ERROR", "This file type is not accepted.", [
      {
        path: "declaredMimeType",
        message: `Accepted types: ${ALLOWED_PRESCRIPTION_MIME_TYPES.join(", ")}.`,
      },
    ]);
  }
  if (buffer.length < MIN_PRESCRIPTION_BYTES || buffer.length > MAX_PRESCRIPTION_BYTES) {
    throw new PortalError("VALIDATION_ERROR", "This file size is not accepted.", [
      {
        path: "contentBase64",
        message: `Between ${MIN_PRESCRIPTION_BYTES} and ${MAX_PRESCRIPTION_BYTES} bytes.`,
      },
    ]);
  }

  const detected = detectPrescriptionMime(buffer);
  if (!detected || detected !== input.declaredMimeType) {
    throw new PortalError("VALIDATION_ERROR", "The file content does not match its type.", [
      { path: "contentBase64", message: "The file is not a valid JPEG, PNG or PDF." },
    ]);
  }
  return detected;
}

function toStatusDto(prescription: IV2Prescription): PrescriptionStatusDto {
  return {
    id: prescription._id.toString(),
    orderId: prescription.orderId ? prescription.orderId.toString() : null,
    status: prescription.status,
    // Populated only while REJECTED, so the customer can act on it.
    rejectionReason: (prescription.rejectionReason as PrescriptionStatusDto["rejectionReason"]) ?? null,
    rejectionNote: prescription.rejectionNote ?? null,
    reviewedAt: prescription.reviewedAt ? prescription.reviewedAt.toISOString() : null,
    uploadedAt: prescription.uploadedAt.toISOString(),
  };
}

export async function uploadPrescription(
  customerId: string,
  input: PrescriptionUploadRequest,
  correlationId: string,
): Promise<PrescriptionUploadResponseDto> {
  const buffer = decodeContent(input.contentBase64);
  const mimeType = validateUpload(input, buffer);

  let order: IV2Order | null = null;
  if (input.orderId) {
    order = await V2Order.findOne({ _id: input.orderId, customerId, portal: "customer" });
    if (!order) throw new PortalError("NOT_FOUND", "This order was not found.");
    if (!order.requiresPrescription) {
      throw new PortalError("VALIDATION_ERROR", "This order does not need a prescription.");
    }
    if (order.state !== "PENDING_PRESCRIPTION") {
      throw new PortalError(
        "STATE_TRANSITION_INVALID",
        "This order is not waiting for a prescription.",
      );
    }
  }

  // Unbound storage (blocker B3) throws PROVIDER_NOT_CONFIGURED; nothing is recorded as
  // uploaded unless the object was really stored.
  const storageKey = `prescriptions/${customerId}/${randomUUID()}.${EXTENSION_BY_MIME[mimeType]}`;
  await getStorageProvider().putObject({ key: storageKey, body: buffer, contentType: mimeType });
  await getStorageProvider().createSignedDownloadUrl({
    key: storageKey,
    expiresInSeconds: PRESCRIPTION_SIGNED_URL_TTL_SECONDS,
  });

  const uploadedAt = new Date();
  const prescription = await V2Prescription.create({
    portal: "customer",
    customerId,
    orderId: order ? order._id : null,
    storageKey,
    fileName: input.fileName,
    mimeType,
    sizeBytes: buffer.length,
    status: "PENDING_REVIEW",
    uploadedAt,
  });

  if (order) {
    await V2Order.findOneAndUpdate(
      { _id: order._id, version: order.version },
      {
        $set: { prescriptionId: prescription._id },
        $push: { timeline: { state: order.state, at: uploadedAt } },
        $inc: { version: 1 },
      },
    );
  }

  await recordAudit({
    portal: "customer",
    actorId: customerId,
    actorRole: "customer",
    action: "prescription.uploaded",
    resource: "prescription",
    resourceId: prescription._id.toString(),
    correlationId,
    meta: { orderId: order ? order._id.toString() : null, mimeType, sizeBytes: buffer.length },
  });

  return {
    id: prescription._id.toString(),
    status: prescription.status,
    uploadedAt: uploadedAt.toISOString(),
    expiresAt: null,
    fileName: prescription.fileName,
    mimeType: prescription.mimeType,
    sizeBytes: prescription.sizeBytes,
  };
}

export async function getPrescriptionStatus(
  customerId: string,
  prescriptionId: string,
): Promise<PrescriptionStatusDto> {
  // Ownership is part of the query: a foreign prescription cannot be read.
  const prescription = await V2Prescription.findOne({
    _id: prescriptionId,
    customerId,
    portal: "customer",
  });
  if (!prescription) throw new PortalError("NOT_FOUND", "This prescription was not found.");
  return toStatusDto(prescription);
}

/**
 * Consumer side of the pharmacist decision.
 *
 * The decision is bound to the order version it was made against: if the order changed in the
 * meantime (a re-route or a partial consent), the approval is refused rather than applied to a
 * basket the pharmacist never saw.
 */
export async function applyReviewDecision(
  decision: PrescriptionReviewDecision,
  correlationId: string,
): Promise<PrescriptionStatusDto> {
  const prescription = await V2Prescription.findById(decision.prescriptionId);
  if (!prescription) throw new PortalError("NOT_FOUND", "This prescription was not found.");

  if (prescription.status !== "PENDING_REVIEW" && prescription.status !== "UPLOADED") {
    throw new PortalError(
      "CONFLICT",
      `This prescription was already ${prescription.status.toLowerCase()}.`,
    );
  }

  const order = prescription.orderId ? await V2Order.findById(prescription.orderId) : null;
  if (order && order.version !== decision.orderVersion) {
    throw new PortalError(
      "VERSION_CONFLICT",
      "The order changed after the prescription was reviewed. A fresh review is required.",
    );
  }

  const reviewedAt = new Date();

  if (decision.decision === "reject") {
    if (!decision.reason) {
      throw new PortalError("VALIDATION_ERROR", "A canonical rejection reason is required.");
    }
    await V2Prescription.updateOne(
      { _id: prescription._id },
      {
        $set: {
          status: "REJECTED",
          rejectionReason: decision.reason,
          rejectionNote: decision.note ?? null,
          reviewedAt,
          reviewedBy: decision.pharmacistId,
          reviewedOrderVersion: decision.orderVersion,
        },
      },
    );

    if (order) await rejectOrder(order, `prescription_rejected:${decision.reason}`, correlationId);

    await recordAudit({
      portal: "customer",
      actorId: order ? order.customerId.toString() : null,
      actorRole: "pharmacist",
      action: "prescription.reviewed",
      resource: "prescription",
      resourceId: prescription._id.toString(),
      reason: decision.reason,
      correlationId,
    });

    const updated = await V2Prescription.findById(prescription._id);
    return toStatusDto(updated ?? prescription);
  }

  await V2Prescription.updateOne(
    { _id: prescription._id },
    {
      $set: {
        status: "APPROVED",
        rejectionReason: null,
        rejectionNote: decision.note ?? null,
        reviewedAt,
        reviewedBy: decision.pharmacistId,
        reviewedOrderVersion: decision.orderVersion,
      },
    },
  );

  // Approval releases the Rx gate — but only if the store can still serve the basket. Losing
  // stock while awaiting review produces an explicit re-route offer instead of a silent
  // substitution (PLAN-CONSUMER.md §3 Phase 4).
  if (order) await releaseFromRxGate(order, correlationId);

  await recordAudit({
    portal: "customer",
    actorId: order ? order.customerId.toString() : null,
    actorRole: "pharmacist",
    action: "prescription.reviewed",
    resource: "prescription",
    resourceId: prescription._id.toString(),
    correlationId,
  });

  const updated = await V2Prescription.findById(prescription._id);
  return toStatusDto(updated ?? prescription);
}
