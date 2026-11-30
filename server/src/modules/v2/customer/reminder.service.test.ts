/**
 * V2-C-07 exit evidence: owned reminders and the delivery primitive.
 *
 * The properties this phase is signed off on:
 *  - a foreign reminder id is answered NOT_FOUND, never returned or modified;
 *  - a reminder cannot be stored without a granted reminder-channel consent the caller owns;
 *  - the user safety cap is enforced before a new reminder is stored;
 *  - the zone flag gates the whole surface, and no address means no zone;
 *  - a fire is claimed by its `(reminderId, fireAt)` key *before* any send, so a restart or a retry
 *    drops the duplicate rather than sending twice (fake clock);
 *  - a dose older than the 15-minute window is dropped, never delivered late;
 *  - only refill reminders respect the IST quiet window;
 *  - the consented channel highest in the fallback order with a live target is the one used;
 *  - no consent, or a consented channel with no target, is an honest skip rather than a send;
 *  - a pause stops firing, and the advance cannot run twice for the same fire;
 *  - neither the label nor the medicine id ever reaches a log line.
 */

import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const flags = vi.hoisted(() => ({ requireZoneFlag: vi.fn() }));
const log = vi.hoisted(() => ({ info: vi.fn() }));
const consent = vi.hoisted(() => ({
  isReminderChannelPurpose: vi.fn(),
  requireOwnedConsent: vi.fn(),
  resolveConsentedChannels: vi.fn(),
}));
const provider = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("../../../config/flags", () => ({ requireZoneFlag: flags.requireZoneFlag }));
vi.mock("../../../utils/logger", () => ({ logger: log }));
vi.mock("../../../providers", () => ({ getNotificationProvider: () => provider }));
vi.mock("./consent.service", () => consent);
vi.mock("./models", () => ({
  CUSTOMER_PORTAL: "customer",
  V2Customer: { findOne: vi.fn() },
  V2CustomerAddress: { findOne: vi.fn() },
  V2DeviceToken: { findOne: vi.fn() },
  V2Reminder: {
    find: vi.fn(),
    findOne: vi.fn(),
    create: vi.fn(),
    countDocuments: vi.fn(),
    deleteOne: vi.fn(),
  },
  V2ReminderEvent: { create: vi.fn() },
}));

import { PortalError, REMINDER_USER_SAFETY_CAP } from "@amicure/shared";
import {
  V2Customer,
  V2CustomerAddress,
  V2DeviceToken,
  V2Reminder,
  V2ReminderEvent,
} from "./models";
import {
  advanceReminderAfterFire,
  createReminder,
  deleteReminder,
  getReminder,
  listReminders,
  processReminderFire,
  updateReminder,
} from "./reminder.service";

const CUSTOMER_ID = "64b7f1c2a1d3e4f5a6b7c8d9";
const OTHER_CUSTOMER_ID = "64b7f1c2a1d3e4f5a6b7c8da";
const REMINDER_ID = "64b7f1c2a1d3e4f5a6b7c8e1";
const CONSENT_ID = "64b7f1c2a1d3e4f5a6b7c8f1";
const MED_A = "64b7f1c2a1d3e4f5a6b7c8d0";

/** `findOne({...}).sort({...}).lean()` — the zone lookup. */
function addressQuery(address: { zipCode: string } | null) {
  return { sort: () => ({ lean: () => Promise.resolve(address) }) };
}

/** `find({...}).sort({...}).lean()` — the reminder list. */
function listQuery(docs: unknown[]) {
  return { sort: () => ({ lean: () => Promise.resolve(docs) }) };
}

/** `findOne({...}).sort({...})` — the newest active device token. */
function deviceQuery(device: { token: string } | null) {
  return { sort: () => Promise.resolve(device) };
}

/** `findOne({...}).lean()` — the account phone for WhatsApp/SMS. */
function customerQuery(customer: { phone: string } | null) {
  return { lean: () => Promise.resolve(customer) };
}

