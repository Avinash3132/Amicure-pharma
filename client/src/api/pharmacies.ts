/**
 * Pharmacies API Client (Phase 4: V1-301, V1-302, V1-303)
 */

import { apiClient } from "./client";

export interface Pharmacy {
  _id: string;
  name: string;
  licenceNo: string;
  location: {
    type: "Point";
    coordinates: [number, number]; // [lng, lat]
  };
  pinCode: string;
  status: "PENDING" | "APPROVED" | "SUSPENDED";
  serviceable: boolean;
  verifiedAt?: string;
  suspendedAt?: string;
  suspensionReason?: string;
  slotConfig: {
    standardSlotMinutes: number;
    maxConcurrentOrders: number;
  };
  documents?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface NearbyPharmacyItem extends Pharmacy {
  distanceKm: number;
  etaMinutes: number;
  etaSource: "google" | "haversine";
  medicinesStock?: Array<{
    medicineId: string;
    inStock: boolean;
    availableQty: number;
    price: number;
  }>;
  allMedicinesAvailable?: boolean;
  totalPrice?: number;
}

export interface PharmacyListResponse {
  data: Pharmacy[];
  meta: {
    total: number;
    page: number;
    totalPages: number;
  };
}

export interface PharmacyOnboardPayload {
  name: string;
  licenceNo: string;
  location: {
    type: "Point";
    coordinates: [number, number];
  };
  pinCode: string;
  slotConfig?: {
    standardSlotMinutes?: number;
    maxConcurrentOrders?: number;
  };
  documents?: string[];
}

export function getNearbyPharmacies(params: {
  lat: number;
  lng: number;
  radius?: number;
  medicineIds?: string[];
  pinCode?: string;
}): Promise<{ data: NearbyPharmacyItem[] }> {
  const query = new URLSearchParams();
  query.set("lat", String(params.lat));
  query.set("lng", String(params.lng));
  if (params.radius) query.set("radius", String(params.radius));
  if (params.pinCode) query.set("pinCode", params.pinCode);
  if (params.medicineIds && params.medicineIds.length > 0) {
    query.set("medicineIds", params.medicineIds.join(","));
  }

  return apiClient.get<{ data: NearbyPharmacyItem[] }>(
    `/api/v1/pharmacies/nearby?${query.toString()}`
  );
}

export function getPharmacies(params?: {
  status?: string;
  page?: number;
  limit?: number;
}): Promise<PharmacyListResponse> {
  const query = new URLSearchParams();
  if (params?.status) query.set("status", params.status);
  if (params?.page) query.set("page", String(params.page));
  if (params?.limit) query.set("limit", String(params.limit));

  const qs = query.toString();
  return apiClient.get<PharmacyListResponse>(`/api/v1/pharmacies${qs ? `?${qs}` : ""}`);
}

export function getPharmacyById(id: string): Promise<{ data: Pharmacy }> {
  return apiClient.get<{ data: Pharmacy }>(`/api/v1/pharmacies/${id}`);
}

export function onboardPharmacy(
  data: PharmacyOnboardPayload
): Promise<{ data: Pharmacy; message: string }> {
  return apiClient.post<{ data: Pharmacy; message: string }>("/api/v1/pharmacies", data);
}

export function verifyPharmacy(id: string): Promise<{ data: Pharmacy; message: string }> {
  return apiClient.patch<{ data: Pharmacy; message: string }>(`/api/v1/pharmacies/${id}/verify`);
}

export function suspendPharmacy(
  id: string,
  reason: string
): Promise<{ data: Pharmacy; message: string }> {
  return apiClient.patch<{ data: Pharmacy; message: string }>(`/api/v1/pharmacies/${id}/suspend`, {
    reason,
  });
}

export function createPharmacyStaff(
  pharmacyId: string,
  staff: { phone: string; name: string }
): Promise<{ data: any; message: string }> {
  return apiClient.post<{ data: any; message: string }>(
    `/api/v1/pharmacies/${pharmacyId}/staff`,
    staff
  );
}
