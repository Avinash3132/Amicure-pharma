/**
 * V2-C-07 exit evidence: the reminder sweeper.
 *
 * The properties this phase is signed off on:
 *  - the tick selects only unpaused reminders whose `nextFireAt` has arrived (never a null one);
 *  - each due fire is claimed then advanced, in that order;
 *  - one failing reminder cannot starve the rest of the batch, and a failed tick never throws;
 *  - the same tick retires stale device tokens.
 */

import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ getNodeEnv: vi.fn(() => "test") }));
const log = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn() }));
const device = vi.hoisted(() => ({ deactivateStaleDeviceTokens: vi.fn() }));
const reminders = vi.hoisted(() => ({
  processReminderFire: vi.fn(),
  advanceReminderAfterFire: vi.fn(),
}));

vi.mock("../../../config/env", () => env);
vi.mock("../../../utils/logger", () => ({ logger: log }));
vi.mock("./device.service", () => device);
vi.mock("./reminder.service", () => reminders);
vi.mock("./models", () => ({
  CUSTOMER_PORTAL: "customer",
  V2Reminder: { find: vi.fn() },
}));

import { V2Reminder } from "./models";
import { runReminderSweepOnce, startReminderSweeper, stopReminderSweeper } from "./reminder-sweeper";

const REMINDER_ID = "64b7f1c2a1d3e4f5a6b7c8e1";
const OTHER_ID = "64b7f1c2a1d3e4f5a6b7c8e2";

/** `find({...}).sort({...}).limit(...)` — the due-reminder query. */
function dueQuery(docs: unknown[]) {
  return { sort: () => ({ limit: () => Promise.resolve(docs) }) };
}

function reminderDoc(id: string, nextFireAt: Date) {
  return { _id: new mongoose.Types.ObjectId(id), nextFireAt };
}

const NOW = new Date("2026-11-24T03:30:30.000Z");

beforeEach(() => {
  vi.resetAllMocks();
  env.getNodeEnv.mockReturnValue("test");
  device.deactivateStaleDeviceTokens.mockResolvedValue(0);
  reminders.processReminderFire.mockResolvedValue({ state: "SENT", duplicate: false, channel: "push" });
  reminders.advanceReminderAfterFire.mockResolvedValue(undefined);
  vi.mocked(V2Reminder.find).mockReturnValue(dueQuery([]) as never);
});

afterEach(() => {
  stopReminderSweeper();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe("runReminderSweepOnce", () => {
  it("selects only due, unpaused reminders", async () => {
    await runReminderSweepOnce(NOW);

    expect(V2Reminder.find).toHaveBeenCalledWith({
      portal: "customer",
      paused: false,
      nextFireAt: { $ne: null, $lte: NOW },
    });
  });

  it("claims each due fire before advancing it", async () => {
    const doc = reminderDoc(REMINDER_ID, new Date("2026-11-24T03:30:00.000Z"));
    vi.mocked(V2Reminder.find).mockReturnValue(dueQuery([doc]) as never);

    await runReminderSweepOnce(NOW);

    const fireAt = "2026-11-24T03:30:00.000Z";
    expect(reminders.processReminderFire).toHaveBeenCalledWith(doc, fireAt, NOW.toISOString());
    expect(reminders.advanceReminderAfterFire).toHaveBeenCalledWith(doc, fireAt);
    expect(reminders.processReminderFire.mock.invocationCallOrder[0]).toBeLessThan(
      reminders.advanceReminderAfterFire.mock.invocationCallOrder[0],
    );
  });

  it("isolates a failing reminder so the rest of the batch still runs", async () => {
    const first = reminderDoc(REMINDER_ID, new Date("2026-11-24T03:30:00.000Z"));
    const second = reminderDoc(OTHER_ID, new Date("2026-11-24T03:31:00.000Z"));
    vi.mocked(V2Reminder.find).mockReturnValue(dueQuery([first, second]) as never);
    reminders.processReminderFire
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({ state: "SENT", duplicate: false, channel: "push" });

    await runReminderSweepOnce(NOW);

    expect(reminders.processReminderFire).toHaveBeenCalledTimes(2);
    expect(reminders.advanceReminderAfterFire).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalled();
  });

  it("retires stale device tokens on the same tick", async () => {
    device.deactivateStaleDeviceTokens.mockResolvedValue(4);

    await runReminderSweepOnce(NOW);

    expect(device.deactivateStaleDeviceTokens).toHaveBeenCalledWith(NOW);
  });

  it("never throws when the tick itself fails", async () => {
    vi.mocked(V2Reminder.find).mockImplementation(() => {
      throw new Error("db down");
    });

    await expect(runReminderSweepOnce(NOW)).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalled();
  });
});

describe("startReminderSweeper", () => {
  it("does not schedule a timer under test", () => {
    const setIntervalSpy = vi.spyOn(global, "setInterval");

    const stop = startReminderSweeper();

    expect(setIntervalSpy).not.toHaveBeenCalled();
    expect(typeof stop).toBe("function");
  });

  it("schedules the published 60-second target outside test", () => {
    env.getNodeEnv.mockReturnValue("production");
    const handle = { unref: vi.fn() };
    const setIntervalSpy = vi.spyOn(global, "setInterval").mockReturnValue(handle as never);

    const stop = startReminderSweeper();

    // REMINDER_SCHEDULING_TARGET_SECONDS (60): a dose is picked up within a minute of its instant.
    expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), 60_000);
    expect(handle.unref).toHaveBeenCalled();
    stop();
  });
});
