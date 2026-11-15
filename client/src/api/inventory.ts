/**
 * Inventory API Client (Phase 4: V1-304, V1-305)
 */

import { apiClient } from "./client";

export interface InventoryItem {
  _id: string;
  pharmacyId: string;
  medicineId: string;
  medicine: {
    _id: string;
    name: string;
    genericName?: string;
    packSize?: string;
    mrp?: number;
    sellingPrice?: number;
    rxRequired: boolean;
    ddiCovered: boolean;
  };
  onHandQty: number;
  reservedQty: number;
  availableQty: number;
  price: number;
  lastVerifiedAt?: string;
  updatedAt: string;
}

export interface InventoryListResponse {
  data: InventoryItem[];
  meta: {
    total: number;
    pharmacyId: string | null;
  };
}

export function getInventory(params?: {
  search?: string;
  status?: "all" | "in_stock" | "low_stock" | "out_of_stock";
  pharmacyId?: string;
}): Promise<InventoryListResponse> {
  const query = new URLSearchParams();
  if (params?.search) query.set("search", params.search);
  if (params?.status) query.set("status", params.status);
  if (params?.pharmacyId) query.set("pharmacyId", params.pharmacyId);

  const qs = query.toString();
  return apiClient.get<InventoryListResponse>(
    `/api/v1/inventory${qs ? `?${qs}` : ""}`,
  );
}

export function updateInventoryItem(
  medicineId: string,
  data: { onHandQty?: number; price?: number },
  pharmacyId?: string,
): Promise<{ data: any; message: string }> {
  const query = pharmacyId
    ? `?pharmacyId=${encodeURIComponent(pharmacyId)}`
    : "";
  return apiClient.patch<{ data: any; message: string }>(
    `/api/v1/inventory/${medicineId}${query}`,
    data,
  );
}

export function verifyInventoryItem(
  medicineId: string,
  pharmacyId?: string,
): Promise<{ data: any; message: string }> {
  const query = pharmacyId
    ? `?pharmacyId=${encodeURIComponent(pharmacyId)}`
    : "";
  return apiClient.post<{ data: any; message: string }>(
    `/api/v1/inventory/${medicineId}/verify${query}`,
  );
}

export function addMedicineToInventory(data: {
  medicineId: string;
  onHandQty: number;
  price: number;
  pharmacyId?: string;
}): Promise<{ data: any; message: string }> {
  return apiClient.post<{ data: any; message: string }>(
    "/api/v1/inventory",
    data,
  );
}
