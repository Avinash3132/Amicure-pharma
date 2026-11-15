/**
 * Cart Store Tests — V1-401
 */

import { describe, it, expect, beforeEach } from "vitest";
import { useCartStore } from "./cart.store";

describe("Cart Store — Zustand State & Stock Capping (V1-401)", () => {
  beforeEach(() => {
    useCartStore.getState().clearCart();
  });

  it("1. Starts with an empty cart", () => {
    const state = useCartStore.getState();
    expect(state.items).toEqual([]);
    expect(state.pharmacy).toBeNull();
    expect(state.totalItems()).toBe(0);
    expect(state.totalPrice()).toBe(0);
  });

  it("2. Adds items to cart and computes totals", () => {
    useCartStore.getState().addItem({
      medicineId: "med-1",
      name: "Paracetamol 500mg",
      price: 30,
      quantity: 2,
      rxRequired: false,
      ddiCovered: true,
    });

    const state = useCartStore.getState();
    expect(state.items).toHaveLength(1);
    expect(state.totalItems()).toBe(2);
    expect(state.totalPrice()).toBe(60);
    expect(state.hasRxItems()).toBe(false);
  });

  it("3. Caps added quantity when item exceeds maxAvailable stock", () => {
    // First add with maxAvailable = 5
    useCartStore.getState().addItem({
      medicineId: "med-limited",
      name: "Rare Medicine",
      price: 100,
      quantity: 3,
      maxAvailable: 5,
      rxRequired: false,
      ddiCovered: true,
    });

    // Try adding 4 more (would total 7 > 5)
    useCartStore.getState().addItem({
      medicineId: "med-limited",
      name: "Rare Medicine",
      price: 100,
      quantity: 4,
      maxAvailable: 5,
      rxRequired: false,
      ddiCovered: true,
    });

    const state = useCartStore.getState();
    expect(state.items[0].quantity).toBe(5); // Capped at maxAvailable
  });

  it("4. Updates item quantity and caps at stock limit", () => {
    useCartStore.getState().addItem({
      medicineId: "med-1",
      name: "Paracetamol",
      price: 25,
      quantity: 1,
      maxAvailable: 4,
      rxRequired: false,
      ddiCovered: true,
    });

    // Valid update
    useCartStore.getState().updateQuantity("med-1", 3);
    expect(useCartStore.getState().items[0].quantity).toBe(3);

    // Update exceeding maxAvailable
    useCartStore.getState().updateQuantity("med-1", 10);
    expect(useCartStore.getState().items[0].quantity).toBe(4);

    // Update to 0 removes item
    useCartStore.getState().updateQuantity("med-1", 0);
    expect(useCartStore.getState().items).toHaveLength(0);
  });

  it("5. Removes item from cart", () => {
    useCartStore.getState().addItem({
      medicineId: "med-1",
      name: "Paracetamol",
      price: 20,
      quantity: 1,
      rxRequired: false,
      ddiCovered: true,
    });

    useCartStore.getState().removeItem("med-1");
    expect(useCartStore.getState().items).toHaveLength(0);
  });

  it("6. Associates pharmacy and tracks rxRequired flag", () => {
    useCartStore.getState().addItem(
      {
        medicineId: "rx-1",
        name: "Amoxicillin 500mg",
        price: 90,
        quantity: 1,
        rxRequired: true,
        ddiCovered: true,
      },
      {
        id: "pharm-mumbai-1",
        name: "Apollo Pharmacy Prayagraj",
        distanceKm: 1.8,
        etaMinutes: 30,
        pinCode: "211001",
      }
    );

    const state = useCartStore.getState();
    expect(state.pharmacy?.id).toBe("pharm-mumbai-1");
    expect(state.pharmacy?.name).toBe("Apollo Pharmacy Prayagraj");
    expect(state.hasRxItems()).toBe(true);
  });

  it("7. Clears entire cart and pharmacy selection", () => {
    useCartStore.getState().addItem({
      medicineId: "med-1",
      name: "Crocin",
      price: 20,
      quantity: 2,
      rxRequired: false,
      ddiCovered: true,
    });

    useCartStore.getState().clearCart();
    const state = useCartStore.getState();
    expect(state.items).toHaveLength(0);
    expect(state.pharmacy).toBeNull();
  });

  it("8. Scopes cart to a single pharmacy: replacing pharmacy clears previous items", () => {
    // Add item from Pharmacy A
    useCartStore.getState().addItem(
      {
        medicineId: "med-1",
        name: "Crocin",
        price: 20,
        quantity: 2,
        rxRequired: false,
        ddiCovered: true,
      },
      {
        id: "pharm-a",
        name: "Pharmacy A",
        distanceKm: 1.2,
        etaMinutes: 25,
        pinCode: "211001",
      }
    );

    expect(useCartStore.getState().items).toHaveLength(1);
    expect(useCartStore.getState().pharmacy?.id).toBe("pharm-a");

    // Add item from Pharmacy B -> should reset items to prevent cross-pharmacy mixing
    useCartStore.getState().addItem(
      {
        medicineId: "med-2",
        name: "Amoxicillin",
        price: 150,
        quantity: 1,
        rxRequired: true,
        ddiCovered: true,
      },
      {
        id: "pharm-b",
        name: "Pharmacy B",
        distanceKm: 3.5,
        etaMinutes: 45,
        pinCode: "211001",
      }
    );

    const state = useCartStore.getState();
    expect(state.items).toHaveLength(1);
    expect(state.items[0].medicineId).toBe("med-2");
    expect(state.pharmacy?.id).toBe("pharm-b");
  });
});
