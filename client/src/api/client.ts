/**
 * Frontend HTTP Client with In-Memory Access Token & 401 Automatic Refresh Queue
 *
 * Implements documented Amicure Pharma 401 client behavior:
 * - In-memory access token storage
 * - On 401 response: pause in-flight requests
 * - Perform exactly ONE refresh attempt via POST /api/v1/auth/refresh
 * - Retry queued requests once with new token
 * - If refresh fails: clear auth state, preserve cart state, redirect to /login
 * - Avoid infinite loops via _retry flag
 */

interface RequestOptions extends RequestInit {
  _retry?: boolean;
  skipAuth?: boolean;
}

/** Error enriched with the HTTP status and the parsed response body. */
export interface ApiError extends Error {
  status?: number;
  data?: unknown;
}

/**
 * Safely reads a response body.
 *
 * Returns parsed JSON, the raw text for non-JSON payloads, or `null` for empty
 * bodies (204/205, dead proxies, aborted requests). Never throws — this is what
 * prevents the "Unexpected end of JSON input" crash when the API returns
 * nothing at all.
 */
async function readResponseBody(response: Response): Promise<unknown> {
  if (response.status === 204 || response.status === 205) return null;

  const text = await response.text().catch(() => "");
  if (!text) return null;

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/** Pulls a human-readable message out of an arbitrary (possibly nested) body. */
function extractErrorMessage(body: unknown): string | null {
  if (typeof body === "string") {
    const trimmed = body.trim();
    // Ignore HTML payloads (e.g. dev-server / proxy error pages)
    if (trimmed && !trimmed.startsWith("<")) return trimmed.slice(0, 240);
    return null;
  }

  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    const candidate = record.error ?? record.message;

    if (typeof candidate === "string" && candidate.trim()) return candidate;

    if (candidate && typeof candidate === "object") {
      const nested = (candidate as Record<string, unknown>).message;
      if (typeof nested === "string" && nested.trim()) return nested;
    }
  }

  return null;
}

// In-memory access token storage
let inMemoryAccessToken: string | null = null;

export const tokenStorage = {
  getToken: (): string | null => inMemoryAccessToken,
  setToken: (token: string | null): void => {
    inMemoryAccessToken = token;
  },
  clearToken: (): void => {
    inMemoryAccessToken = null;
  },
};

// Mutex / Queue for in-flight requests during token refresh
let isRefreshing = false;
let refreshPromise: Promise<string | null> | null = null;

async function performRefresh(): Promise<string | null> {
  try {
    const response = await fetch("/api/v1/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include", // Includes httpOnly refreshToken cookie
    });

    if (!response.ok) {
      throw new Error(`Refresh failed with status ${response.status}`);
    }

    const body = await readResponseBody(response);
    const data =
      body && typeof body === "object" ? (body as Record<string, unknown>) : null;
    const accessToken = data && typeof data.accessToken === "string" ? data.accessToken : null;

    if (accessToken) {
      tokenStorage.setToken(accessToken);
      return accessToken;
    }
    return null;
  } catch (error) {
    tokenStorage.clearToken();

    // PRESERVE CART STATE in localStorage:
    // We intentionally do NOT clear 'amicure_cart' or 'cart' keys from storage.

    // Clear any user session markers (except cart)
    if (typeof window !== "undefined" && window.localStorage) {
      localStorage.removeItem("amicure_user");
    }

    // Redirect to login if in browser runtime
    if (typeof window !== "undefined" && window.location) {
      if (!window.location.pathname.startsWith("/login")) {
        window.location.href = "/login";
      }
    }

    return null;
  } finally {
    isRefreshing = false;
    refreshPromise = null;
  }
}

/**
 * Universal API Request Method with resilient 401 refresh handling.
 */
export async function apiRequest<T = any>(
  endpoint: string,
  options: RequestOptions = {}
): Promise<T> {
  const { _retry, skipAuth, headers: customHeaders, ...fetchOptions } = options;

  const headers = new Headers(customHeaders || {});
  if (!(fetchOptions.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  // Attach in-memory token
  const currentToken = tokenStorage.getToken();
  if (currentToken && !skipAuth && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${currentToken}`);
  }

  let response: Response;
  try {
    response = await fetch(endpoint, {
      ...fetchOptions,
      headers,
      credentials: "include",
    });
  } catch {
    const networkError: ApiError = new Error(
      "Network error. Could not reach the Amicure API."
    );
    throw networkError;
  }

  // Handle 401 Unauthorized
  if (response.status === 401 && !_retry && !skipAuth) {
    if (!isRefreshing) {
      isRefreshing = true;
      refreshPromise = performRefresh();
    }

    // Wait for the single active refresh attempt
    const newAccessToken = await refreshPromise;

    if (newAccessToken) {
      // Retry original request exactly ONCE with new token
      return apiRequest<T>(endpoint, {
        ...options,
        _retry: true,
        headers: {
          ...customHeaders,
          Authorization: `Bearer ${newAccessToken}`,
        },
      });
    }

    // If refresh failed, throw 401 error
    throw new Error("Session expired. Please log in again.");
  }

  const body = await readResponseBody(response);

  if (!response.ok) {
    const message =
      extractErrorMessage(body) ??
      (response.status >= 500
        ? "The Amicure API is unavailable right now. Please try again shortly."
        : response.statusText || `HTTP error ${response.status}`);

    const error = new Error(message) as ApiError;
    error.status = response.status;
    error.data = body;
    throw error;
  }

  // Empty success body (204, or a proxy that swallowed the payload)
  if (body === null) return {} as T;

  return body as T;
}

export const apiClient = {
  get: <T = any>(url: string, options?: RequestOptions) =>
    apiRequest<T>(url, { ...options, method: "GET" }),
  post: <T = any>(url: string, body?: any, options?: RequestOptions) =>
    apiRequest<T>(url, { ...options, method: "POST", body: JSON.stringify(body) }),
  put: <T = any>(url: string, body?: any, options?: RequestOptions) =>
    apiRequest<T>(url, { ...options, method: "PUT", body: JSON.stringify(body) }),
  patch: <T = any>(url: string, body?: any, options?: RequestOptions) =>
    apiRequest<T>(url, { ...options, method: "PATCH", body: JSON.stringify(body) }),
  delete: <T = any>(url: string, options?: RequestOptions) =>
    apiRequest<T>(url, { ...options, method: "DELETE" }),
};
