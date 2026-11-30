/**
 * V2 Consumer API Client — `docs/v2/ROUTE-MAP.md` §4.1
 *
 * Pure behavioral client targeting `/api/v2/customer/*` without altering any frozen UI/UX
 * components. Uses in-memory access tokens only (`SHARED-BACKEND-CONTRACT.md` §2.1),
 * single-flight refresh via `POST /api/v2/customer/auth/refresh`, structured `V2ApiError`
 * envelopes (`shared/src/v2/errors.ts`), and `Idempotency-Key` headers on retriable mutations.
 */

import {
  API_PREFIX_BY_PORTAL,
  IDEMPOTENCY_HEADER,
  type ApiErrorCode,
  type ApiErrorDetail,
  type CancelOrderRequest,
  type CartValidateRequest,
  type CartValidateResponseDto,
  type CatalogSearchQuery,
  type CatalogSearchResponseDto,
  type ConfirmRerouteRequest,
  type ConsentPurpose,
  type ConsentRecord,
  type CreateMedicineTemplate,
  type CreateOrderRequest,
  type CreateReminder,
  type CustomerAddressDto,
  type CustomerOtpRequestedDto,
  type CustomerProfileDto,
  type CustomerSessionDto,
  type DdiCheckRequest,
  type DeliveryHandoverOtpDto,
  type ExpressEligibilityDto,
  type MedicineDetailDto,
  type MedicineTemplate,
  type MedicineTemplateListDto,
  type NearbyStoresRequest,
  type OrderDetailDto,
  type OrderListQuery,
  type OrderListResponseDto,
  type OrderTrackingDto,
  type PartialConsentRequest,
  type PaymentIntentRequest,
  type PaymentIntentResponseDto,
  type PaymentStatusDto,
  type PrescriptionStatusDto,
  type PrescriptionUploadRequest,
  type PrescriptionUploadResponseDto,
  type ReminderDto,
  type ReminderListDto,
  type ServiceableStoresResponseDto,
  type UpdateCustomerProfile,
  type UpdateMedicineTemplate,
  type UpdateReminder,
  type UpsertCustomerAddress,
  type UrgentOrderRequest,
} from "@amicure/shared";

export interface UpsertConsentInput {
  purpose: ConsentPurpose;
  granted: boolean;
  consentTextVersion: string;
}

export interface RegisterDeviceInput {
  token: string;
  platform: "web" | "android" | "ios";
}

const V2_CUSTOMER_BASE = API_PREFIX_BY_PORTAL.customer;

export class V2ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | "NETWORK_ERROR" | "UNKNOWN_ERROR";
  readonly details?: ApiErrorDetail[];
  readonly requestId?: string;

  constructor(input: {
    message: string;
    status: number;
    code: ApiErrorCode | "NETWORK_ERROR" | "UNKNOWN_ERROR";
    details?: ApiErrorDetail[];
    requestId?: string;
  }) {
    super(input.message);
    this.name = "V2ApiError";
    this.status = input.status;
    this.code = input.code;
    this.details = input.details;
    this.requestId = input.requestId;
  }
}

let inMemoryV2Token: string | null = null;

export const v2TokenStorage = {
  getToken: (): string | null => inMemoryV2Token,
  setToken: (token: string | null): void => {
    inMemoryV2Token = token;
  },
  clearToken: (): void => {
    inMemoryV2Token = null;
  },
};

let activeRefresh: Promise<string | null> | null = null;

