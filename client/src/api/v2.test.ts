import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDEMPOTENCY_HEADER } from "@amicure/shared";
import { V2ApiError, v2CustomerApi, v2TokenStorage } from "./v2";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("v2CustomerApi", () => {
  beforeEach(() => {
    v2TokenStorage.clearToken();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    v2TokenStorage.clearToken();
  });

  it("performs a single-flight refresh on 401 and retries queued calls once", async () => {
    v2TokenStorage.setToken("expired-token");
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/v2/customer/auth/refresh") {
        return jsonResponse(200, {
          accessToken: "fresh-token",
          expiresInSeconds: 900,
          returnTo: null,
          profile: {
            userId: "64b7f1c2a1d3e4f5a6b7c8d9",
            phoneMasked: "******3210",
            name: null,
            email: null,
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        });
      }
      const auth = new Headers(init?.headers).get("Authorization");
      if (auth === "Bearer fresh-token") {
        return jsonResponse(200, {
          userId: "64b7f1c2a1d3e4f5a6b7c8d9",
          phoneMasked: "******3210",
          name: "Asha",
          email: null,
          createdAt: "2026-01-01T00:00:00.000Z",
        });
      }
      return jsonResponse(401, {
        error: { code: "UNAUTHENTICATED", message: "Expired" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const [p1, p2] = await Promise.all([
      v2CustomerApi.getProfile(),
      v2CustomerApi.getProfile(),
    ]);

    expect(p1.name).toBe("Asha");
    expect(p2.name).toBe("Asha");
    expect(v2TokenStorage.getToken()).toBe("fresh-token");

    const refreshCalls = fetchMock.mock.calls.filter(
      ([u]) => String(u) === "/api/v2/customer/auth/refresh",
    );
    expect(refreshCalls).toHaveLength(1);
  });

  it("forwards Idempotency-Key on createOrder and parses V2ApiError envelopes", async () => {
    v2TokenStorage.setToken("valid-token");
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const idem = new Headers(init?.headers).get(IDEMPOTENCY_HEADER);
      expect(idem).toBe("idem-key-123456");
      return jsonResponse(409, {
        error: {
          code: "VERSION_CONFLICT",
          message: "Cart changed",
          details: [{ path: "cartVersion", message: "stale" }],
          requestId: "req-1",
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      v2CustomerApi.createOrder(
        {
          storeId: "64b7f1c2a1d3e4f5a6b7c801",
          addressId: "64b7f1c2a1d3e4f5a6b7c802",
          paymentMethod: "cod",
          cartVersion: 1,
          items: [{ medicineId: "64b7f1c2a1d3e4f5a6b7c803", quantity: 1 }],
        },
        "idem-key-123456",
      ),
    ).rejects.toMatchObject({
      name: "V2ApiError",
      status: 409,
      code: "VERSION_CONFLICT",
      requestId: "req-1",
    } satisfies Partial<V2ApiError>);
  });

  it("stores in-memory token on verifyOtp and clears it on logout", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/v2/customer/auth/verify-otp") {
        return jsonResponse(200, {
          accessToken: "mem-token-1",
          expiresInSeconds: 900,
          returnTo: "/checkout",
          profile: {
            userId: "64b7f1c2a1d3e4f5a6b7c8d9",
            phoneMasked: "******3210",
            name: null,
            email: null,
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        });
      }
      return jsonResponse(200, { success: true });
    });
    vi.stubGlobal("fetch", fetchMock);

    const session = await v2CustomerApi.verifyOtp({
      phone: "+919876543210",
      otp: "123456",
      returnTo: "/checkout",
    });
    expect(session.accessToken).toBe("mem-token-1");
    expect(v2TokenStorage.getToken()).toBe("mem-token-1");

    await v2CustomerApi.logout();
    expect(v2TokenStorage.getToken()).toBeNull();
  });
});
