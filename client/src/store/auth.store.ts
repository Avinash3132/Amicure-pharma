/**
 * Auth Store — Zustand (V1-101)
 *
 * Manages authentication state:
 * - User identity and role
 * - In-memory access token (never persisted to localStorage)
 * - Theme preference
 *
 * Cart state is deliberately kept in a separate store so it survives auth refresh.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";

export type UserRole = "customer" | "pharmacy_staff" | "pharmacist" | "admin";

export interface AuthUser {
  id: string;
  phone: string;
  role: UserRole;
  name?: string;
  pharmacyId?: string; // Set for pharmacy_staff and pharmacist roles
  pharmacyScope?: "all" | string[]; // D6: pharmacist scope
}

interface AuthState {
  // User — persisted to localStorage (non-sensitive)
  user: AuthUser | null;
  isAuthenticated: boolean;

  // Access token — in-memory ONLY, never persisted
  accessToken: string | null;

  // Actions
  setAuth: (user: AuthUser, accessToken: string) => void;
  setAccessToken: (token: string) => void;
  clearAuth: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      isAuthenticated: false,
      accessToken: null,

      setAuth: (user, accessToken) => set({ user, isAuthenticated: true, accessToken }),

      setAccessToken: (token) => set({ accessToken: token }),

      clearAuth: () => set({ user: null, isAuthenticated: false, accessToken: null }),
    }),
    {
      name: "amicure_user",
      // Only persist non-sensitive fields — never the access token
      partialize: (state) => ({
        user: state.user,
        isAuthenticated: state.isAuthenticated,
        // accessToken is intentionally NOT persisted
      }),
    }
  )
);
