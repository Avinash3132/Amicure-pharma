import { describe, expect, it } from "vitest";
import {
  CreateOrderRequestSchema,
  ORDER_CANCELABLE_STATES,
  OrderListQuerySchema,
  PartialConsentRequestSchema,
  canCustomerCancel,
  canCustomerPay,
} from "./checkout";
import { MAX_ITEMS_PER_ORDER, type OrderState } from "./order";

/**
 * V2-C-04: the checkout request contract and the customer-action rules.
 *
 * These are the rules the server computes `allowedActions` from, so they are asserted here rather
 * than inferred from a service test.
 */

const STORE_ID = "64b7f1c2a1d3e4f5a6b7c803";
const ADDRESS_ID = "64b7f1c2a1d3e4f5a6b7c804";
const MED_A = "64b7f1c2a1d3e4f5a6b7c8d0";

function items(count: number) {
  return Array.from({ length: count }, () => ({ medicineId: MED_A, quantity: 1 }));
}

describe("CreateOrderRequestSchema", () => {
  it("requires the cart version the order is being created from", () => {
    const withoutVersion = {
      storeId: STORE_ID,
      addressId: ADDRESS_ID,
      paymentMethod: "razorpay",
      items: items(1),
    };

    expect(CreateOrderRequestSchema.safeParse(withoutVersion).success).toBe(false);
    expect(
      CreateOrderRequestSchema.safeParse({ ...withoutVersion, cartVersion: 6 }).success,
    ).toBe(true);
  });

  it("bounds the basket to between 1 and 50 lines", () => {
    const base = {
      storeId: STORE_ID,
      addressId: ADDRESS_ID,
      paymentMethod: "cod",
      cartVersion: 1,
    };

    expect(CreateOrderRequestSchema.safeParse({ ...base, items: items(1) }).success).toBe(true);
    expect(CreateOrderRequestSchema.safeParse({ ...base, items: items(MAX_ITEMS_PER_ORDER) }).success).toBe(true);
    expect(CreateOrderRequestSchema.safeParse({ ...base, items: items(MAX_ITEMS_PER_ORDER + 1) }).success).toBe(false);
    expect(CreateOrderRequestSchema.safeParse({ ...base, items: [] }).success).toBe(false);
  });
});

describe("OrderListQuerySchema", () => {
  it("caps the page size at 50", () => {
    expect(OrderListQuerySchema.safeParse({ limit: 50 }).success).toBe(true);
    expect(OrderListQuerySchema.safeParse({ limit: 51 }).success).toBe(false);
  });
});

describe("PartialConsentRequestSchema", () => {
  it("binds the consent to a positive order version", () => {
    expect(
      PartialConsentRequestSchema.safeParse({ orderVersion: 0, acceptedMedicineIds: [] }).success,
    ).toBe(false);
    expect(
      PartialConsentRequestSchema.safeParse({ orderVersion: 3, acceptedMedicineIds: [MED_A] }).success,
    ).toBe(true);
  });
});

describe("customer cancellation rule", () => {
  it("allows cancelling only before the parcel leaves the shelf", () => {
    expect(ORDER_CANCELABLE_STATES).toEqual([
      "PENDING_PRESCRIPTION",
      "PENDING_PAYMENT",
      "PLACED",
      "ACCEPTED",
    ]);

    const allowed: OrderState[] = ["PENDING_PRESCRIPTION", "PENDING_PAYMENT", "PLACED", "ACCEPTED"];
    const refused: OrderState[] = [
      "PACKED",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
      "REJECTED",
      "CANCELLED",
      "EXPIRED",
    ];

    for (const state of allowed) expect(canCustomerCancel(state)).toBe(true);
    for (const state of refused) expect(canCustomerCancel(state)).toBe(false);
  });
});

describe("customer payment rule", () => {
  it("is offered only for an online order that is still awaiting payment", () => {
    expect(canCustomerPay({ state: "PENDING_PAYMENT", paymentState: "PENDING", paymentMethod: "razorpay" })).toBe(true);
    // A retry is allowed after a failed attempt while the hold is live.
    expect(canCustomerPay({ state: "PENDING_PAYMENT", paymentState: "FAILED", paymentMethod: "razorpay" })).toBe(true);

    // Cash on delivery is never payable online.
    expect(canCustomerPay({ state: "PENDING_PAYMENT", paymentState: "NOT_REQUIRED", paymentMethod: "cod" })).toBe(false);
    // Already captured, or not yet out of the prescription gate.
    expect(canCustomerPay({ state: "PENDING_PAYMENT", paymentState: "CAPTURED", paymentMethod: "razorpay" })).toBe(false);
    expect(canCustomerPay({ state: "PENDING_PRESCRIPTION", paymentState: "PENDING", paymentMethod: "razorpay" })).toBe(false);
    expect(canCustomerPay({ state: "PLACED", paymentState: "CAPTURED", paymentMethod: "razorpay" })).toBe(false);
  });
});
