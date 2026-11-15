/**
 * Admin, Audit, Notifications & Re-route API Client — Phase 9 (Sprint 8)
 */

import { apiClient } from "./client";

export interface PlatformKPIs {
  totalOrders: number;
  activeOrders: number;
  completedOrders: number;
  exceptionsCount: number;
  totalRevenue: number;
  totalPharmacies: number;
  verifiedPharmacies: number;
  pendingPharmacies: number;
  pendingPrescriptions: number;
}

export interface AdminOrderItem {
  medicineId: string;
  name: string;
  quantity: number;
  pricePerUnit: number;
  rxRequired: boolean;
  ddiCovered: boolean;
}

export interface AdminOrder {
  _id: string;
  customerId: string;
  pharmacyId: string;
  pharmacyName?: string;
  items: AdminOrderItem[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  paymentMethod: "razorpay" | "cod";
  status: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  exceptions: Array<"payment_mismatch" | "stuck_order" | "rejected_prescription">;
  exceptionDetails?: string;
  payment?: {
    _id: string;
    status: string;
    amount: number;
    method: string;
    razorpayPaymentId?: string;
    razorpayOrderId?: string;
  } | null;
  prescription?: {
    _id: string;
    status: string;
    reason?: string;
  } | null;
  statusHistory?: Array<{
    status: string;
    changedAt: string;
    changedBy?: string;
    reason?: string;
  }>;
}

export interface AdminOrdersResponse {
  data: AdminOrder[];
  meta: {
    total: number;
    page: number;
    limit: number;
  };
}

export interface AuditLogItem {
  _id: string;
  actorId: string;
  actorRole: "customer" | "pharmacy_staff" | "pharmacist" | "admin" | "system";
  action: string;
  entityType: string;
  entityId: string;
  details?: Record<string, any>;
  ipAddress?: string;
  userAgent?: string;
  createdAt: string;
}

export interface AuditLogsResponse {
  data: AuditLogItem[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface NotificationTemplateItem {
  id: string;
  dlt: {
    entityId: string;
    senderId: string;
    dltTemplateId: string;
    templateName: string;
  };
  smsPattern: string;
  whatsapp: {
    namespace: string;
    templateName: string;
    language: string;
    parameterCount: number;
    buttonType?: string;
    buttonUrl?: string;
  };
  whatsappBody: string;
}

export interface RerouteOptionItem {
  pharmacyId: string;
  pharmacyName: string;
  licenceNo: string;
  pinCode: string;
  fullStockMatch: boolean;
  availableItemsCount: number;
  totalItemsCount: number;
  recalculatedTotal: number;
  priceDifference: number;
  estimatedDeliveryWindow: string;
}

export interface RerouteOptionsResponse {
  data: {
    order: AdminOrder;
    currentPharmacy: {
      _id: string;
      name: string;
      licenceNo: string;
    };
    options: RerouteOptionItem[];
  };
}

// 1. Platform KPIs
export async function getAdminKPIs(): Promise<PlatformKPIs> {
  const res = await apiClient.get<{ data: PlatformKPIs }>("/api/v1/admin/kpis");
  return res.data;
}

// 2. Orders with Exception Filtering
export async function getAdminOrders(params?: {
  exceptionType?: string;
  status?: string;
  pharmacyId?: string;
  search?: string;
  page?: number;
  limit?: number;
}): Promise<AdminOrdersResponse> {
  const searchParams = new URLSearchParams();
  if (params?.exceptionType) searchParams.set("exceptionType", params.exceptionType);
  if (params?.status) searchParams.set("status", params.status);
  if (params?.pharmacyId) searchParams.set("pharmacyId", params.pharmacyId);
  if (params?.search) searchParams.set("search", params.search);
  if (params?.page) searchParams.set("page", String(params.page));
  if (params?.limit) searchParams.set("limit", String(params.limit));

  const queryStr = searchParams.toString();
  return apiClient.get<AdminOrdersResponse>(
    `/api/v1/admin/orders${queryStr ? `?${queryStr}` : ""}`
  );
}

// 3. Single Order Admin Detail
export async function getAdminOrderDetail(orderId: string): Promise<any> {
  const res = await apiClient.get<{ data: any }>(`/api/v1/admin/orders/${orderId}`);
  return res.data;
}

// 4. Resolve Order Exception
export async function resolveAdminException(
  orderId: string,
  payload: {
    action: "manual_refund" | "order_cancellation" | "contact_pharmacy" | "force_retry_webhook";
    notes: string;
  }
): Promise<{ data: any; message: string }> {
  return apiClient.post(`/api/v1/admin/orders/${orderId}/resolve`, payload);
}

// 5. Query Audit Logs
export async function getAuditLogs(params?: {
  actorId?: string;
  actorRole?: string;
  action?: string;
  entityType?: string;
  entityId?: string;
  fromDate?: string;
  toDate?: string;
  page?: number;
  limit?: number;
}): Promise<AuditLogsResponse> {
  const searchParams = new URLSearchParams();
  if (params?.actorId) searchParams.set("actorId", params.actorId);
  if (params?.actorRole) searchParams.set("actorRole", params.actorRole);
  if (params?.action) searchParams.set("action", params.action);
  if (params?.entityType) searchParams.set("entityType", params.entityType);
  if (params?.entityId) searchParams.set("entityId", params.entityId);
  if (params?.fromDate) searchParams.set("fromDate", params.fromDate);
  if (params?.toDate) searchParams.set("toDate", params.toDate);
  if (params?.page) searchParams.set("page", String(params.page));
  if (params?.limit) searchParams.set("limit", String(params.limit));

  const queryStr = searchParams.toString();
  return apiClient.get<AuditLogsResponse>(`/api/v1/audit${queryStr ? `?${queryStr}` : ""}`);
}

// 6. Notification Templates & Logs
export async function getNotificationTemplates(): Promise<NotificationTemplateItem[]> {
  const res = await apiClient.get<{ data: NotificationTemplateItem[] }>(
    "/api/v1/notifications/templates"
  );
  return res.data;
}

export async function getNotificationLogs(params?: {
  channel?: string;
  status?: string;
  page?: number;
  limit?: number;
}): Promise<{ data: any[]; meta: any }> {
  const searchParams = new URLSearchParams();
  if (params?.channel) searchParams.set("channel", params.channel);
  if (params?.status) searchParams.set("status", params.status);
  if (params?.page) searchParams.set("page", String(params.page));
  if (params?.limit) searchParams.set("limit", String(params.limit));

  const queryStr = searchParams.toString();
  return apiClient.get(`/api/v1/notifications/logs${queryStr ? `?${queryStr}` : ""}`);
}

// 7. Re-route Options & Confirm
export async function getRerouteOptions(orderId: string): Promise<RerouteOptionsResponse["data"]> {
  const res = await apiClient.get<RerouteOptionsResponse>(
    `/api/v1/orders/${orderId}/reroute-options`
  );
  return res.data;
}

export async function confirmReroute(
  orderId: string,
  payload: { targetPharmacyId: string; version: number }
): Promise<{ data: { order: AdminOrder }; message: string }> {
  return apiClient.post(`/api/v1/orders/${orderId}/reroute`, payload);
}
