import { create } from "zustand";

export type RiderStatus = "pending" | "approved" | "suspended";
export type RiderVehicleType = "TWO_WHEELER" | "BICYCLE";

export interface RiderProfile {
  id: string;
  phone: string;
  fullName: string | null;
  vehicleType: RiderVehicleType | null;
  vehicleNumber: string | null;
  zone: string;
  status: RiderStatus;
  suspensionReason: string | null;
  consentLocation: boolean;
  applicationSubmittedAt: string | null;
  documentsCount: number;
}

interface AuthState {
  accessToken: string | null;
  rider: RiderProfile | null;
  initialized: boolean;
  setSession: (accessToken: string, rider: RiderProfile) => void;
  setRider: (rider: RiderProfile) => void;
  clearSession: () => void;
  setInitialized: (initialized: boolean) => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  accessToken: null,
  rider: null,
  initialized: false,
  setSession: (accessToken, rider) => set({ accessToken, rider, initialized: true }),
  setRider: (rider) => set({ rider }),
  clearSession: () => set({ accessToken: null, rider: null, initialized: true }),
  setInitialized: (initialized) => set({ initialized }),
}));
