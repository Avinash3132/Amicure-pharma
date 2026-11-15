import { describe, it, expect, beforeEach } from "vitest";
import { useAuthStore } from "./auth.store";
import type { AuthUser } from "./auth.store";
import { tokenStorage } from "../api/client";

describe("Auth Store & Token Storage", () => {
  beforeEach(() => {
    useAuthStore.getState().clearAuth();
    tokenStorage.clearToken();
  });

  it("initializes with unauthenticated state", () => {
    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(false);
    expect(state.user).toBeNull();
    expect(state.accessToken).toBeNull();
  });

  it("updates state on setAuth", () => {
    const mockUser: AuthUser = {
      id: "user-001",
      phone: "+919876543210",
      role: "customer",
      name: "Test Customer",
    };
    const token = "mock-jwt-token";

    useAuthStore.getState().setAuth(mockUser, token);

    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(true);
    expect(state.user).toEqual(mockUser);
    expect(state.accessToken).toBe(token);
  });

  it("clears state on clearAuth", () => {
    const mockUser: AuthUser = {
      id: "user-002",
      phone: "+919876543211",
      role: "pharmacist",
    };
    useAuthStore.getState().setAuth(mockUser, "token-xyz");
    useAuthStore.getState().clearAuth();

    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(false);
    expect(state.user).toBeNull();
    expect(state.accessToken).toBeNull();
  });

  it("manages in-memory token correctly", () => {
    expect(tokenStorage.getToken()).toBeNull();
    tokenStorage.setToken("secure-in-memory-token");
    expect(tokenStorage.getToken()).toBe("secure-in-memory-token");
    tokenStorage.clearToken();
    expect(tokenStorage.getToken()).toBeNull();
  });
});
