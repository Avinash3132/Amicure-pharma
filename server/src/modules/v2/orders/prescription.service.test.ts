/**
 * V2-C-04 exit evidence: the prescription upload gate.
 *
 * The declared MIME type is never trusted — the real type is derived from the magic bytes, so a
 * renamed file cannot enter the private store. Storage is a provider seam (blocker B3): when it
 * is unbound the upload fails loudly and nothing is recorded as uploaded.
 */

import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PortalError } from "@amicure/shared";

const mocks = vi.hoisted(() => ({
  putObject: vi.fn(),
  createSignedDownloadUrl: vi.fn(),
  storageConfigured: { value: true },
}));

const models = vi.hoisted(() => ({
  orderFindOne: vi.fn(),
  orderFindById: vi.fn(),
  orderFindOneAndUpdate: vi.fn(),
  prescriptionCreate: vi.fn(),
  prescriptionFindById: vi.fn(),
  prescriptionUpdateOne: vi.fn(),
}));

const orderService = vi.hoisted(() => ({
  rejectOrder: vi.fn(),
  releaseFromRxGate: vi.fn(),
}));

vi.mock("../../../providers", () => ({
  getStorageProvider: () => {
    if (!mocks.storageConfigured.value) {
      throw new PortalError("PROVIDER_NOT_CONFIGURED", "Object storage is not configured.");
    }
    return { putObject: mocks.putObject, createSignedDownloadUrl: mocks.createSignedDownloadUrl };
  },
}));

vi.mock("./models", () => ({
  V2Order: {
    findOne: models.orderFindOne,
    findById: models.orderFindById,
    findOneAndUpdate: models.orderFindOneAndUpdate,
  },
  V2Prescription: {
    create: models.prescriptionCreate,
    findById: models.prescriptionFindById,
    updateOne: models.prescriptionUpdateOne,
  },
}));

vi.mock("./order.service", () => orderService);
vi.mock("../../audit/service", () => ({ recordAudit: vi.fn() }));

import {
  applyReviewDecision,
  uploadPrescription,
} from "./prescription.service";

const CUSTOMER_ID = "64b7f1c2a1d3e4f5a6b7c8d9";
const ORDER_ID = "64b7f1c2a1d3e4f5a6b7c8e1";
const RXN_ID = new mongoose.Types.ObjectId("64b7f1c2a1d3e4f5a6b7c8e3");
const PHARMACIST_ID = "64b7f1c2a1d3e4f5a6b7c8f0";

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A buffer that starts with the PNG signature and is above the minimum size. */
function pngBase64(size = 2048): string {
  const buffer = Buffer.alloc(size);
  PNG_MAGIC.forEach((byte, index) => (buffer[index] = byte));
  return buffer.toString("base64");
}

function uploadInput(overrides: Record<string, unknown> = {}) {
  return {
    orderId: ORDER_ID,
    fileName: "prescription.png",
    declaredMimeType: "image/png",
    contentBase64: pngBase64(),
    ...overrides,
  };
}

function createdPrescription(overrides: Record<string, unknown> = {}) {
  return {
    _id: RXN_ID,
    orderId: new mongoose.Types.ObjectId(ORDER_ID),
    fileName: "prescription.png",
    mimeType: "image/png",
    sizeBytes: 2048,
    status: "PENDING_REVIEW",
    rejectionReason: null,
    rejectionNote: null,
    reviewedAt: null,
    uploadedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.storageConfigured.value = true;
  mocks.putObject.mockResolvedValue(undefined);
  mocks.createSignedDownloadUrl.mockResolvedValue("https://storage.example/signed");
  models.orderFindOne.mockResolvedValue({
    _id: new mongoose.Types.ObjectId(ORDER_ID),
    version: 3,
    state: "PENDING_PRESCRIPTION",
    requiresPrescription: true,
  });
  models.prescriptionCreate.mockImplementation(async (data: Record<string, unknown>) =>
    createdPrescription(data),
  );
  models.orderFindOneAndUpdate.mockResolvedValue({});
});

