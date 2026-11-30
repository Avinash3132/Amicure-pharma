/**
 * V2-C-05 exit evidence: live tracking, the handover code and the express/urgent gates.
 *
 * The properties this phase is signed off on:
 *  - the map is closed until the parcel is actually out for delivery, and the ETA is never invented
 *    while the routing provider is unbound (B3);
 *  - the handover code is not released early, and another customer asking for the same order id
 *    gets NOT_FOUND rather than a code;
 *  - express reports the release blocker instead of a guessed fee, and a enabled flag with no
 *    Guide-configurable gate still refuses eligibility (B1);
 *  - an urgent request checks ownership and version before the release-blocked emergency flag (B7).
 */

import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const dto = vi.hoisted(() => ({ loadOwnedOrder: vi.fn() }));
const flags = vi.hoisted(() => ({ getZoneFlags: vi.fn(), requireZoneFlag: vi.fn() }));

vi.mock("./dto", () => ({
  loadOwnedOrder: dto.loadOwnedOrder,
  toOrderSummaryDto: vi.fn(),
}));

vi.mock("../../../config/flags", () => ({
  getZoneFlags: flags.getZoneFlags,
  requireZoneFlag: flags.requireZoneFlag,
}));

import { DEFAULT_ZONE_FLAGS, PortalError, TRACKING_LOCATION_STALE_AFTER_SECONDS } from "@amicure/shared";
import {
  getDeliveryHandoverOtp,
  getExpressEligibility,
  getOrderTracking,
  requestUrgent,
} from "./tracking.service";

const CUSTOMER_ID = "64b7f1c2a1d3e4f5a6b7c8d9";
const OTHER_CUSTOMER_ID = "64b7f1c2a1d3e4f5a6b7c8da";
const ORDER_ID = "64b7f1c2a1d3e4f5a6b7c8e1";
const RIDER_ID = "64b7f1c2a1d3e4f5a6b7c8f0";

function orderDoc(overrides: Record<string, unknown> = {}) {
  return {
    _id: new mongoose.Types.ObjectId(ORDER_ID),
    state: "OUT_FOR_DELIVERY",
    deliveryState: "OUT_FOR_DELIVERY",
    version: 3,
    timeline: [{ state: "PLACED", at: new Date("2026-01-01T00:00:00.000Z") }],
    updatedAt: new Date("2026-01-01T00:10:00.000Z"),
    delivery: null,
    address: { zipCode: "560001" },
    ...overrides,
  };
}

