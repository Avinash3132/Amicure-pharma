/**
 * Medicines API client (V1-203, V1-204, V1-205)
 *
 * Wraps all /api/v1/medicines endpoints with typed responses.
 */

import { apiClient } from "./client";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface Medicine {
  _id: string;
  name: string;
  genericName?: string;
  composition?: string[];
  manufacturer?: string;
  packSize?: string;
  mrp?: number;
  sellingPrice?: number;
  rxRequired: boolean;
  ddiCovered: boolean;
  status: "active" | "retired";
  isTestData: boolean;
  imageUrl?: string;
  imageAlt?: string;
  imageAttribution?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MedicineSearchResponse {
  data: Medicine[];
  meta: {
    nextCursor: string | null;
    hasMore: boolean;
    total?: number;
  };
}

export interface MedicineDetailResponse {
  data: Medicine;
}

export interface ImportResult {
  imported: number;
  skipped: number;
  errors: { row: number; field: string; message: string }[];
}

// ─── API calls ────────────────────────────────────────────────────────────────

export interface SearchMedicinesParams {
  q?: string;
  cursor?: string;
  limit?: number;
  rxRequired?: boolean;
}

export function searchMedicines(params: SearchMedicinesParams): Promise<MedicineSearchResponse> {
  const query = new URLSearchParams();
  if (params.q) query.set("q", params.q);
  if (params.cursor) query.set("cursor", params.cursor);
  if (params.limit) query.set("limit", String(params.limit));
  if (params.rxRequired !== undefined) query.set("rxRequired", String(params.rxRequired));

  const qs = query.toString();
  return apiClient.get<MedicineSearchResponse>(`/api/v1/medicines${qs ? `?${qs}` : ""}`);
}

export function getMedicineById(id: string): Promise<MedicineDetailResponse> {
  return apiClient.get<MedicineDetailResponse>(`/api/v1/medicines/${id}`);
}

// Admin
export function createMedicine(data: Partial<Medicine>): Promise<MedicineDetailResponse> {
  return apiClient.post<MedicineDetailResponse>("/api/v1/medicines", data);
}

export function updateMedicine(
  id: string,
  data: Partial<Medicine>
): Promise<MedicineDetailResponse> {
  return apiClient.patch<MedicineDetailResponse>(`/api/v1/medicines/${id}`, data);
}

export function retireMedicine(id: string): Promise<MedicineDetailResponse> {
  return apiClient.delete<MedicineDetailResponse>(`/api/v1/medicines/${id}/retire`);
}

export function importMedicinesFromCsv(
  rows: Record<string, string>[]
): Promise<{ data: ImportResult }> {
  return apiClient.post<{ data: ImportResult }>("/api/v1/medicines/import", { rows });
}