describe("uploadPrescription — the Rx-bypass gate", () => {
  it("accepts a real PNG and stores it under its detected type", async () => {
    const result = await uploadPrescription(CUSTOMER_ID, uploadInput() as never, "req-1");

    expect(result.status).toBe("PENDING_REVIEW");
    expect(mocks.putObject).toHaveBeenCalledWith(
      expect.objectContaining({ contentType: "image/png" }),
    );
  });

  it("rejects content that does not match its declared type", async () => {
    // A renamed executable: declared image/png, but no PNG magic bytes.
    const notAnImage = Buffer.alloc(2048).toString("base64");

    await expect(
      uploadPrescription(CUSTOMER_ID, uploadInput({ contentBase64: notAnImage }) as never, "req-1"),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    expect(mocks.putObject).not.toHaveBeenCalled();
    expect(models.prescriptionCreate).not.toHaveBeenCalled();
  });

  it("rejects a PNG renamed as a PDF", async () => {
    await expect(
      uploadPrescription(
        CUSTOMER_ID,
        uploadInput({ declaredMimeType: "application/pdf", fileName: "rx.pdf" }) as never,
        "req-1",
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    expect(mocks.putObject).not.toHaveBeenCalled();
  });

  it("rejects a file below the minimum size", async () => {
    const tiny = Buffer.from(PNG_MAGIC).toString("base64");

    await expect(
      uploadPrescription(CUSTOMER_ID, uploadInput({ contentBase64: tiny }) as never, "req-1"),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("fails loudly when storage is unbound and records nothing", async () => {
    mocks.storageConfigured.value = false;

    await expect(
      uploadPrescription(CUSTOMER_ID, uploadInput() as never, "req-1"),
    ).rejects.toMatchObject({ code: "PROVIDER_NOT_CONFIGURED" });

    expect(models.prescriptionCreate).not.toHaveBeenCalled();
  });

  it("refuses an order the customer does not own", async () => {
    models.orderFindOne.mockResolvedValue(null);

    await expect(
      uploadPrescription(CUSTOMER_ID, uploadInput() as never, "req-1"),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("refuses an order that is not waiting for a prescription", async () => {
    models.orderFindOne.mockResolvedValue({
      _id: new mongoose.Types.ObjectId(ORDER_ID),
      version: 3,
      state: "PLACED",
      requiresPrescription: true,
    });

    await expect(
      uploadPrescription(CUSTOMER_ID, uploadInput() as never, "req-1"),
    ).rejects.toMatchObject({ code: "STATE_TRANSITION_INVALID" });
  });
});

describe("applyReviewDecision — the consumer half of the contract", () => {
  beforeEach(() => {
    models.prescriptionFindById.mockResolvedValue(createdPrescription());
    models.orderFindById.mockResolvedValue({
      _id: new mongoose.Types.ObjectId(ORDER_ID),
      version: 3,
      state: "PENDING_PRESCRIPTION",
      customerId: new mongoose.Types.ObjectId(CUSTOMER_ID),
    });
    models.prescriptionUpdateOne.mockResolvedValue({ modifiedCount: 1 });
  });

  it("refuses a rejection without a canonical reason", async () => {
    await expect(
      applyReviewDecision(
        {
          prescriptionId: RXN_ID.toString(),
          decision: "reject",
          pharmacistId: PHARMACIST_ID,
          reviewedAt: "2026-01-01T00:00:00.000Z",
          orderVersion: 3,
        } as never,
        "req-1",
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("refuses a decision made against a stale order version", async () => {
    await expect(
      applyReviewDecision(
        {
          prescriptionId: RXN_ID.toString(),
          decision: "approve",
          pharmacistId: PHARMACIST_ID,
          reviewedAt: "2026-01-01T00:00:00.000Z",
          orderVersion: 2,
        } as never,
        "req-1",
      ),
    ).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
  });

  it("releases the Rx gate on approval", async () => {
    await applyReviewDecision(
      {
        prescriptionId: RXN_ID.toString(),
        decision: "approve",
        pharmacistId: PHARMACIST_ID,
        reviewedAt: "2026-01-01T00:00:00.000Z",
        orderVersion: 3,
      } as never,
      "req-1",
    );

    expect(models.prescriptionUpdateOne).toHaveBeenCalledWith(
      { _id: RXN_ID },
      expect.objectContaining({ $set: expect.objectContaining({ status: "APPROVED" }) }),
    );
    expect(orderService.releaseFromRxGate).toHaveBeenCalled();
  });

  it("rejects the order when a prescription is turned down", async () => {
    await applyReviewDecision(
      {
        prescriptionId: RXN_ID.toString(),
        decision: "reject",
        pharmacistId: PHARMACIST_ID,
        reviewedAt: "2026-01-01T00:00:00.000Z",
        orderVersion: 3,
        reason: "ILLEGIBLE",
      } as never,
      "req-1",
    );

    expect(orderService.rejectOrder).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining("ILLEGIBLE"),
      "req-1",
    );
  });

  it("refuses a decision on a prescription that was already reviewed", async () => {
    models.prescriptionFindById.mockResolvedValue(createdPrescription({ status: "APPROVED" }));

    await expect(
      applyReviewDecision(
        {
          prescriptionId: RXN_ID.toString(),
          decision: "approve",
          pharmacistId: PHARMACIST_ID,
          reviewedAt: "2026-01-01T00:00:00.000Z",
          orderVersion: 3,
        } as never,
        "req-1",
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});
