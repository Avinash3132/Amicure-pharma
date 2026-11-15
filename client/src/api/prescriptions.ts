/**
 * Prescriptions API Client — V1-501, V1-503, V1-504
 *
 * Wraps /api/v1/prescriptions endpoints for customer upload and pharmacist review.
 */

import { apiRequest } from "./client";

export interface PrescriptionQueueItem {
  _id: string;
  customerName?: string;
  customerPhone?: string;
  ageMinutes: number;
  status: "QUEUED" | "REVIEWING" | "APPROVED" | "REJECTED";
  reviewerId?: string;
  createdAt: string;
  pharmacyId?: string;
  orderId?: string;
  orderTotal?: number;
}

export interface PrescriptionDetail {
  _id: string;
  customerId: string;
  orderId?: string;
  fileKey: string;
  status: "QUEUED" | "REVIEWING" | "APPROVED" | "REJECTED";
  reviewerId?: string;
  reason?: string;
  reviewedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PrescriptionReviewData {
  prescription: PrescriptionDetail;
  signedUrl: string;
  order?: {
    _id: string;
    total: number;
    subtotal: number;
    deliveryFee: number;
    status: string;
    paymentMethod: string;
    items: Array<{
      medicineId: string;
      name: string;
      quantity: number;
      pricePerUnit: number;
      rxRequired?: boolean;
      ddiCovered?: boolean;
    }>;
    pharmacyId?: {
      _id: string;
      name: string;
      licenceNo: string;
      pinCode: string;
    };
    customerName?: string;
    customerPhone?: string;
  };
  ddiCheck?: {
    hasSevere: boolean;
    hasUncovered: boolean;
    requiresPharmacistReview: boolean;
    pairs: Array<{
      medicineA: string;
      medicineB: string;
      medicineAName?: string;
      medicineBName?: string;
      severity: "mild" | "moderate" | "severe";
      note?: string;
    }>;
  };
}

export interface UploadPrescriptionResponse {
  prescriptionId: string;
  status: string;
  signedUrl: string;
}

export const REJECTION_REASONS = [
  { code: "illegible", label: "Image is unreadable or too blurry" },
  { code: "expired", label: "Prescription has expired" },
  { code: "missing_info", label: "Missing required details (doctor name, date, stamp)" },
  { code: "wrong_medicine", label: "Does not match ordered medicines" },
  { code: "no_rx_needed", label: "None of the ordered items require a prescription" },
  { code: "suspicious", label: "Prescription appears tampered or suspicious" },
] as const;

/**
 * Upload prescription document (JPEG, PNG, PDF; max 10MB).
 */
export async function uploadPrescription(
  file: File | Blob,
  orderId?: string,
  fileName?: string
): Promise<UploadPrescriptionResponse> {
  const formData = new FormData();
  formData.append(
    "prescription",
    file,
    fileName || (file instanceof File ? file.name : "prescription.jpg")
  );

  const query = orderId ? `?orderId=${encodeURIComponent(orderId)}` : "";
  const res = await apiRequest<{ data: UploadPrescriptionResponse }>(
    `/api/v1/prescriptions/upload${query}`,
    {
      method: "POST",
      body: formData,
    }
  );

  return res.data;
}

/**
 * Get active queue of prescriptions for pharmacist review.
 */
export async function getPrescriptionQueue(limit: number = 50): Promise<PrescriptionQueueItem[]> {
  const res = await apiRequest<{ data: PrescriptionQueueItem[] }>(
    `/api/v1/prescriptions/queue?limit=${limit}`,
    {
      method: "GET",
    }
  );

  return res.data;
}

/**
 * Get prescription details and claim for review.
 */
export async function getPrescriptionReview(id: string): Promise<PrescriptionReviewData> {
  const res = await apiRequest<{ data: PrescriptionReviewData }>(`/api/v1/prescriptions/${id}`, {
    method: "GET",
  });

  return res.data;
}

/**
 * Approve prescription review.
 */
export async function approvePrescription(
  id: string,
  confirmedItems?: string[]
): Promise<{ prescription: PrescriptionDetail; orderStatus: string }> {
  const res = await apiRequest<{ data: { prescription: PrescriptionDetail; orderStatus: string } }>(
    `/api/v1/prescriptions/${id}/review?action=approve`,
    {
      method: "PATCH",
      body: JSON.stringify({ confirmedItems }),
    }
  );

  return res.data;
}

/**
 * Reject prescription review with reason code and note.
 */
export async function rejectPrescription(
  id: string,
  reasonCode: string,
  note: string
): Promise<{ prescription: PrescriptionDetail; orderStatus: string }> {
  const res = await apiRequest<{ data: { prescription: PrescriptionDetail; orderStatus: string } }>(
    `/api/v1/prescriptions/${id}/review?action=reject`,
    {
      method: "PATCH",
      body: JSON.stringify({ reasonCode, note }),
    }
  );

  return res.data;
}
