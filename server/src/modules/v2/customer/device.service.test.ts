/**
 * V2-C-07 exit evidence: push device tokens.
 *
 * The properties this phase is signed off on:
 *  - a token identifies an installation, so registering it reassigns the owner and refreshes
 *    `lastSeenAt` rather than creating a second row (upsert by the unique token index);
 *  - a token the platform has not seen within the staleness window is retired so delivery stops
 *    selecting it;
 *  - the token value never reaches a log line.
 */

import mongoose from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";

const log = vi.hoisted(() => ({ info: vi.fn() }));

vi.mock("../../../utils/logger", () => ({ logger: log }));
vi.mock("./models", () => ({
  CUSTOMER_PORTAL: "customer",
  V2DeviceToken: { findOneAndUpdate: vi.fn(), updateMany: vi.fn() },
}));

import { V2DeviceToken } from "./models";
import { DEVICE_TOKEN_STALE_DAYS, deactivateStaleDeviceTokens, registerDevice } from "./device.service";

const CUSTOMER_ID = "64b7f1c2a1d3e4f5a6b7c8d9";
const DEVICE_ID = "64b7f1c2a1d3e4f5a6b7c901";
const TOKEN = "fcm-token-abcdefghij";

function deviceDoc(overrides: Record<string, unknown> = {}) {
  return {
    _id: new mongoose.Types.ObjectId(DEVICE_ID),
    portal: "customer",
    customerId: new mongoose.Types.ObjectId(CUSTOMER_ID),
    token: TOKEN,
    platform: "web",
    active: true,
    lastSeenAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

afterEach(() => {
  vi.resetAllMocks();
});

describe("registerDevice", () => {
  it("upserts by token and reassigns the owner to the caller", async () => {
    vi.mocked(V2DeviceToken.findOneAndUpdate).mockResolvedValue(deviceDoc() as never);

    const result = await registerDevice(CUSTOMER_ID, { token: TOKEN, platform: "web" });

    expect(result).toEqual({
      success: true,
      device: {
        id: DEVICE_ID,
        platform: "web",
        active: true,
        lastSeenAt: "2026-01-01T00:00:00.000Z",
      },
    });

    const [filter, update, options] = vi.mocked(V2DeviceToken.findOneAndUpdate).mock.calls[0];
    expect(filter).toEqual({ token: TOKEN });
    expect(update).toMatchObject({
      $set: { portal: "customer", customerId: CUSTOMER_ID, active: true, platform: "web" },
    });
    expect(options).toMatchObject({ upsert: true, new: true });
  });

  it("refreshes lastSeenAt on re-registration", async () => {
    vi.mocked(V2DeviceToken.findOneAndUpdate).mockResolvedValue(
      deviceDoc({ lastSeenAt: new Date("2026-11-24T00:00:00.000Z") }) as never,
    );

    const result = await registerDevice(CUSTOMER_ID, { token: TOKEN, platform: "android" });

    expect(result.device.lastSeenAt).toBe("2026-11-24T00:00:00.000Z");
  });

  it("never writes the token value to a log line", async () => {
    vi.mocked(V2DeviceToken.findOneAndUpdate).mockResolvedValue(deviceDoc() as never);

    await registerDevice(CUSTOMER_ID, { token: TOKEN, platform: "web" });

    expect(log.info).toHaveBeenCalled();
    const [payload] = log.info.mock.calls[0] as [Record<string, unknown>];
    expect(JSON.stringify(payload)).not.toContain(TOKEN);
  });
});

describe("deactivateStaleDeviceTokens", () => {
  it("retires tokens unseen within the staleness window", async () => {
    vi.mocked(V2DeviceToken.updateMany).mockResolvedValue({ modifiedCount: 3 } as never);
    const now = new Date("2026-11-24T00:00:00.000Z");
    const expectedCutoff = new Date(
      now.getTime() - DEVICE_TOKEN_STALE_DAYS * 24 * 60 * 60 * 1000,
    ).toISOString();

    const retired = await deactivateStaleDeviceTokens(now);

    expect(retired).toBe(3);
    const [filter, update] = vi.mocked(V2DeviceToken.updateMany).mock.calls[0];
    expect(update).toEqual({ $set: { active: false } });
    expect((filter as { active: boolean }).active).toBe(true);
    expect(((filter as { lastSeenAt: { $lt: Date } }).lastSeenAt.$lt).toISOString()).toBe(
      expectedCutoff,
    );
  });

  it("reports zero when there is nothing to retire", async () => {
    vi.mocked(V2DeviceToken.updateMany).mockResolvedValue({ modifiedCount: 0 } as never);

    expect(await deactivateStaleDeviceTokens(new Date("2026-11-24T00:00:00.000Z"))).toBe(0);
  });
});
