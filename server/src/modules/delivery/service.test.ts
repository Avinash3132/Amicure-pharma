/**
 * V2-C-04 exit evidence: slot capacity is claimed and released atomically.
 *
 * `incrementSlotLoad` (V1) reads then saves inside a caller-supplied session, which needs a
 * replica set. V2 orders must not depend on multi-document transactions, so capacity is claimed
 * with one conditional update: the filter itself refuses an over-booking.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./model", () => ({
  DeliverySlot: { findOneAndUpdate: vi.fn(), findById: vi.fn() },
}));

import { DeliverySlot } from "./model";
import { DeliveryService } from "./service";

const SLOT_ID = "64b7f1c2a1d3e4f5a6b7c805";

beforeEach(() => {
  vi.resetAllMocks();
});

describe("DeliveryService.reserveSlotLoad", () => {
  it("only moves the load while the result still fits the capacity", async () => {
    const updated = { _id: SLOT_ID, currentLoad: 3, capacity: 3 };
    vi.mocked(DeliverySlot.findOneAndUpdate).mockResolvedValue(updated as never);

    const result = await DeliveryService.reserveSlotLoad(SLOT_ID, 1);

    expect(result).toBe(updated);
    expect(DeliverySlot.findOneAndUpdate).toHaveBeenCalledWith(
      {
        _id: SLOT_ID,
        isActive: true,
        $expr: { $lte: [{ $add: ["$currentLoad", 1] }, "$capacity"] },
      },
      { $inc: { currentLoad: 1 } },
      { new: true },
    );
  });

  it("returns null when the slot is full instead of over-booking", async () => {
    vi.mocked(DeliverySlot.findOneAndUpdate).mockResolvedValue(null);

    expect(await DeliveryService.reserveSlotLoad(SLOT_ID, 1)).toBeNull();
  });
});

describe("DeliveryService.releaseSlotLoad", () => {
  it("releases capacity with a guard that makes a double release a no-op", async () => {
    vi.mocked(DeliverySlot.findOneAndUpdate).mockResolvedValue({ _id: SLOT_ID, currentLoad: 0 } as never);

    await DeliveryService.releaseSlotLoad(SLOT_ID, 1);

    expect(DeliverySlot.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: SLOT_ID, currentLoad: { $gte: 1 } },
      { $inc: { currentLoad: -1 } },
      { new: true },
    );
  });

  it("returns null when the slot has no load left to give back", async () => {
    vi.mocked(DeliverySlot.findOneAndUpdate).mockResolvedValue(null);

    expect(await DeliveryService.releaseSlotLoad(SLOT_ID, 1)).toBeNull();
  });
});
