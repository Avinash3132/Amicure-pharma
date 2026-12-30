import type { PharmacyIdentity } from "@amicure/shared";
const prefix = "/api/v2/pharmacist";
let token: string | null = null;
let refreshFlight: Promise<PharmacyIdentity> | null = null;
let lastInteraction = Date.now();
let onExpired = () => {};
export function setExpiryHandler(handler: () => void) {
  onExpired = handler;
}
for (const event of ["pointerdown", "keydown"])
  window.addEventListener(
    event,
    () => {
      lastInteraction = Date.now();
    },
    { passive: true },
  );
export class ApiError extends Error {
  constructor(
    message: string,
    public code: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function api<T = any>(
  path: string,
  options: RequestInit = {},
  retry = true,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (Date.now() - lastInteraction < 30_000)
    headers.set("X-Pharmacy-Interaction", "1");
  const response = await fetch(prefix + path, {
    ...options,
    headers,
    credentials: "same-origin",
    cache: "no-store",
  });
  if (response.status === 401 && retry && !path.startsWith("/auth/")) {
    try {
      await refresh();
      // Reopen clinical mutations explicitly after a session refresh.
      if (!(path.startsWith("/clinical/v3/") && options.method === "POST"))
        return api<T>(path, options, false);
    } catch {
      token = null;
      onExpired();
    }
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(
      body?.error?.message ?? "The server could not complete this request.",
      body?.error?.code ?? "NETWORK_ERROR",
      response.status,
    );
  }
  return response.status === 204 ? (undefined as T) : response.json();
}
export async function refresh(): Promise<PharmacyIdentity> {
  if (!refreshFlight)
    refreshFlight = api("/auth/refresh", { method: "POST" }, false)
      .then((result) => {
        token = result.token;
        return result.account;
      })
      .finally(() => {
        refreshFlight = null;
      });
  return refreshFlight;
}
export async function verify(
  challengeId: string,
  code: string,
): Promise<PharmacyIdentity> {
  const result = await api("/auth/verify", {
    method: "POST",
    body: JSON.stringify({ challengeId, code }),
  });
  token = result.token;
  return result.account;
}
export async function logout() {
  try {
    await api("/auth/logout", { method: "POST" });
  } finally {
    token = null;
  }
}
export function command<T = any>(
  path: string,
  body: unknown,
  method = "POST",
  key = crypto.randomUUID(),
) {
  return api<T>(path, {
    method,
    body: JSON.stringify(body),
    headers: { "Idempotency-Key": key },
  });
}