async function readJsonSafe(response: Response): Promise<unknown> {
  if (response.status === 204 || response.status === 205) return null;
  const text = await response.text().catch(() => "");
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

async function refreshV2Token(): Promise<string | null> {
  if (activeRefresh) return activeRefresh;

  activeRefresh = (async () => {
    try {
      const response = await fetch(`${V2_CUSTOMER_BASE}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
      });
      if (!response.ok) {
        v2TokenStorage.clearToken();
        return null;
      }
      const body = (await readJsonSafe(response)) as CustomerSessionDto | null;
      const nextToken = body && typeof body.accessToken === "string" ? body.accessToken : null;
      v2TokenStorage.setToken(nextToken);
      return nextToken;
    } catch {
      v2TokenStorage.clearToken();
      return null;
    } finally {
      activeRefresh = null;
    }
  })();

  return activeRefresh;
}

interface V2RequestOptions extends RequestInit {
  skipAuth?: boolean;
  _retry?: boolean;
}

export async function v2Request<T>(path: string, options: V2RequestOptions = {}): Promise<T> {
  const { skipAuth, _retry, headers: customHeaders, ...fetchOptions } = options;
  const headers = new Headers(customHeaders ?? {});
  if (!headers.has("Content-Type") && !(fetchOptions.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  const token = v2TokenStorage.getToken();
  if (token && !skipAuth && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(`${V2_CUSTOMER_BASE}${path}`, {
      ...fetchOptions,
      headers,
      credentials: "include",
    });
  } catch {
    throw new V2ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: "Network error. Could not reach the Amicure V2 API.",
    });
  }

  if (response.status === 401 && !skipAuth && !_retry) {
    const refreshed = await refreshV2Token();
    if (refreshed) {
      const retryHeaders = new Headers(customHeaders ?? {});
      retryHeaders.set("Authorization", `Bearer ${refreshed}`);
      return v2Request<T>(path, {
        ...options,
        _retry: true,
        headers: retryHeaders,
      });
    }
  }

  const body = await readJsonSafe(response);

  if (!response.ok) {
    const errObj =
      body && typeof body === "object" && "error" in body
        ? ((body as { error?: Record<string, unknown> }).error ?? {})
        : {};
    throw new V2ApiError({
      status: response.status,
      code:
        typeof errObj.code === "string"
          ? (errObj.code as ApiErrorCode)
          : "UNKNOWN_ERROR",
      message:
        typeof errObj.message === "string"
          ? errObj.message
          : response.statusText || `HTTP error ${response.status}`,
      details: Array.isArray(errObj.details)
        ? (errObj.details as ApiErrorDetail[])
        : undefined,
      requestId: typeof errObj.requestId === "string" ? errObj.requestId : undefined,
    });
  }

  return (body ?? {}) as T;
}

function toQueryString(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) search.set(k, String(v));
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : "";
}

export const v2CustomerApi = {
  // ─── Auth ────────────────────────────────────────────────────────────────
  requestOtp(phone: string): Promise<CustomerOtpRequestedDto> {
    return v2Request<CustomerOtpRequestedDto>("/auth/request-otp", {
      method: "POST",
      skipAuth: true,
      body: JSON.stringify({ phone }),
    });
  },

  async verifyOtp(input: {
    phone: string;
    otp: string;
    returnTo?: string;
  }): Promise<CustomerSessionDto> {
    const session = await v2Request<CustomerSessionDto>("/auth/verify-otp", {
      method: "POST",
      skipAuth: true,
      body: JSON.stringify(input),
    });
    v2TokenStorage.setToken(session.accessToken);
    return session;
  },

  async refresh(): Promise<CustomerSessionDto> {
    const session = await v2Request<CustomerSessionDto>("/auth/refresh", {
      method: "POST",
      skipAuth: true,
    });
    v2TokenStorage.setToken(session.accessToken);
    return session;
  },

  async logout(): Promise<{ success: boolean }> {
    try {
      return await v2Request<{ success: boolean }>("/auth/logout", {
        method: "POST",
        skipAuth: true,
      });
    } finally {
      v2TokenStorage.clearToken();
    }
  },

  // ─── Profile & Addresses ─────────────────────────────────────────────────
  getProfile(): Promise<CustomerProfileDto> {
    return v2Request<CustomerProfileDto>("/me");
  },

  updateProfile(input: UpdateCustomerProfile): Promise<CustomerProfileDto> {
    return v2Request<CustomerProfileDto>("/me", {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  listAddresses(): Promise<{ data: CustomerAddressDto[] }> {
    return v2Request<{ data: CustomerAddressDto[] }>("/me/addresses");
  },

  createAddress(input: UpsertCustomerAddress): Promise<CustomerAddressDto> {
    return v2Request<CustomerAddressDto>("/me/addresses", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateAddress(id: string, input: UpsertCustomerAddress): Promise<CustomerAddressDto> {
    return v2Request<CustomerAddressDto>(`/me/addresses/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  deleteAddress(id: string): Promise<{ success: boolean }> {
    return v2Request<{ success: boolean }>(`/me/addresses/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  // ─── Catalog, Stores & Cart ──────────────────────────────────────────────
  searchMedicines(query: CatalogSearchQuery): Promise<CatalogSearchResponseDto> {
    return v2Request<CatalogSearchResponseDto>(
      `/medicines${toQueryString({
        q: query.q,
        rxOnly: query.rxOnly,
        cursor: query.cursor,
        limit: query.limit,
      })}`,
      { skipAuth: true },
    );
  },

  getMedicineDetail(id: string): Promise<MedicineDetailDto> {
    return v2Request<MedicineDetailDto>(`/medicines/${encodeURIComponent(id)}`, {
      skipAuth: true,
    });
  },

  findServiceableStores(input: NearbyStoresRequest): Promise<ServiceableStoresResponseDto> {
    return v2Request<ServiceableStoresResponseDto>(
      `/stores${toQueryString({
        lat: input.lat,
        lng: input.lng,
        radiusMeters: input.radiusMeters,
        items: JSON.stringify(input.items),
      })}`,
      { skipAuth: true },
    );
  },

  validateCart(input: CartValidateRequest): Promise<CartValidateResponseDto> {
    return v2Request<CartValidateResponseDto>("/cart/validate", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  // ─── Orders ──────────────────────────────────────────────────────────────
  createOrder(input: CreateOrderRequest, idempotencyKey: string): Promise<OrderDetailDto> {
    return v2Request<OrderDetailDto>("/orders", {
      method: "POST",
      headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      body: JSON.stringify(input),
    });
  },

  listOrders(query: OrderListQuery = {}): Promise<OrderListResponseDto> {
    return v2Request<OrderListResponseDto>(
      `/orders${toQueryString({
        state: query.state,
        cursor: query.cursor,
        limit: query.limit,
      })}`,
    );
  },

  getOrderDetail(id: string): Promise<OrderDetailDto> {
    return v2Request<OrderDetailDto>(`/orders/${encodeURIComponent(id)}`);
  },

  cancelOrder(id: string, input: CancelOrderRequest = {}): Promise<OrderDetailDto> {
    return v2Request<OrderDetailDto>(`/orders/${encodeURIComponent(id)}/cancel`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  confirmReroute(id: string, input: ConfirmRerouteRequest): Promise<OrderDetailDto> {
    return v2Request<OrderDetailDto>(`/orders/${encodeURIComponent(id)}/reroute/confirm`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  consentPartial(id: string, input: PartialConsentRequest): Promise<OrderDetailDto> {
    return v2Request<OrderDetailDto>(`/orders/${encodeURIComponent(id)}/partial-consent`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  // ─── Prescriptions & Payments ────────────────────────────────────────────
  uploadPrescription(input: PrescriptionUploadRequest): Promise<PrescriptionUploadResponseDto> {
    return v2Request<PrescriptionUploadResponseDto>("/prescriptions", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  getPrescriptionStatus(id: string): Promise<PrescriptionStatusDto> {
    return v2Request<PrescriptionStatusDto>(`/prescriptions/${encodeURIComponent(id)}`);
  },

  createPaymentIntent(
    input: PaymentIntentRequest,
    idempotencyKey: string,
  ): Promise<PaymentIntentResponseDto> {
    return v2Request<PaymentIntentResponseDto>("/payments/intent", {
      method: "POST",
      headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      body: JSON.stringify(input),
    });
  },

  getPaymentStatus(orderId: string): Promise<PaymentStatusDto> {
    return v2Request<PaymentStatusDto>(`/payments/${encodeURIComponent(orderId)}`);
  },

  // ─── Tracking, Express & Urgent ──────────────────────────────────────────
  getOrderTracking(orderId: string): Promise<OrderTrackingDto> {
    return v2Request<OrderTrackingDto>(`/orders/${encodeURIComponent(orderId)}/tracking`);
  },

  getDeliveryHandoverOtp(orderId: string): Promise<DeliveryHandoverOtpDto> {
    return v2Request<DeliveryHandoverOtpDto>(`/orders/${encodeURIComponent(orderId)}/delivery-otp`);
  },

  getExpressEligibility(pinCode: string): Promise<ExpressEligibilityDto> {
    return v2Request<ExpressEligibilityDto>(
      `/express/eligibility${toQueryString({ pinCode })}`,
    );
  },

  requestUrgent(orderId: string, input: UrgentOrderRequest): Promise<{ success: boolean }> {
    return v2Request<{ success: boolean }>(`/orders/${encodeURIComponent(orderId)}/urgent`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  // ─── Templates & DDI ─────────────────────────────────────────────────────
  listTemplates(): Promise<MedicineTemplateListDto> {
    return v2Request<MedicineTemplateListDto>("/templates");
  },

  createTemplate(input: CreateMedicineTemplate): Promise<MedicineTemplate> {
    return v2Request<MedicineTemplate>("/templates", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  getTemplate(id: string): Promise<MedicineTemplate> {
    return v2Request<MedicineTemplate>(`/templates/${encodeURIComponent(id)}`);
  },

  updateTemplate(id: string, input: UpdateMedicineTemplate): Promise<MedicineTemplate> {
    return v2Request<MedicineTemplate>(`/templates/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  deleteTemplate(id: string): Promise<{ success: boolean }> {
    return v2Request<{ success: boolean }>(`/templates/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  checkDdi(input: DdiCheckRequest): Promise<CartValidateResponseDto["ddi"]> {
    return v2Request<CartValidateResponseDto["ddi"]>("/ddi/check", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  // ─── Reminders, Consents & Devices ───────────────────────────────────────
  listReminders(): Promise<ReminderListDto> {
    return v2Request<ReminderListDto>("/reminders");
  },

  createReminder(input: CreateReminder): Promise<ReminderDto> {
    return v2Request<ReminderDto>("/reminders", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  getReminder(id: string): Promise<ReminderDto> {
    return v2Request<ReminderDto>(`/reminders/${encodeURIComponent(id)}`);
  },

  updateReminder(id: string, input: UpdateReminder): Promise<ReminderDto> {
    return v2Request<ReminderDto>(`/reminders/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  deleteReminder(id: string): Promise<{ success: boolean }> {
    return v2Request<{ success: boolean }>(`/reminders/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  listConsents(): Promise<{ data: ConsentRecord[] }> {
    return v2Request<{ data: ConsentRecord[] }>("/consents");
  },

  upsertConsent(input: UpsertConsentInput): Promise<ConsentRecord> {
    return v2Request<ConsentRecord>("/consents", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  registerDevice(input: RegisterDeviceInput): Promise<{ id: string; platform: string; active: boolean }> {
    return v2Request<{ id: string; platform: string; active: boolean }>("/devices", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
};
