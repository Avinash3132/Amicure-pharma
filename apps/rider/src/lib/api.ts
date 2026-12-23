import { useAuthStore, type RiderProfile } from "../store/auth.store";

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function rawFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = useAuthStore.getState().accessToken;
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const res = await fetch(`/api/v2/rider${path}`, {
    ...init,
    headers,
    credentials: "include",
  });

  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    data?: T;
    error?: { code?: string; message?: string };
    code?: string;
    message?: string;
  };

  if (!res.ok) {
    const code = json.error?.code || json.code || "REQUEST_FAILED";
    const message = json.error?.message || json.message || "Request failed";
    throw new ApiError(res.status, code, message);
  }

  return (json.data ?? json) as T;
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  try {
    return await rawFetch<T>(path, init);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401 && !path.startsWith("/auth/")) {
      const refreshed = await refreshRiderSession();
      if (refreshed) {
        return rawFetch<T>(path, init);
      }
      useAuthStore.getState().clearSession();
    }
    throw err;
  }
}

export async function refreshRiderSession(): Promise<boolean> {
  try {
    const data = await rawFetch<{
      accessToken: string;
      rider: RiderProfile;
    }>("/auth/refresh", { method: "POST" });
    useAuthStore.getState().setSession(data.accessToken, data.rider);
    return true;
  } catch {
    useAuthStore.getState().clearSession();
    return false;
  }
}
