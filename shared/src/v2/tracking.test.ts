import { describe, expect, it } from "vitest";
import {
  DELIVERY_OTP_RELEASED_STATES,
  EXPRESS_GATES,
  ExpressEligibilityDtoSchema,
  ExpressEligibilityQuerySchema,
  OrderTrackingDtoSchema,
  ORDER_MAP_ELIGIBLE_STATES,
  TRACKING_LOCATION_STALE_AFTER_SECONDS,
  TrackingLocationDtoSchema,
  URGENT_REASONS,
  UrgentOrderRequestSchema,
  isMapEligible,
} from "./tracking";

/**
 * V2-C-05: the tracking, express and urgent contract.
 *
 * The properties asserted here are the ones the phase is signed off on: the map stays closed
 * until the parcel is moving, a rider fix has a freshness bound, and unavailable capabilities
 * publish `null`/empty rather than an invented value.
 */

const ORDER_ID = "64b7f1c2a1d3e4f5a6b7c8d9";

describe("map eligibility", () => {
  it("opens the map only for an order that is out for delivery", () => {
    expect(ORDER_MAP_ELIGIBLE_STATES).toEqual(["OUT_FOR_DELIVERY"]);
    expect(isMapEligible("OUT_FOR_DELIVERY")).toBe(true);
    for (const state of ["PLACED", "ACCEPTED", "PACKED", "DELIVERED", "CANCELLED"] as const) {
      expect(isMapEligible(state)).toBe(false);
    }
  });
});

describe("TrackingLocationDtoSchema", () => {
  it("carries a freshness flag alongside every fix", () => {
    const parsed = TrackingLocationDtoSchema.safeParse({
      lat: 25.4358,
      lng: 81.8463,
      recordedAt: new Date().toISOString(),
      stale: false,
    });
    expect(parsed.success).toBe(true);
    expect(TRACKING_LOCATION_STALE_AFTER_SECONDS).toBeGreaterThan(0);
  });

  it("rejects coordinates outside the globe", () => {
    expect(
      TrackingLocationDtoSchema.safeParse({ lat: 91, lng: 0, recordedAt: "x", stale: false }).success,
    ).toBe(false);
    expect(
      TrackingLocationDtoSchema.safeParse({ lat: 0, lng: 181, recordedAt: "x", stale: false }).success,
    ).toBe(false);
  });
});

describe("OrderTrackingDtoSchema", () => {
  it("allows an honest all-null estimate while the map is closed", () => {
    const parsed = OrderTrackingDtoSchema.safeParse({
      orderId: ORDER_ID,
      state: "PLACED",
      version: 2,
      deliveryState: "UNASSIGNED",
      timeline: [{ state: "PLACED", at: new Date().toISOString() }],
      lastUpdatedAt: new Date().toISOString(),
      map: { eligible: false, reason: "Tracking starts once the parcel is out for delivery." },
      location: null,
      etaMinutes: null,
      rider: { assigned: false },
    });
    expect(parsed.success).toBe(true);
  });
});

describe("delivery handover OTP", () => {
  it("is released only once the parcel is out for delivery", () => {
    expect(DELIVERY_OTP_RELEASED_STATES).toEqual(["OUT_FOR_DELIVERY"]);
  });
});

describe("express eligibility", () => {
  it("is keyed by the pilot pin code and publishes no gates before the Guide exists", () => {
    expect(ExpressEligibilityQuerySchema.safeParse({ pinCode: "211001" }).success).toBe(true);
    expect(ExpressEligibilityQuerySchema.safeParse({ pinCode: "21" }).success).toBe(false);
    expect(EXPRESS_GATES).toEqual([]);

    const parsed = ExpressEligibilityDtoSchema.safeParse({
      zoneId: "211001",
      eligible: false,
      feePaise: null,
      deadlineMinutes: null,
      gates: [],
      reason: "Express gates are Guide-defined (blocker B1).",
    });
    expect(parsed.success).toBe(true);
  });
});

describe("urgent request", () => {
  it("binds the request to an order version and publishes no reason vocabulary yet", () => {
    expect(URGENT_REASONS).toEqual([]);
    expect(UrgentOrderRequestSchema.safeParse({ orderVersion: 0 }).success).toBe(false);
    expect(UrgentOrderRequestSchema.safeParse({ orderVersion: 3, reason: "needed tonight" }).success).toBe(true);
  });
});