function reminderDoc(overrides: Record<string, unknown> = {}) {
  return {
    _id: new mongoose.Types.ObjectId(REMINDER_ID),
    portal: "customer",
    customerId: new mongoose.Types.ObjectId(CUSTOMER_ID),
    medicineId: new mongoose.Types.ObjectId(MED_A),
    label: "Blood pressure",
    schedule: {
      type: "daily",
      times: ["09:00"],
      startDate: new Date("2026-01-01T00:00:00.000Z"),
      endDate: null,
    },
    refillReminderEnabled: false,
    paused: false,
    consentId: new mongoose.Types.ObjectId(CONSENT_ID),
    nextFireAt: new Date("2026-11-24T03:30:00.000Z"),
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    save: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function claimDoc(overrides: Record<string, unknown> = {}) {
  return {
    _id: new mongoose.Types.ObjectId("64b7f1c2a1d3e4f5a6b7c900"),
    reminderId: new mongoose.Types.ObjectId(REMINDER_ID),
    customerId: new mongoose.Types.ObjectId(CUSTOMER_ID),
    fireAt: new Date("2026-11-24T03:30:00.000Z"),
    state: "SCHEDULED",
    channel: null,
    reason: null,
    save: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

const createInput = {
  medicineId: MED_A,
  label: "Blood pressure",
  schedule: { type: "daily" as const, times: ["09:00"], startDate: "2030-01-01T00:00:00.000Z" },
  refillReminderEnabled: false,
  consentId: CONSENT_ID,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-24T00:00:00.000Z"));

  flags.requireZoneFlag.mockResolvedValue(undefined);
  vi.mocked(V2CustomerAddress.findOne).mockReturnValue(
    addressQuery({ zipCode: "560001" }) as never,
  );
  consent.isReminderChannelPurpose.mockReturnValue(true);
  consent.requireOwnedConsent.mockResolvedValue({
    _id: new mongoose.Types.ObjectId(CONSENT_ID),
    purpose: "reminders_push",
    granted: true,
  });
  consent.resolveConsentedChannels.mockResolvedValue(new Set());
  vi.mocked(V2Reminder.countDocuments).mockResolvedValue(0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("zone gate", () => {
  it("refuses the surface when the zone flag is not enabled", async () => {
    flags.requireZoneFlag.mockRejectedValue(
      new PortalError("FLAG_DISABLED", "FLAG_REMINDERS is disabled"),
    );

    await expect(listReminders(CUSTOMER_ID)).rejects.toMatchObject({ code: "FLAG_DISABLED" });
    expect(V2Reminder.find).not.toHaveBeenCalled();
  });

  it("refuses when the customer has no address, so there is no zone to enable", async () => {
    vi.mocked(V2CustomerAddress.findOne).mockReturnValue(addressQuery(null) as never);

    await expect(createReminder(CUSTOMER_ID, createInput)).rejects.toMatchObject({
      code: "FLAG_DISABLED",
    });
    expect(V2Reminder.create).not.toHaveBeenCalled();
  });

  it("resolves the zone from the default address pin code", async () => {
    vi.mocked(V2Reminder.create).mockResolvedValue(reminderDoc() as never);

    await createReminder(CUSTOMER_ID, createInput);

    expect(flags.requireZoneFlag).toHaveBeenCalledWith("560001", "FLAG_REMINDERS");
  });
});

describe("createReminder", () => {
  it("stores the reminder with the precomputed first fire", async () => {
    vi.mocked(V2Reminder.create).mockResolvedValue(reminderDoc() as never);

    await createReminder(CUSTOMER_ID, createInput);

    // startDate 2030-01-01 09:00 IST is the first fire strictly after now.
    const arg = vi.mocked(V2Reminder.create).mock.calls[0][0] as {
      nextFireAt: Date | string;
      customerId: string;
      portal: string;
    };
    expect(new Date(arg.nextFireAt).toISOString()).toBe("2030-01-01T03:30:00.000Z");
    expect(arg).toMatchObject({ customerId: CUSTOMER_ID, portal: "customer" });
  });

  it("refuses a reminder above the user safety cap before storing", async () => {
    vi.mocked(V2Reminder.countDocuments).mockResolvedValue(REMINDER_USER_SAFETY_CAP);

    await expect(createReminder(CUSTOMER_ID, createInput)).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
    expect(V2Reminder.create).not.toHaveBeenCalled();
  });

  it("refuses a consent the caller does not own", async () => {
    consent.requireOwnedConsent.mockRejectedValue(
      new PortalError("NOT_FOUND", "This consent record was not found."),
    );

    await expect(createReminder(CUSTOMER_ID, createInput)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(V2Reminder.create).not.toHaveBeenCalled();
  });

  it("refuses a revoked consent", async () => {
    consent.requireOwnedConsent.mockResolvedValue({ granted: false, purpose: "reminders_push" });

    await expect(createReminder(CUSTOMER_ID, createInput)).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
    expect(V2Reminder.create).not.toHaveBeenCalled();
  });

  it("refuses a consent for an unrelated purpose", async () => {
    consent.requireOwnedConsent.mockResolvedValue({
      granted: true,
      purpose: "location_during_delivery",
    });
    consent.isReminderChannelPurpose.mockReturnValue(false);

    await expect(createReminder(CUSTOMER_ID, createInput)).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
    expect(V2Reminder.create).not.toHaveBeenCalled();
  });
});

describe("ownership", () => {
  it("answers NOT_FOUND for a reminder the customer does not own", async () => {
    vi.mocked(V2Reminder.findOne).mockResolvedValue(null);

    await expect(getReminder(OTHER_CUSTOMER_ID, REMINDER_ID)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("scopes the ownership check to the caller", async () => {
    vi.mocked(V2Reminder.findOne).mockResolvedValue(null);

    await expect(updateReminder(OTHER_CUSTOMER_ID, REMINDER_ID, { label: "New" })).rejects.toMatchObject(
      { code: "NOT_FOUND" },
    );
    expect(V2Reminder.findOne).toHaveBeenCalledWith({
      _id: REMINDER_ID,
      customerId: OTHER_CUSTOMER_ID,
      portal: "customer",
    });
  });

  it("reports NOT_FOUND when a delete removes nothing", async () => {
    vi.mocked(V2Reminder.deleteOne).mockResolvedValue({ deletedCount: 0 } as never);

    await expect(deleteReminder(OTHER_CUSTOMER_ID, REMINDER_ID)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

describe("updateReminder", () => {
  it("pausing clears the next fire", async () => {
    const doc = reminderDoc();
    vi.mocked(V2Reminder.findOne).mockResolvedValue(doc as never);

    await updateReminder(CUSTOMER_ID, REMINDER_ID, { paused: true });

    expect(doc.nextFireAt).toBeNull();
    expect(doc.save).toHaveBeenCalled();
  });

  it("resuming recomputes the next fire from the schedule", async () => {
    const doc = reminderDoc({ paused: true, nextFireAt: null });
    vi.mocked(V2Reminder.findOne).mockResolvedValue(doc as never);

    await updateReminder(CUSTOMER_ID, REMINDER_ID, { paused: false });

    // From 2026-11-24T00:00Z the next 09:00 IST is the same day at 03:30Z.
    expect((doc.nextFireAt as Date).toISOString()).toBe("2026-11-24T03:30:00.000Z");
  });

  it("applies a partial edit without replacing untouched fields", async () => {
    const doc = reminderDoc();
    vi.mocked(V2Reminder.findOne).mockResolvedValue(doc as never);

    const result = await updateReminder(CUSTOMER_ID, REMINDER_ID, { label: "Renamed" });

    expect(result.label).toBe("Renamed");
    expect(result.schedule.times).toEqual(["09:00"]);
  });
});

describe("processReminderFire", () => {
  const FIRE = "2026-11-24T03:30:00.000Z";
  const NOW = "2026-11-24T03:30:10.000Z";

  it("claims the fire, selects the consented channel and sends once", async () => {
    const claim = claimDoc();
    vi.mocked(V2ReminderEvent.create).mockResolvedValue(claim as never);
    consent.resolveConsentedChannels.mockResolvedValue(new Set(["push"]));
    vi.mocked(V2DeviceToken.findOne).mockReturnValue(
      deviceQuery({ token: "device-token-abc" }) as never,
    );
    provider.send.mockResolvedValue({ providerMessageId: "m1", channel: "push" });

    const outcome = await processReminderFire(reminderDoc() as never, FIRE, NOW);

    expect(outcome).toEqual({ state: "SENT", duplicate: false, channel: "push" });
    expect(provider.send).toHaveBeenCalledTimes(1);
    expect(provider.send).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "push", to: "device-token-abc" }),
    );
    expect(claim.state).toBe("SENT");
  });

  it("drops a duplicate fire when the claim already exists (restart deduplication)", async () => {
    vi.mocked(V2ReminderEvent.create).mockRejectedValue({ code: 11000 });
    consent.resolveConsentedChannels.mockResolvedValue(new Set(["push"]));

    const outcome = await processReminderFire(reminderDoc() as never, FIRE, NOW);

    expect(outcome).toEqual({ state: "SCHEDULED", duplicate: true, channel: null });
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("drops a dose older than the 15-minute window", async () => {
    const claim = claimDoc();
    vi.mocked(V2ReminderEvent.create).mockResolvedValue(claim as never);

    const outcome = await processReminderFire(
      reminderDoc() as never,
      FIRE,
      "2026-11-24T03:46:00.000Z", // 16 minutes late
    );

    expect(outcome.state).toBe("SKIPPED_STALE");
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("skips a refill reminder that lands inside IST quiet hours", async () => {
    const claim = claimDoc();
    vi.mocked(V2ReminderEvent.create).mockResolvedValue(claim as never);

    // 2026-11-24T17:00:00Z is 22:30 IST.
    const outcome = await processReminderFire(
      reminderDoc({ refillReminderEnabled: true }) as never,
      "2026-11-24T17:00:00.000Z",
      "2026-11-24T17:00:05.000Z",
    );

    expect(outcome.state).toBe("SKIPPED_QUIET_HOURS");
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("does not apply quiet hours to a plain dose reminder", async () => {
    const claim = claimDoc();
    vi.mocked(V2ReminderEvent.create).mockResolvedValue(claim as never);
    consent.resolveConsentedChannels.mockResolvedValue(new Set(["whatsapp"]));
    vi.mocked(V2Customer.findOne).mockReturnValue(customerQuery({ phone: "+919999999999" }) as never);
    provider.send.mockResolvedValue({ providerMessageId: "m2", channel: "whatsapp" });

    const outcome = await processReminderFire(
      reminderDoc() as never,
      "2026-11-24T17:00:00.000Z",
      "2026-11-24T17:00:05.000Z",
    );

    expect(outcome.state).toBe("SENT");
  });

  it("skips honestly when no channel is consented", async () => {
    const claim = claimDoc();
    vi.mocked(V2ReminderEvent.create).mockResolvedValue(claim as never);
    consent.resolveConsentedChannels.mockResolvedValue(new Set());

    const outcome = await processReminderFire(reminderDoc() as never, FIRE, NOW);

    expect(outcome).toEqual({ state: "SKIPPED_OPT_OUT", duplicate: false, channel: null });
    expect(claim.reason).toBe("no_consented_channel");
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("falls through a consented channel that has no live target", async () => {
    const claim = claimDoc();
    vi.mocked(V2ReminderEvent.create).mockResolvedValue(claim as never);
    consent.resolveConsentedChannels.mockResolvedValue(new Set(["push"]));
    vi.mocked(V2DeviceToken.findOne).mockReturnValue(deviceQuery(null) as never);

    const outcome = await processReminderFire(reminderDoc() as never, FIRE, NOW);

    expect(outcome.state).toBe("SKIPPED_OPT_OUT");
    expect(claim.reason).toBe("no_delivery_target");
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("uses the consented channel highest in the fallback order with a target", async () => {
    const claim = claimDoc();
    vi.mocked(V2ReminderEvent.create).mockResolvedValue(claim as never);
    consent.resolveConsentedChannels.mockResolvedValue(new Set(["push", "sms"]));
    // Consent for push exists, but no device is registered, so it falls to SMS.
    vi.mocked(V2DeviceToken.findOne).mockReturnValue(deviceQuery(null) as never);
    vi.mocked(V2Customer.findOne).mockReturnValue(customerQuery({ phone: "+919888888888" }) as never);
    provider.send.mockResolvedValue({ providerMessageId: "m3", channel: "sms" });

    const outcome = await processReminderFire(reminderDoc() as never, FIRE, NOW);

    expect(outcome.channel).toBe("sms");
    expect(provider.send).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "sms", to: "+919888888888" }),
    );
  });

  it("records FAILED rather than throwing when the provider refuses", async () => {
    const claim = claimDoc();
    vi.mocked(V2ReminderEvent.create).mockResolvedValue(claim as never);
    consent.resolveConsentedChannels.mockResolvedValue(new Set(["push"]));
    vi.mocked(V2DeviceToken.findOne).mockReturnValue(
      deviceQuery({ token: "device-token-abc" }) as never,
    );
    provider.send.mockRejectedValue({ code: "PROVIDER_NOT_CONFIGURED" });

    const outcome = await processReminderFire(reminderDoc() as never, FIRE, NOW);

    expect(outcome.state).toBe("FAILED");
    expect(claim.state).toBe("FAILED");
    expect(claim.reason).toBe("PROVIDER_NOT_CONFIGURED");
  });
});

describe("advanceReminderAfterFire", () => {
  const FIRE = "2026-11-24T03:30:00.000Z";

  it("advances nextFireAt past the fire that was just handled", async () => {
    // The sweeper only ever runs at or after the scheduled instant.
    vi.setSystemTime(new Date("2026-11-24T03:30:10.000Z"));
    const doc = reminderDoc();

    await advanceReminderAfterFire(doc as never, FIRE);

    expect((doc.nextFireAt as Date).toISOString()).toBe("2026-11-25T03:30:00.000Z");
    expect(doc.save).toHaveBeenCalled();
  });

  it("never advances twice for the same fire, so a duplicate sweep is a no-op", async () => {
    vi.setSystemTime(new Date("2026-11-24T03:30:10.000Z"));
    const doc = reminderDoc({ nextFireAt: new Date("2026-11-25T03:30:00.000Z") });

    await advanceReminderAfterFire(doc as never, FIRE);

    expect((doc.nextFireAt as Date).toISOString()).toBe("2026-11-25T03:30:00.000Z");
    expect(doc.save).not.toHaveBeenCalled();
  });

  it("stops firing once the schedule has ended", async () => {
    vi.setSystemTime(new Date("2026-11-24T04:00:00.000Z"));
    const doc = reminderDoc({
      nextFireAt: new Date(FIRE),
      schedule: {
        type: "daily",
        times: ["09:00"],
        startDate: new Date("2026-01-01T00:00:00.000Z"),
        endDate: new Date("2026-11-24T03:30:00.000Z"),
      },
    });

    await advanceReminderAfterFire(doc as never, FIRE);

    expect(doc.nextFireAt).toBeNull();
  });
});

describe("listReminders", () => {
  it("returns the customer's reminders as an envelope, newest first", async () => {
    vi.mocked(V2Reminder.find).mockReturnValue(listQuery([reminderDoc()]) as never);

    const result = await listReminders(CUSTOMER_ID);

    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toMatchObject({ id: REMINDER_ID, label: "Blood pressure" });
    expect(V2Reminder.find).toHaveBeenCalledWith({ customerId: CUSTOMER_ID, portal: "customer" });
  });
});

describe("log redaction", () => {
  it("never writes the label or the medicine id to a log line", async () => {
    vi.mocked(V2Reminder.create).mockResolvedValue(reminderDoc() as never);

    await createReminder(CUSTOMER_ID, createInput);

    expect(log.info).toHaveBeenCalled();
    const [payload] = log.info.mock.calls[0] as [Record<string, unknown>];
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain("Blood pressure");
    expect(serialized).not.toContain(MED_A);
    expect(payload.reminderId).toBe(REMINDER_ID);
  });
});
