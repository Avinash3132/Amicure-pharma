/**
 * Prescriptions API Client Tests (V1-501, V1-503, V1-504)
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  REJECTION_REASONS,
  uploadPrescription,
  getPrescriptionQueue,
  getPrescriptionReview,
  approvePrescription,
  rejectPrescription,
} from "./prescriptions";
import * as clientModule from "./client";

describe("Prescriptions API Client (V1-501, V1-503, V1-504)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("REJECTION_REASONS", () => {
    it("contains canonical reason codes per V1-504 specification", () => {
      const codes = REJECTION_REASONS.map((r) => r.code);
      expect(codes).toContain("illegible");
      expect(codes).toContain("expired");
      expect(codes).toContain("missing_info");
      expect(codes).toContain("wrong_medicine");
      expect(codes).toContain("no_rx_needed");
      expect(codes).toContain("suspicious");
    });
  });

  describe("uploadPrescription", () => {
    it("submits multipart form data to upload endpoint with orderId query param", async () => {
      const spy = vi.spyOn(clientModule, "apiRequest").mockResolvedValueOnce({
        data: {
          prescriptionId: "rx-123",
          status: "QUEUED",
          signedUrl: "http://storage/signed-url",
        },
      });

      const blob = new Blob(["fake-scan"], { type: "image/jpeg" });
      const result = await uploadPrescription(blob, "order-abc", "prescription.jpg");

      expect(spy).toHaveBeenCalledWith(
        "/api/v1/prescriptions/upload?orderId=order-abc",
        expect.objectContaining({
          method: "POST",
          body: expect.any(FormData),
        })
      );
      expect(result.prescriptionId).toBe("rx-123");
      expect(result.status).toBe("QUEUED");
    });
  });

  describe("getPrescriptionQueue", () => {
    it("requests queue with limit parameter", async () => {
      const mockQueue = [
        {
          _id: "rx-1",
          ageMinutes: 10,
          status: "QUEUED",
          createdAt: new Date().toISOString(),
        },
      ];

      const spy = vi.spyOn(clientModule, "apiRequest").mockResolvedValueOnce({
        data: mockQueue,
      });

      const res = await getPrescriptionQueue(25);
      expect(spy).toHaveBeenCalledWith(
        "/api/v1/prescriptions/queue?limit=25",
        expect.objectContaining({ method: "GET" })
      );
      expect(res).toEqual(mockQueue);
    });
  });

  describe("getPrescriptionReview", () => {
    it("fetches single prescription review payload", async () => {
      const mockPayload = {
        prescription: {
          _id: "rx-1",
          fileKey: "key-1",
          status: "REVIEWING",
        },
        signedUrl: "http://signed-url",
      };

      const spy = vi.spyOn(clientModule, "apiRequest").mockResolvedValueOnce({
        data: mockPayload,
      });

      const res = await getPrescriptionReview("rx-1");
      expect(spy).toHaveBeenCalledWith(
        "/api/v1/prescriptions/rx-1",
        expect.objectContaining({ method: "GET" })
      );
      expect(res).toEqual(mockPayload);
    });
  });

  describe("approvePrescription", () => {
    it("issues PATCH review call with approve action", async () => {
      const spy = vi.spyOn(clientModule, "apiRequest").mockResolvedValueOnce({
        data: {
          prescription: { _id: "rx-1", status: "APPROVED" },
          orderStatus: "PLACED",
        },
      });

      const res = await approvePrescription("rx-1", ["med-1", "med-2"]);
      expect(spy).toHaveBeenCalledWith(
        "/api/v1/prescriptions/rx-1/review?action=approve",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ confirmedItems: ["med-1", "med-2"] }),
        })
      );
      expect(res.orderStatus).toBe("PLACED");
    });
  });

  describe("rejectPrescription", () => {
    it("issues PATCH review call with reject action, reasonCode, and clinical note", async () => {
      const spy = vi.spyOn(clientModule, "apiRequest").mockResolvedValueOnce({
        data: {
          prescription: { _id: "rx-1", status: "REJECTED" },
          orderStatus: "REJECTED",
        },
      });

      const res = await rejectPrescription(
        "rx-1",
        "expired",
        "Prescription validity has expired per date on file"
      );
      expect(spy).toHaveBeenCalledWith(
        "/api/v1/prescriptions/rx-1/review?action=reject",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({
            reasonCode: "expired",
            note: "Prescription validity has expired per date on file",
          }),
        })
      );
      expect(res.orderStatus).toBe("REJECTED");
    });
  });
});
