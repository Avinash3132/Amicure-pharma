import { describe, expect, it } from "vitest";
import {
  REMINDER_CHANNEL_CONSENT_PURPOSE,
  REMINDER_CHANNEL_FALLBACK_ORDER,
  REMINDER_DOSAGE_POLICY,
  REMINDER_MAX_DAILY_TIMES,
  REMINDER_MESSAGE_COPY,
  REMINDER_MESSAGE_COPY_SOURCE,
  REMINDER_REORDER_LINK,
  REMINDER_USER_CAP_SOURCE,
  REMINDER_USER_SAFETY_CAP,
  ReminderScheduleSchema,
  UPDATE_REMINDER_EMPTY_MESSAGE,
  UpdateReminderSchema,
  buildReminderMessage,
  computeNextReminderFire,
  isStaleReminderFire,
  isWithinReminderQuietHours,
  reminderFireKey,
  selectReminderChannel,
  type ReminderChannel,
  type ReminderSchedule,
} from "./reminder";

/**
 * V2-C-07: the reminder scheduling, quiet-hours and channel-selection contract.
 *
 * IST is a fixed +05:30 offset, so every instant below is stated in UTC: IST 09:00 is
 * `T03:30Z` the same calendar day. 2026-11-24 is a Tuesday, 2026-11-30 a Monday, and
 * 2026-01-01 a Thursday.
 */

const START = "2026-01-01T00:00:00.000Z";

function schedule(overrides: Partial<ReminderSchedule> = {}): ReminderSchedule {
  return {
    type: "daily",
    times: ["09:00"],
    startDate: START,
    ...overrides,
  } as ReminderSchedule;
}

describe("computeNextReminderFire", () => {
  it("returns the next IST time later the same day", () => {
    // From IST 05:30 the 09:00 dose is still ahead.
    expect(computeNextReminderFire(schedule(), "2026-11-24T00:00:00.000Z")).toBe(
      "2026-11-24T03:30:00.000Z",
    );
  });

  it("fires strictly after `from`, so an exact hit advances to the next day", () => {
    expect(computeNextReminderFire(schedule(), "2026-11-24T03:30:00.000Z")).toBe(
      "2026-11-25T03:30:00.000Z",
    );
  });

  it("rolls to the next day once every configured time has passed", () => {
    // IST 09:30 — the 09:00 dose has gone.
    expect(computeNextReminderFire(schedule(), "2026-11-24T04:00:00.000Z")).toBe(
      "2026-11-25T03:30:00.000Z",
    );
  });

  it("honours the second of up to six daily times", () => {
    const twice = schedule({ times: ["09:00", "21:00"] });
    // IST 10:00 → the 21:00 dose.
    expect(computeNextReminderFire(twice, "2026-11-24T04:30:00.000Z")).toBe(
      "2026-11-24T15:30:00.000Z",
    );
    // IST 22:00 → tomorrow 09:00.
    expect(computeNextReminderFire(twice, "2026-11-24T16:30:00.000Z")).toBe(
      "2026-11-25T03:30:00.000Z",
    );
  });

  it("skips days outside the weekday set (0 = Sunday)", () => {
    const mondays = schedule({ type: "weekday", weekdays: [1] });
    // 2026-11-24 is a Tuesday → the next Monday is 2026-11-30.
    expect(computeNextReminderFire(mondays, "2026-11-24T00:00:00.000Z")).toBe(
      "2026-11-30T03:30:00.000Z",
    );
  });

  it("anchors an every-N-days schedule to startDate", () => {
    const everyThree = schedule({ type: "every_n_days", intervalDays: 3 });
    // 327 days after start is a multiple of 3, so today fires…
    expect(computeNextReminderFire(everyThree, "2026-11-24T00:00:00.000Z")).toBe(
      "2026-11-24T03:30:00.000Z",
    );
    // …and after it has passed the next matching day is three days later.
    expect(computeNextReminderFire(everyThree, "2026-11-24T04:00:00.000Z")).toBe(
      "2026-11-27T03:30:00.000Z",
    );
  });

  it("returns null once the schedule has ended", () => {
    const ended = schedule({ endDate: "2026-11-24T03:30:00.000Z" });
    expect(computeNextReminderFire(ended, "2026-11-24T04:00:00.000Z")).toBeNull();
  });

  it("never fires before startDate", () => {
    const future = schedule({ startDate: "2026-11-24T03:30:00.000Z" });
    expect(computeNextReminderFire(future, "2026-11-20T00:00:00.000Z")).toBe(
      "2026-11-24T03:30:00.000Z",
    );
  });
});

