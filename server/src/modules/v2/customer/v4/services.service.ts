import {Work} from "../../../v4/models";
import { createHash, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import {
  ALLOWED_PRESCRIPTION_MIME_TYPES,
  MAX_PRESCRIPTION_BYTES,
  MIN_PRESCRIPTION_BYTES,
  PRESCRIPTION_SIGNED_URL_TTL_SECONDS,
  PortalError,
  detectPrescriptionMime,
  type AllowedPrescriptionMimeType,
  type V4BookVisitInput,
  type V4CreateDonationInput,
  type V4CreateLabBookingInput,
  type V4ScheduleDonationPickupInput,
} from "@amicure/shared";
import { isProduction } from "../../../../config/env";
import { signPrivateDownloadToken, verifyPrivateDownloadToken } from "../../../../providers/v3/adapters";
import { V3DoctorVerification, V3HealthRecord, V3Prescription, V3PrivateBlob } from "../../../v3/customer/models";
import { V4LogisticsTask } from "../../rider/v4-tasks.service";
import { requireV4Flag } from "./flags";
import {
  V4Donation,
  V4LabBooking,
  V4VisitBooking,
  V4VisitSlot,
  type IV4Donation,
  type IV4LabBooking,
  type IV4VisitBooking,
} from "./models";

const CORE_VISIT_ZONES = new Set(["211001"]);
const SCHEDULED_VISIT_ZONES = new Set(["211001", "211002"]);

const LAB_CATALOG = [
  {
    testCode: "CBC-BASIC",
    testName: "Complete Blood Count (CBC)",
    partnerName: "NABL Partner Lab — Prayagraj Central",
    preparationInstructions: "No fasting required. Drink water normally before home sample collection.",
    pricePaise: 35000,
    zones: ["211001", "211002"],
  },
  {
    testCode: "HBA1C-DIA",
    testName: "HbA1c (Glycated Haemoglobin)",
    partnerName: "NABL Partner Lab — Prayagraj Central",
    preparationInstructions: "8-hour light overnight fast recommended when paired with fasting glucose.",
    pricePaise: 55000,
    zones: ["211001", "211002"],
  },
];

async function ensureVisitSlotsSeeded(): Promise<void> {
  if (isProduction()) return;
  if ((await V4VisitSlot.countDocuments()) > 0) return;

  const doc =
    (await V3DoctorVerification.findOne({ verificationStatus: "VERIFIED" }).lean()) ??
    (await V3DoctorVerification.create({
      name: "Dr. Meera Tiwari, MD",
      registrationNumber: "UPMC-55108",
      specialty: "General Physician",
      languages: ["en", "hi"],
      verificationStatus: "VERIFIED",
      feePaise: 79900,
      available: true,
      availableSlots: [],
      providerName: "local-visit-simulation",
    }));

  const now = Date.now();
  await V4VisitSlot.create([
    {
      doctorId: doc._id.toString(),
      doctorName: doc.name,
      specialty: doc.specialty,
      zonePinCode: "211001",
      slotLabel: "Immediate Care Dispatch (Target 60 min — Core Zone 211001)",
      slotStart: new Date(now + 15 * 60 * 1000),
      mode: "IMMEDIATE",
      feePaise: 79900,
      bookedCount: 0,
      capacity: 1,
      revision: 1,
    },
    {
      doctorId: doc._id.toString(),
      doctorName: doc.name,
      specialty: doc.specialty,
      zonePinCode: "211001",
      slotLabel: "Today Evening Scheduled Visit (17:00–19:00 IST)",
      slotStart: new Date(now + 3 * 60 * 60 * 1000),
      mode: "SCHEDULED",
      feePaise: 59900,
      bookedCount: 0,
      capacity: 1,
      revision: 1,
    },
  ]);
}

// ─── 1. Visits (/visits) ─────────────────────────────────────────────────────

export async function listVisitDoctorsAndSlots() {
  requireV4Flag("FLAG_V4_VISITS");
  await ensureVisitSlotsSeeded();
  const slots = await V4VisitSlot.find().sort({ slotStart: 1 }).limit(30).lean();
  return slots.map((s) => ({
    slotId: s._id.toString(),
    doctorId: s.doctorId,
    doctorName: s.doctorName,
    specialty: s.specialty,
    zonePinCode: s.zonePinCode,
    slotLabel: s.slotLabel,
    slotStart: s.slotStart.toISOString(),
    mode: s.mode,
    feePaise: s.feePaise,
    available: s.bookedCount < s.capacity,
    etaTargetMinutes: s.mode === "IMMEDIATE" && CORE_VISIT_ZONES.has(s.zonePinCode) ? 60 : null,
    cancellationTerms: "Full refund if clinician cancels/slot is lost or cancelled > 30 min prior.",
    revision: s.revision,
  }));
}

function toVisitDto(v: IV4VisitBooking) {
  return {
    id: v._id.toString(),
    doctorId: v.doctorId,
    doctorName: v.doctorName,
    slotId: v.slotId,
    mode: v.mode,
    zonePinCode: v.zonePinCode,
    addressLine: v.addressLine,
    chiefConcern: v.chiefConcern,
    feePaise: v.feePaise,
    etaTargetMinutes: v.etaTargetMinutes,
    cancellationTerms: v.cancellationTerms,
    status: v.status,
    refundPaise: v.refundPaise,
    linkedV3PrescriptionId: v.linkedV3PrescriptionId,
    revision: v.revision,
    createdAt: v.createdAt.toISOString(),
  };
}

export async function bookV4Visit(
  patientId: string,
  input: V4BookVisitInput,
  idempotencyKey: string,
) {
  requireV4Flag("FLAG_V4_VISITS");
  const existing = await V4VisitBooking.findOne({ patientId, idempotencyKey });
  if (existing) return { visit: toVisitDto(existing), replayed: true };

  if (!SCHEDULED_VISIT_ZONES.has(input.zonePinCode)) {
    throw new PortalError(
      "FORBIDDEN",
      `Home visits are not available for PIN ${input.zonePinCode}. Supported zones: ${[...SCHEDULED_VISIT_ZONES].join(", ")}.`,
    );
  }
  if (input.mode === "IMMEDIATE" && !CORE_VISIT_ZONES.has(input.zonePinCode)) {
    throw new PortalError(
      "VALIDATION_ERROR",
      "Immediate 60-minute visits are restricted to core zone 211001. Choose a scheduled slot instead.",
    );
  }
  if (!mongoose.isValidObjectId(input.slotId)) {
    throw new PortalError("NOT_FOUND", "Visit slot not found.");
  }

  // Atomic slot claim so concurrent race allows strictly one winner.
  const claimedSlot = await V4VisitSlot.findOneAndUpdate(
    { _id: input.slotId,doctorId:input.doctorId,mode:input.mode,zonePinCode:input.zonePinCode,$expr:{$lt:["$bookedCount","$capacity"]} },
    { $inc: { bookedCount: 1, revision: 1 } },
    { new: true },
  );
  if (!claimedSlot) {
    throw new PortalError(
      "SLOT_UNAVAILABLE",
      "This visit slot was just claimed by another patient. Refresh slots and pick an alternate time.",
    );
  }

  const booking = await V4VisitBooking.create({
    patientId,
    idempotencyKey,
    doctorId: claimedSlot.doctorId,
    doctorName: claimedSlot.doctorName,
    slotId: claimedSlot._id.toString(),
    mode: input.mode,
    zonePinCode: input.zonePinCode,
    addressLine: input.addressLine,
    chiefConcern: input.chiefConcern,
    feePaise: claimedSlot.feePaise,
    etaTargetMinutes: input.mode === "IMMEDIATE" && CORE_VISIT_ZONES.has(input.zonePinCode) ? 60 : null,
    cancellationTerms: "Full refund on slot loss or pre-dispatch cancellation.",
    status: "CONFIRMED",
    refundPaise: 0,
    linkedV3PrescriptionId: null,
    revision: 1,
  });

  return { visit: toVisitDto(booking), replayed: false };
}

export async function listV4Visits(patientId: string) {
  const rows = await V4VisitBooking.find({ patientId }).sort({ createdAt: -1 }).limit(30);
  return rows.map(toVisitDto);
}

export async function cancelV4Visit(
  patientId: string,
  visitId: string,
  expectedRevision: number,
  reason?: string,
) {
  requireV4Flag("FLAG_V4_VISITS");
  if (!mongoose.isValidObjectId(visitId)) throw new PortalError("NOT_FOUND", "Visit booking not found.");
  const visit = await V4VisitBooking.findOne({ _id: visitId, patientId });
  if (!visit) throw new PortalError("NOT_FOUND", "Visit booking not found.");
  if (visit.revision !== expectedRevision) {
    throw new PortalError("VERSION_CONFLICT", "Visit state changed; refresh before cancelling.");
  }
  if (["CANCELLED", "REFUNDED", "COMPLETED"].includes(visit.status)) {
    throw new PortalError("STATE_TRANSITION_INVALID", `Cannot cancel visit in ${visit.status} state.`);
  }

  await V4VisitSlot.updateOne({ _id: visit.slotId, bookedCount: { $gt: 0 } }, { $inc: { bookedCount: -1 } });
  visit.status = "REFUNDED";
  visit.refundPaise = visit.feePaise;
  if (reason) visit.cancellationTerms = `${visit.cancellationTerms} (Cancelled: ${reason})`;
  visit.revision += 1;
  await visit.save();
  return toVisitDto(visit);
}

/**
 * Routes a completed visit's issued e-prescription directly into the V3 pharmacist review queue.
 */
export async function completeVisitWithPharmacistRx(input: {
  patientId: string;
  visitId: string;
  itemsSummary: string;
}) {
  const visit = await V4VisitBooking.findOne({ _id: input.visitId, patientId: input.patientId });
  if (!visit) throw new PortalError("NOT_FOUND", "Visit not found.");

  const buf = Buffer.from(
    JSON.stringify({ visitId: visit._id.toString(), doctor: visit.doctorName, summary: input.itemsSummary }),
    "utf8",
  );
  const blob = await V3PrivateBlob.create({
    patientId: input.patientId,
    mimeType: "application/json",
    sizeBytes: buf.length,
    sha256: createHash("sha256").update(buf).digest("hex"),
    data: buf,
  });

  const v3Rx = await V3Prescription.create({
    patientId: input.patientId,
    orderId: null,
    sourceType: "doctor_eprescription",
    sourceLabel: `Visit e-Prescription (${visit.doctorName})`,
    currentRevision: 1,
    approvalInvalidated: false,
    revisions: [
      {
        revision: 1,
        storageKey: `v4-visit-epx/${input.patientId}/${Date.now()}.json`,
        blobId: blob._id.toString(),
        fileName: `visit-erx-${visit._id.toString().slice(-6)}.json`,
        mimeType: "application/json",
        sizeBytes: buf.length,
        rotationDeg: 0,
        purpose: "Clinical visit prescription awaiting mandatory pharmacist dispensing review",
        reviewerScopeNotice: "Routed into verified pharmacist review queue.",
        uploadedAt: new Date(),
        ocrStatus: "SUCCEEDED",
        reviewStatus: "PENDING_REVIEW",
        clarificationRequest: null,
        rejectionReason: null,
        rejectionNote: null,
        invalidatedPreviousApproval: false,
        candidates: [
          {
            candidateId: randomUUID(),
            rawText: input.itemsSummary,
            matchedMedicineId: null,
            matchedName: null,
            strength: null,
            dosageForm: null,
            unit: null,
            quantity: null,
            confidence: 1,
            lowConfidence: false,
            unmatched: true,
            customerClarification: null,
          },
        ],
        approvedItems: [],
        reviewedByPharmacistId: null,
        reviewedAt: null,
      },
    ],
  });

  visit.status = "COMPLETED";
  visit.linkedV3PrescriptionId = v3Rx._id.toString();
  visit.revision += 1;
  await visit.save();
  return toVisitDto(visit);
}

// ─── 2. Home Lab Testing (/lab-bookings) ─────────────────────────────────────

export function listV4LabTests() {
  requireV4Flag("FLAG_V4_LABS");
  return LAB_CATALOG;
}

function toLabBookingDto(b: IV4LabBooking) {
  return {
    id: b._id.toString(),
    testCode: b.testCode,
    testName: b.testName,
    preparationInstructions: b.preparationInstructions,
    partnerName: b.partnerName,
    slotWindow: b.slotWindow,
    zonePinCode: b.zonePinCode,
    collectionAddress: b.collectionAddress,
    pricePaise: b.pricePaise,
    status: b.status,
    hasReport: Boolean(b.reportBlobId),
    savedToHealthRecordId: b.savedToHealthRecordId,
    logisticsTaskId: b.logisticsTaskId,
    revision: b.revision,
    createdAt: b.createdAt.toISOString(),
  };
}

export async function createV4LabBooking(
  patientId: string,
  input: V4CreateLabBookingInput,
  idempotencyKey: string,
) {
  requireV4Flag("FLAG_V4_LABS");
  const existing = await V4LabBooking.findOne({ patientId, idempotencyKey });
  if (existing) return { booking: toLabBookingDto(existing), replayed: true };

  const test = LAB_CATALOG.find((t) => t.testCode === input.testCode);
  if (!test) throw new PortalError("NOT_FOUND", "Selected lab test was not found.");
  if (!test.zones.includes(input.zonePinCode)) {
    throw new PortalError("FORBIDDEN", `Home collection is unavailable in PIN ${input.zonePinCode}.`);
  }

  // Create delegated Rider V4 lab courier task so consumer & rider workflows match.
  const courierTask = await V4LogisticsTask.create({
    taskType: "LAB_COURIER",
    opaqueRef: `LAB-${Date.now()}-${randomUUID().slice(0, 6)}`,
    state: "OFFERED",
    revision: 1,
    partnerId: test.partnerName,
    zone: input.zonePinCode,
    windowLabel: input.slotWindow,
    packageCount: 1,
    sealedPackageId: `SAMPLE-KIT-${randomUUID().slice(0, 6)}`,
    handlingCode: "COLD_SEALED_SPECIMEN",
    pickupLabel: "Patient Collection Point",
    destinationLabel: test.partnerName,
    pickupProofHash: createHash("sha256").update("1111").digest("hex"),
    handoverProofHash: createHash("sha256").update("2222").digest("hex"),
    proofExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });

  const booking = await V4LabBooking.create({
    patientId,
    idempotencyKey,
    testCode: test.testCode,
    testName: test.testName,
    preparationInstructions: test.preparationInstructions,
    partnerName: test.partnerName,
    slotWindow: input.slotWindow,
    zonePinCode: input.zonePinCode,
    collectionAddress: input.collectionAddress,
    pricePaise: test.pricePaise,
    status: "BOOKED",
    reportBlobId: null,
    savedToHealthRecordId: null,
    logisticsTaskId: courierTask._id.toString(),
    revision: 1,
  });

  return { booking: toLabBookingDto(booking), replayed: false };
}

export async function listV4LabBookings(patientId: string) {
  const rows = await V4LabBooking.find({ patientId }).sort({ createdAt: -1 }).limit(30);
  return rows.map(toLabBookingDto);
}

export async function cancelV4LabBooking(
  patientId: string,
  bookingId: string,
  expectedRevision: number,
) {
  requireV4Flag("FLAG_V4_LABS");
  if (!mongoose.isValidObjectId(bookingId)) throw new PortalError("NOT_FOUND", "Lab booking not found.");
  const doc = await V4LabBooking.findOne({ _id: bookingId, patientId });
  if (!doc) throw new PortalError("NOT_FOUND", "Lab booking not found.");
  if (doc.revision !== expectedRevision) {
    throw new PortalError("VERSION_CONFLICT", "Lab booking changed; refresh before cancelling.");
  }
  if (doc.status === "REPORT_READY" || doc.status === "CANCELLED") {
    throw new PortalError("STATE_TRANSITION_INVALID", `Cannot cancel booking in ${doc.status} state.`);
  }
  doc.status = "CANCELLED";
  doc.revision += 1;
  await doc.save();
  return toLabBookingDto(doc);
}

export async function publishLabReport(input: {
  patientId: string;
  bookingId: string;
  reportSummary: string;
}) {
  const doc = await V4LabBooking.findOne({ _id: input.bookingId, patientId: input.patientId });
  if (!doc) throw new PortalError("NOT_FOUND", "Lab booking not found.");
  const payload = Buffer.from(
    JSON.stringify(
      {
        testCode: doc.testCode,
        testName: doc.testName,
        partnerName: doc.partnerName,
        reportedAt: new Date().toISOString(),
        summary: input.reportSummary,
      },
      null,
      2,
    ),
    "utf8",
  );
  const blob = await V3PrivateBlob.create({
    patientId: input.patientId,
    mimeType: "application/json",
    sizeBytes: payload.length,
    sha256: createHash("sha256").update(payload).digest("hex"),
    data: payload,
  });
  doc.reportBlobId = blob._id.toString();
  doc.status = "REPORT_READY";
  doc.revision += 1;
  await doc.save();
  return toLabBookingDto(doc);
}

export async function issueLabReportLink(patientId: string, bookingId: string) {
  if (!mongoose.isValidObjectId(bookingId)) throw new PortalError("NOT_FOUND", "Lab booking not found.");
  const doc = await V4LabBooking.findOne({ _id: bookingId, patientId });
  if (!doc || !doc.reportBlobId) throw new PortalError("NOT_FOUND", "Authorized lab report not available.");
  const token = signPrivateDownloadToken(doc.reportBlobId, patientId, PRESCRIPTION_SIGNED_URL_TTL_SECONDS);
  return {
    downloadPath: `/api/v2/customer/v4/lab-bookings/${doc._id.toString()}/report?token=${encodeURIComponent(token)}`,
    expiresInSeconds: PRESCRIPTION_SIGNED_URL_TTL_SECONDS,
  };
}

export async function readAuthorizedLabReport(patientId: string, bookingId: string, token: string) {
  const claims = verifyPrivateDownloadToken(token);
  if (!claims || claims.patientId !== patientId) {
    throw new PortalError("FORBIDDEN", "Lab report link expired, invalid, or unauthorized.");
  }
  if (!mongoose.isValidObjectId(bookingId)) throw new PortalError("NOT_FOUND", "Lab booking not found.");
  const doc = await V4LabBooking.findOne({ _id: bookingId, patientId });
  if (!doc || doc.reportBlobId !== claims.blobId) {
    throw new PortalError("NOT_FOUND", "Lab report not found for this account.");
  }
  const blob = await V3PrivateBlob.findOne({ _id: claims.blobId, patientId });
  if (!blob) throw new PortalError("NOT_FOUND", "Report blob unavailable.");
  return { mimeType: blob.mimeType, data: blob.data, fileName: `lab-report-${doc.testCode}.json` };
}

export async function saveLabReportToHealthHistory(patientId: string, bookingId: string) {
  if (!mongoose.isValidObjectId(bookingId)) throw new PortalError("NOT_FOUND", "Lab booking not found.");
  const doc = await V4LabBooking.findOne({ _id: bookingId, patientId });
  if (!doc || doc.status !== "REPORT_READY" || !doc.reportBlobId) {
    throw new PortalError("STATE_TRANSITION_INVALID", "Lab report is not ready to save.");
  }
  if (doc.savedToHealthRecordId) {
    return { recordId: doc.savedToHealthRecordId, booking: toLabBookingDto(doc) };
  }
  const rec = await V3HealthRecord.create({
    patientId,
    category: "UPLOADED_RECORD",
    provenance: "CLINICIAN_AUTHORED",
    source: doc.partnerName,
    author: doc.partnerName,
    encounterDate: new Date(),
    revision: 1,
    title: `Lab Report: ${doc.testName} (${doc.testCode})`,
    summary: `Report collected at ${doc.collectionAddress} on slot ${doc.slotWindow}.`,
    blobId: doc.reportBlobId,
    deletionRequested: false,
    correctionNote: null,
  });
  doc.savedToHealthRecordId = rec._id.toString();
  doc.revision += 1;
  await doc.save();
  return { recordId: rec._id.toString(), booking: toLabBookingDto(doc) };
}

// ─── 3. Medicine Donations (/donations) ──────────────────────────────────────

function toDonationDto(d: IV4Donation) {
  return {
    id: d._id.toString(),
    medicineName: d.medicineName,
    packDescription: d.packDescription,
    batchNumber: d.batchNumber,
    expiryDate: d.expiryDate.toISOString(),
    quantity: d.quantity,
    sealIntact: d.sealIntact,
    storageDeclaration: d.storageDeclaration,
    hasLabelUpload: Boolean(d.labelBlobId),
    status: d.status,
    rejectionReason: d.rejectionReason,
    ngoPartnerName: d.ngoPartnerName,
    pickupAddress: d.pickupAddress,
    pickupWindow: d.pickupWindow,
    logisticsTaskId: d.logisticsTaskId,
    acknowledgementId: d.acknowledgementId,
    acknowledgementText: d.acknowledgementText,
    taxEligible: false as const,
    revision: d.revision,
    createdAt: d.createdAt.toISOString(),
  };
}

export async function createV4Donation(
  patientId: string,
  input: V4CreateDonationInput,
  idempotencyKey: string,
) {
  requireV4Flag("FLAG_V4_DONATIONS");
  const existing = await V4Donation.findOne({ patientId, idempotencyKey });
  if (existing) return { donation: toDonationDto(existing), replayed: true };

  let labelBlobId: string | null = null;
  if (input.labelContentBase64 && input.labelMimeType) {
    const clean = input.labelContentBase64.includes(",")
      ? input.labelContentBase64.slice(input.labelContentBase64.indexOf(",") + 1)
      : input.labelContentBase64;
    const buf = Buffer.from(clean, "base64");
    if (buf.length < MIN_PRESCRIPTION_BYTES || buf.length > MAX_PRESCRIPTION_BYTES) {
      throw new PortalError("VALIDATION_ERROR", "Label upload must be between 1 KB and 8 MB.");
    }
    const detected = detectPrescriptionMime(buf);
    if (
      !detected ||
      !(ALLOWED_PRESCRIPTION_MIME_TYPES as readonly string[]).includes(detected) ||
      detected !== input.labelMimeType
    ) {
      throw new PortalError("VALIDATION_ERROR", "Label upload content bytes do not match declared JPEG/PNG/PDF.");
    }
    const blob = await V3PrivateBlob.create({
      patientId,
      mimeType: detected as AllowedPrescriptionMimeType,
      sizeBytes: buf.length,
      sha256: createHash("sha256").update(buf).digest("hex"),
      data: buf,
    });
    labelBlobId = blob._id.toString();
  }

  const expiry = new Date(input.expiryDate);
  const expiredOrUnsealed = !input.sealIntact || expiry.getTime() <= Date.now();
  const rejectionReason = !input.sealIntact
    ? "Pack rejected & quarantined: manufacturer seal is broken/unsealed."
    : expiry.getTime() <= Date.now()
      ? "Pack rejected: expiry date has already passed."
      : null;

  const donation = await V4Donation.create({
    patientId,
    idempotencyKey,
    medicineName: input.medicineName,
    packDescription: input.packDescription,
    batchNumber: input.batchNumber,
    expiryDate: expiry,
    quantity: input.quantity,
    sealIntact: input.sealIntact,
    storageDeclaration: input.storageDeclaration,
    piiRemovedConfirmed: input.piiRemovedConfirmed,
    labelBlobId,
    status: expiredOrUnsealed ? "REJECTED" : "SCREENING",
    rejectionReason,
    taxEligible: false,
    revision: 1,
  });

  return { donation: toDonationDto(donation), replayed: false };
}

export async function listV4Donations(patientId: string) {
  const rows = await V4Donation.find({ patientId }).sort({ createdAt: -1 }).limit(30);
  return rows.map(toDonationDto);
}

export async function reviewDonationScreening(input: {
  patientId: string;
  donationId: string;
  decision: "APPROVED" | "REJECTED";
  reason?: string;
}) {
  const doc = await V4Donation.findOne({ _id: input.donationId, patientId: input.patientId });
  if (!doc) throw new PortalError("NOT_FOUND", "Donation not found.");
  doc.status = input.decision;
  doc.rejectionReason = input.decision === "REJECTED" ? (input.reason ?? "Rejected during screening.") : null;
  doc.revision += 1;
  await doc.save();
  return toDonationDto(doc);
}

export async function scheduleV4DonationPickup(
  patientId: string,
  donationId: string,
  input: V4ScheduleDonationPickupInput,
) {
  requireV4Flag("FLAG_V4_DONATIONS");
  if(await Work.exists({kind:"donation-reviews",source:donationId}))throw new PortalError("CONFLICT","Use the authorized community pickup command with the assigned NGO.");
  if (!mongoose.isValidObjectId(donationId)) throw new PortalError("NOT_FOUND", "Donation not found.");
  const doc = await V4Donation.findOne({ _id: donationId, patientId });
  if (!doc) throw new PortalError("NOT_FOUND", "Donation not found.");
  if (doc.revision !== input.expectedRevision) {
    throw new PortalError("VERSION_CONFLICT", "Donation changed; refresh before scheduling pickup.");
  }
  if (doc.status !== "APPROVED") {
    throw new PortalError(
      "STATE_TRANSITION_INVALID",
      `NGO pickup can only be scheduled after screening approval (current: ${doc.status}).`,
    );
  }

  const task = await V4LogisticsTask.create({
    taskType: "NGO_PICKUP",
    opaqueRef: `NGO-${Date.now()}-${randomUUID().slice(0, 6)}`,
    state: "OFFERED",
    revision: 1,
    partnerId: input.ngoPartnerName,
    zone: "211001",
    windowLabel: input.pickupWindow,
    packageCount: doc.quantity,
    sealedPackageId: `DON-${doc.batchNumber.slice(0, 12)}`,
    handlingCode: "SEALED_DONATION_PACK",
    pickupLabel: "Donor Pickup Point",
    destinationLabel: input.ngoPartnerName,
    pickupProofHash: createHash("sha256").update("3333").digest("hex"),
    handoverProofHash: createHash("sha256").update("4444").digest("hex"),
    proofExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });

  doc.status = "PICKUP_SCHEDULED";
  doc.ngoPartnerName = input.ngoPartnerName;
  doc.pickupAddress = input.pickupAddress;
  doc.pickupWindow = input.pickupWindow;
  doc.logisticsTaskId = task._id.toString();
  doc.revision += 1;
  await doc.save();
  return toDonationDto(doc);
}

/**
 * Idempotent NGO custody/acceptance callback. Repeating the callback key never duplicates
 * acknowledgements or creates any tax exemption certificate.
 */
export async function applyDonationNgoCallback(input: {
  patientId: string;
  donationId: string;
  callbackKey: string;
  stage: "PICKED_UP" | "QUARANTINE_CHECK" | "ACCEPTED" | "REJECTED";
  reason?: string;
}) {
  const doc = await V4Donation.findOne({ _id: input.donationId, patientId: input.patientId });
  if (!doc) throw new PortalError("NOT_FOUND", "Donation not found.");
  if (doc.ngoCallbackKeys.includes(input.callbackKey)) {
    return { donation: toDonationDto(doc), replayed: true };
  }

  doc.ngoCallbackKeys.push(input.callbackKey);
  doc.status = input.stage;
  if (input.stage === "REJECTED") {
    doc.rejectionReason = input.reason ?? "Failed quarantine verification at partner NGO.";
  } else if (input.stage === "ACCEPTED" && !doc.acknowledgementId) {
    doc.acknowledgementId = `NONTAX-${doc._id.toString().slice(-8).toUpperCase()}`;
    doc.acknowledgementText = `Non-Tax Medicine Donation Acknowledgement (${doc.acknowledgementId}): Received ${doc.quantity} × ${doc.packDescription} (${doc.medicineName}, Batch ${doc.batchNumber}) by ${doc.ngoPartnerName ?? "Verified NGO"}. This medicine gift is strictly ineligible for tax deduction certificates.`;
    doc.taxEligible = false;
  }
  doc.revision += 1;
  await doc.save();
  return { donation: toDonationDto(doc), replayed: false };
}
