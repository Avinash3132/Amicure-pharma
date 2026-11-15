/**
 * Cart Store — Zustand (V1-101 & V1-401)
 *
 * Implements:
 * - Persistent cart in localStorage ('amicure_cart')
 * - Chosen pharmacy scoping
 * - Stock capped quantity stepper limits
 * - Live server validation sync before checkout & on load (POST /api/v1/cart/validate)
 * - Pairwise DDI alerts & stock conflicts state
 * - Survives token refresh failure (FR-AUTH-04)
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { apiRequest } from "@/api/client";

export interface CartItem {
  medicineId: string;
  name: string;
  genericName?: string;
  packSize?: string;
  price: number;
  mrp?: number;
  quantity: number;
  maxAvailable?: number;
  rxRequired: boolean;
  ddiCovered: boolean;
}

export interface CartPharmacy {
  id: string;
  name: string;
  pinCode?: string;
  distanceKm?: number;
  etaMinutes?: number;
}

export interface ServerValidationPricing {
  subtotal: number;
  deliveryFee: number;
  total: number;
}

export interface ServerValidationDdi {
  hasInteractions: boolean;
  hasSevere: boolean;
  interactions: Array<{
    medicineA: string;
    medicineB: string;
    medicineAName?: string;
    medicineBName?: string;
    severity: "mild" | "moderate" | "severe";
    note?: string;
  }>;
  uncoveredMedicines: Array<{ medicineId: string; name: string }>;
  unknownMedicines: string[];
  requiresPharmacistReview: boolean;
  disclaimer: string;
}

export interface StockConflict {
  medicineId: string;
  name: string;
  requestedQty: number;
  availableQty: number;
}

export interface ServerValidationResult {
  valid: boolean;
  pharmacy: {
    _id: string;
    name: string;
    pinCode: string;
    serviceable: boolean;
  };
  items: Array<{
    medicineId: string;
    name: string;
    genericName?: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
    availableQty: number;
    inStock: boolean;
    rxRequired: boolean;
    ddiCovered: boolean;
  }>;
  pricing: ServerValidationPricing;
  ddi: ServerValidationDdi;
  stockConflicts: StockConflict[];
  hasRx: boolean;
}

interface CartState {
  items: CartItem[];
  pharmacy: CartPharmacy | null;
  pharmacyId: string | null; // backwards-compatible convenience
  serverValidation: ServerValidationResult | null;
  isValidating: boolean;
  validationError: string | null;

  // Actions
  addItem: (item: CartItem, pharmacy?: CartPharmacy) => void;
  removeItem: (medicineId: string) => void;
  updateQuantity: (medicineId: string, quantity: number) => void;
  setPharmacy: (pharmacy: CartPharmacy | string) => void;
  clearCart: () => void;
  totalItems: () => number;
  totalPrice: () => number;
  hasRxItems: () => boolean;

  // Server validation
  validateWithServer: () => Promise<ServerValidationResult | null>;
  clearValidation: () => void;
}

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      items: [],
      pharmacy: null,
      pharmacyId: null,
      serverValidation: null,
      isValidating: false,
      validationError: null,

      addItem: (item, pharmacy) =>
        set((state) => {
          const isDifferentPharmacy = Boolean(
            pharmacy && state.pharmacy && pharmacy.id !== state.pharmacy.id
          );

          // If pharmacy changed, start fresh with empty items list for the new pharmacy
          const baseItems = isDifferentPharmacy ? [] : state.items;
          const updatedPharmacy = pharmacy || state.pharmacy;

          const existing = baseItems.find((i) => i.medicineId === item.medicineId);
          let newItems: CartItem[];
          if (existing) {
            const nextQty = existing.quantity + item.quantity;
            const cappedQty = item.maxAvailable ? Math.min(nextQty, item.maxAvailable) : nextQty;
            newItems = baseItems.map((i) =>
              i.medicineId === item.medicineId ? { ...i, ...item, quantity: cappedQty } : i
            );
          } else {
            newItems = [...baseItems, item];
          }

          return {
            items: newItems,
            pharmacy: updatedPharmacy,
            pharmacyId: updatedPharmacy ? updatedPharmacy.id : state.pharmacyId,
            serverValidation: null, // invalidate previous check
          };
        }),

      removeItem: (medicineId) =>
        set((state) => ({
          items: state.items.filter((i) => i.medicineId !== medicineId),
          serverValidation: null,
        })),

      updateQuantity: (medicineId, quantity) =>
        set((state) => {
          if (quantity <= 0) {
            return {
              items: state.items.filter((i) => i.medicineId !== medicineId),
              serverValidation: null,
            };
          }
          return {
            items: state.items.map((i) => {
              if (i.medicineId === medicineId) {
                const max = i.maxAvailable ?? Infinity;
                return { ...i, quantity: Math.min(quantity, max) };
              }
              return i;
            }),
            serverValidation: null,
          };
        }),

      setPharmacy: (pharmacy) =>
        set((state) => {
          if (typeof pharmacy === "string") {
            return {
              pharmacyId: pharmacy,
              pharmacy: state.pharmacy
                ? { ...state.pharmacy, id: pharmacy }
                : { id: pharmacy, name: "Selected Pharmacy" },
              serverValidation: null,
            };
          }
          return {
            pharmacy,
            pharmacyId: pharmacy.id,
            serverValidation: null,
          };
        }),

      clearCart: () =>
        set({
          items: [],
          pharmacy: null,
          pharmacyId: null,
          serverValidation: null,
          validationError: null,
        }),

      totalItems: () => get().items.reduce((sum, i) => sum + i.quantity, 0),

      totalPrice: () => get().items.reduce((sum, i) => sum + i.price * i.quantity, 0),

      hasRxItems: () => get().items.some((i) => i.rxRequired),

      validateWithServer: async () => {
        const { items, pharmacy, pharmacyId } = get();
        const activePharmId = pharmacy?.id || pharmacyId;

        if (!activePharmId || items.length === 0) {
          set({ serverValidation: null, isValidating: false });
          return null;
        }

        set({ isValidating: true, validationError: null });

        try {
          const res = await apiRequest<{ data: ServerValidationResult }>("/api/v1/cart/validate", {
            method: "POST",
            body: JSON.stringify({
              pharmacyId: activePharmId,
              items: items.map((i) => ({
                medicineId: i.medicineId,
                quantity: i.quantity,
              })),
            }),
          });

          // Sync validated available stock & prices back to items
          const validated = res.data;
          set((state) => ({
            serverValidation: validated,
            isValidating: false,
            items: state.items.map((cartItem) => {
              const matched = validated.items.find((v) => v.medicineId === cartItem.medicineId);
              if (matched) {
                return {
                  ...cartItem,
                  price: matched.unitPrice,
                  maxAvailable: matched.availableQty,
                  rxRequired: matched.rxRequired,
                  ddiCovered: matched.ddiCovered,
                };
              }
              return cartItem;
            }),
          }));

          return validated;
        } catch (err: unknown) {
          const msg =
            err instanceof Error
              ? err.message
              : "Failed to validate cart with server. Please try again.";
          set({ isValidating: false, validationError: msg });
          return null;
        }
      },

      clearValidation: () => set({ serverValidation: null, validationError: null }),
    }),
    {
      name: "amicure_cart",
      partialize: (state) => ({
        items: state.items,
        pharmacy: state.pharmacy,
        pharmacyId: state.pharmacyId,
      }),
    }
  )
);