describe("quiet hours and staleness", () => {
  it("treats the wrapping IST window 21:00→08:00 as quiet", () => {
    expect(isWithinReminderQuietHours("2026-11-24T17:00:00.000Z")).toBe(true); // IST 22:30
    expect(isWithinReminderQuietHours("2026-11-24T01:30:00.000Z")).toBe(true); // IST 07:00
    expect(isWithinReminderQuietHours("2026-11-24T02:30:00.000Z")).toBe(false); // IST 08:00
    expect(isWithinReminderQuietHours("2026-11-24T06:30:00.000Z")).toBe(false); // IST 12:00
    expect(isWithinReminderQuietHours("2026-11-24T15:29:00.000Z")).toBe(false); // IST 20:59
  });

  it("drops a dose reminder older than the 15-minute window and nothing younger", () => {
    const fireAt = "2026-11-24T00:00:00.000Z";
    expect(isStaleReminderFire(fireAt, "2026-11-24T00:20:00.000Z")).toBe(true);
    expect(isStaleReminderFire(fireAt, "2026-11-24T00:05:00.000Z")).toBe(false);
    expect(isStaleReminderFire(fireAt, "2026-11-24T00:15:00.000Z")).toBe(false);
  });
});

describe("selectReminderChannel", () => {
  it("picks the highest consented channel in the fallback order", () => {
    expect(selectReminderChannel(new Set<ReminderChannel>(["sms"]))).toBe("sms");
    expect(selectReminderChannel(new Set<ReminderChannel>(["whatsapp", "sms"]))).toBe("whatsapp");
    expect(selectReminderChannel(new Set<ReminderChannel>(["push", "sms"]))).toBe("push");
  });

  it("returns null when nothing is consented", () => {
    expect(selectReminderChannel(new Set<ReminderChannel>())).toBeNull();
  });

  it("orders push → whatsapp → sms", () => {
    expect([...REMINDER_CHANNEL_FALLBACK_ORDER]).toEqual(["push", "whatsapp", "sms"]);
  });
});

describe("UpdateReminderSchema", () => {
  it("rejects an empty update with the single-sourced message", () => {
    const result = UpdateReminderSchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toBe(UPDATE_REMINDER_EMPTY_MESSAGE);
    }
  });

  it("accepts a pause toggle", () => {
    expect(UpdateReminderSchema.safeParse({ paused: true }).success).toBe(true);
  });

  it("accepts a schedule replacement", () => {
    expect(UpdateReminderSchema.safeParse({ schedule: schedule() }).success).toBe(true);
  });
});

describe("ReminderScheduleSchema", () => {
  it("bounds the daily times at six", () => {
    const times = Array.from({ length: REMINDER_MAX_DAILY_TIMES + 1 }, () => "09:00");
    expect(ReminderScheduleSchema.safeParse(schedule({ times }).valueOf()).success).toBe(false);
  });

  it("requires weekdays for a weekday schedule", () => {
    expect(ReminderScheduleSchema.safeParse({ ...schedule(), type: "weekday" }).success).toBe(false);
  });

  it("requires intervalDays for an every-N-days schedule", () => {
    expect(ReminderScheduleSchema.safeParse({ ...schedule(), type: "every_n_days" }).success).toBe(
      false,
    );
  });
});

describe("Phase 7 published constants", () => {
  it("marks the un- Guide-sourced values as UNRESOLVED rather than inventing them", () => {
    expect(REMINDER_USER_CAP_SOURCE).toBe("UNRESOLVED");
    expect(REMINDER_MESSAGE_COPY_SOURCE).toBe("UNRESOLVED");
    expect(REMINDER_USER_SAFETY_CAP).toBeGreaterThan(0);
  });

  it("binds each channel to its own consent purpose", () => {
    expect(REMINDER_CHANNEL_CONSENT_PURPOSE).toEqual({
      push: "reminders_push",
      whatsapp: "reminders_whatsapp",
      sms: "reminders_sms",
    });
  });

  it("never suggests a dosage", () => {
    expect(REMINDER_DOSAGE_POLICY.suggestsDosage).toBe(false);
    expect(REMINDER_DOSAGE_POLICY.derivesRefillFromSuppliedInputsOnly).toBe(true);
  });

  it("opens a reviewed cart and never places an order automatically", () => {
    expect(REMINDER_REORDER_LINK.opensReviewedCart).toBe(true);
    expect(REMINDER_REORDER_LINK.autoPlacesOrder).toBe(false);
  });

  it("sends a discreet body that carries no medicine name", () => {
    const message = buildReminderMessage({ reminderId: "64b7f1c2a1d3e4f5a6b7c8d9" });
    expect(message.title).toBe(REMINDER_MESSAGE_COPY.title);
    expect(message.body).toBe(REMINDER_MESSAGE_COPY.discreetBody);
    expect(message.data).toEqual({ reminderId: "64b7f1c2a1d3e4f5a6b7c8d9" });
    expect(message.body.toLowerCase()).not.toContain("mg");
  });

  it("keeps the fire key stable so a retry maps to one identity", () => {
    expect(reminderFireKey("r1", "2026-11-24T03:30:00.000Z")).toBe(
      reminderFireKey("r1", "2026-11-24T03:30:00.000Z"),
    );
    expect(reminderFireKey("r1", "2026-11-24T03:30:00.000Z")).not.toBe(
      reminderFireKey("r1", "2026-11-25T03:30:00.000Z"),
    );
  });
});