function delivery(overrides: Record<string, unknown> = {}) {
  return {
    assignmentId: null,
    riderId: null,
    handoverOtp: null,
    otpExpiresAt: null,
    lastLocation: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("getOrderTracking", () => {
  it("keeps the map closed and every derived value honest before dispatch", async () => {
    dto.loadOwnedOrder.mockResolvedValue(orderDoc({ state: "PACKED", deliveryState: "PICKED_UP" }));

    const tracking = await getOrderTracking(CUSTOMER_ID, ORDER_ID);

    expect(tracking.map.eligible).toBe(false);
    expect(tracking.map.reason).not.toBeNull();
    expect(tracking.location).toBeNull();
    expect(tracking.etaMinutes).toBeNull();
    expect(tracking.rider.assigned).toBe(false);
  });

  it("opens the map only once the parcel is out for delivery", async () => {
    dto.loadOwnedOrder.mockResolvedValue(
      orderDoc({
        delivery: delivery({
          riderId: new mongoose.Types.ObjectId(RIDER_ID),
          lastLocation: { lat: 12.97, lng: 77.59, recordedAt: new Date() },
        }),
      }),
    );

    const tracking = await getOrderTracking(CUSTOMER_ID, ORDER_ID);

    expect(tracking.map.eligible).toBe(true);
    expect(tracking.map.reason).toBeNull();
    expect(tracking.rider.assigned).toBe(true);
    expect(tracking.location?.stale).toBe(false);
    // Unbound routing provider (B3): "estimating" on screen, never a fabricated number.
    expect(tracking.etaMinutes).toBeNull();
  });

  it("flags a location fix older than the freshness bound as stale", async () => {
    const recordedAt = new Date(
      Date.now() - (TRACKING_LOCATION_STALE_AFTER_SECONDS + 30) * 1000,
    );
    dto.loadOwnedOrder.mockResolvedValue(
      orderDoc({ delivery: delivery({ lastLocation: { lat: 12.97, lng: 77.59, recordedAt } }) }),
    );

    const tracking = await getOrderTracking(CUSTOMER_ID, ORDER_ID);

    expect(tracking.location?.stale).toBe(true);
  });
});

describe("getDeliveryHandoverOtp", () => {
  it("withholds the code before the parcel is out for delivery", async () => {
    dto.loadOwnedOrder.mockResolvedValue(
      orderDoc({ state: "PLACED", delivery: delivery({ handoverOtp: "123456" }) }),
    );

    const result = await getDeliveryHandoverOtp(CUSTOMER_ID, ORDER_ID);

    expect(result.available).toBe(false);
    expect(result.otp).toBeNull();
    expect(result.reason).not.toBeNull();
  });

  it("releases the code once the parcel is out for delivery", async () => {
    const otpExpiresAt = new Date(Date.now() + 5 * 60 * 1000);
    dto.loadOwnedOrder.mockResolvedValue(
      orderDoc({ delivery: delivery({ handoverOtp: "123456", otpExpiresAt }) }),
    );

    const result = await getDeliveryHandoverOtp(CUSTOMER_ID, ORDER_ID);

    expect(result).toMatchObject({ available: true, otp: "123456" });
    expect(result.expiresAt).toBe(otpExpiresAt.toISOString());
  });

  it("does not release a code that has expired", async () => {
    dto.loadOwnedOrder.mockResolvedValue(
      orderDoc({
        delivery: delivery({ handoverOtp: "123456", otpExpiresAt: new Date(Date.now() - 1000) }),
      }),
    );

    const result = await getDeliveryHandoverOtp(CUSTOMER_ID, ORDER_ID);

    expect(result.available).toBe(false);
    expect(result.otp).toBeNull();
  });

  it("answers NOT_FOUND for a customer who does not own the order", async () => {
    dto.loadOwnedOrder.mockRejectedValue(new PortalError("NOT_FOUND", "This order was not found."));

    await expect(getDeliveryHandoverOtp(OTHER_CUSTOMER_ID, ORDER_ID)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

describe("getExpressEligibility", () => {
  it("reports the release blocker rather than a guessed fee when the zone flag is off", async () => {
    flags.getZoneFlags.mockResolvedValue({ flags: { ...DEFAULT_ZONE_FLAGS }, ignoredOverrides: [] });

    const result = await getExpressEligibility("560001");

    expect(result).toMatchObject({
      zoneId: "560001",
      eligible: false,
      feePaise: null,
      deadlineMinutes: null,
      gates: [],
    });
    expect(result.reason).not.toBeNull();
  });

  it("still refuses eligibility when the flag is on but no Guide gate exists (B1)", async () => {
    flags.getZoneFlags.mockResolvedValue({
      flags: { ...DEFAULT_ZONE_FLAGS, FLAG_EXPRESS: true },
      ignoredOverrides: [],
    });

    const result = await getExpressEligibility("560001");

    expect(result.eligible).toBe(false);
    expect(result.gates).toEqual([]);
    expect(result.feePaise).toBeNull();
  });
});

describe("requestUrgent", () => {
  it("refuses a foreign order before it even evaluates the emergency flag", async () => {
    dto.loadOwnedOrder.mockRejectedValue(new PortalError("NOT_FOUND", "This order was not found."));

    await expect(
      requestUrgent(OTHER_CUSTOMER_ID, ORDER_ID, { orderVersion: 3 }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(flags.requireZoneFlag).not.toHaveBeenCalled();
  });

  it("refuses a request bound to a stale order version", async () => {
    dto.loadOwnedOrder.mockResolvedValue(orderDoc({ version: 4 }));

    await expect(
      requestUrgent(CUSTOMER_ID, ORDER_ID, { orderVersion: 3 }),
    ).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
    expect(flags.requireZoneFlag).not.toHaveBeenCalled();
  });

  it("is refused by the emergency capability's release blocker (B7)", async () => {
    dto.loadOwnedOrder.mockResolvedValue(orderDoc({ version: 3 }));
    flags.requireZoneFlag.mockRejectedValue(
      new PortalError("FLAG_DISABLED", "FLAG_EMERGENCY is disabled"),
    );

    await expect(
      requestUrgent(CUSTOMER_ID, ORDER_ID, { orderVersion: 3 }),
    ).rejects.toMatchObject({ code: "FLAG_DISABLED" });
    expect(flags.requireZoneFlag).toHaveBeenCalledWith("560001", "FLAG_EMERGENCY");
  });
});
