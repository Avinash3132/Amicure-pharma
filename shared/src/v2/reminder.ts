import { z } from "zod";
import { MongoIdSchema } from "./base";

/**
 * Reminders, consent and channel delivery.
 *
 * The Consumer prompt owns scheduling and delivery. Provider approvals (FCM,
 * WhatsApp/DLT) are external and remain unverified, so `FLAG_REMINDERS` stays OFF.
 *
 * Contract owner: Consumer (V2-C-02). Frozen after Phase 2.
 */

export const REMINDER_MAX_DAILY_TIMES = 6;
export const REMINDER_MAX_TIMES_PER_DAY_IST = REMINDER_MAX_DAILY_TIMES;
/** A dose reminder older than this is dropped rather than delivered late. */
export const REMINDER_STALE_DROP_MINUTES = 15;
/** Scheduling precision target. */
export const REMINDER_SCHEDULING_TARGET_SECONDS = 60;
/** Default quiet hours for refill reminders, Asia/Kolkata. */
export const REMINDER_QUIET_HOURS_IST = { start: 21, end: 8 } as const;

/** IST is a fixed +05:30 offset — no DST. */
export const IST_OFFSET_MINUTES = 330;

export const ReminderScheduleTypeSchema = z.enum(["daily", "weekday", "every_n_days"]);
export type ReminderScheduleType = z.infer<typeof ReminderScheduleTypeSchema>;

export const ReminderChannelSchema = z.enum(["push", "whatsapp", "sms"]);
export type ReminderChannel = z.infer<typeof ReminderChannelSchema>;

/** Consented channel order. The server falls back in this order only. */
export const REMINDER_CHANNEL_FALLBACK_ORDER: readonly ReminderChannel[] = [
  "push",
  "whatsapp",
  "sms",
];

export const TimeOfDayIstSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:mm in IST");

export const ReminderScheduleSchema = z
  .object({
    type: ReminderScheduleTypeSchema,
    /** Up to six times per day, IST. */
    times: z.array(TimeOfDayIstSchema).min(1).max(REMINDER_MAX_DAILY_TIMES),
    /** For `weekday` schedules: 0 = Sunday. */
    weekdays: z.array(z.number().int().min(0).max(6)).optional(),
    /** For `every_n_days`. */
    intervalDays: z.number().int().min(1).max(90).optional(),
    startDate: z.string().datetime(),
    endDate: z.string().datetime().optional(),
  })
  .refine((value) => value.type !== "weekday" || (value.weekdays?.length ?? 0) > 0, {
    message: "A weekday schedule requires at least one weekday",
    path: ["weekdays"],
  })
  .refine((value) => value.type !== "every_n_days" || value.intervalDays !== undefined, {
    message: "An every-N-days schedule requires intervalDays",
    path: ["intervalDays"],
  });

export type ReminderSchedule = z.infer<typeof ReminderScheduleSchema>;

export const CreateReminderSchema = z.object({
  medicineId: MongoIdSchema,
  label: z.string().min(1).max(80),
  schedule: ReminderScheduleSchema,
  /** Refill reminders are derived from supplied dosage inputs; the server never suggests a dosage. */
  refillReminderEnabled: z.boolean().default(false),
  /** Consent token covering the channels used. */
  consentId: MongoIdSchema,
});
export type CreateReminder = z.infer<typeof CreateReminderSchema>;

export const ReminderDtoSchema = z.object({
  id: MongoIdSchema,
  medicineId: MongoIdSchema,
  label: z.string(),
  schedule: ReminderScheduleSchema,
  refillReminderEnabled: z.boolean(),
  paused: z.boolean(),
  nextFireAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ReminderDto = z.infer<typeof ReminderDtoSchema>;

export const ReminderEventStateSchema = z.enum([
  "SCHEDULED",
  "SENT",
  "FAILED",
  "SKIPPED_STALE",
  "SKIPPED_QUIET_HOURS",
  "SKIPPED_OPT_OUT",
]);
export type ReminderEventState = z.infer<typeof ReminderEventStateSchema>;

/**
 * Idempotency identity for a reminder fire. BullMQ jobs are keyed on this so a worker
 * restart or a retry can never double-send.
 */
export function reminderFireKey(reminderId: string, fireAtIso: string): string {
  return `reminder:${reminderId}:${fireAtIso}`;
}

// ─── Consent ─────────────────────────────────────────────────────────────────

export const ConsentPurposeSchema = z.enum([
  "reminders_push",
  "reminders_whatsapp",
  "reminders_sms",
  "regular_medicine_templates",
  "location_during_delivery",
]);
export type ConsentPurpose = z.infer<typeof ConsentPurposeSchema>;

export const ConsentRecordSchema = z.object({
  id: MongoIdSchema,
  purpose: ConsentPurposeSchema,
  granted: z.boolean(),
  /** Text shown to the user when consent was captured, stored verbatim for audit. */
  consentTextVersion: z.string(),
  grantedAt: z.string(),
  revokedAt: z.string().nullable(),
});
export type ConsentRecord = z.infer<typeof ConsentRecordSchema>;

export const UpsertConsentSchema = z.object({
  purpose: ConsentPurposeSchema,
  granted: z.boolean(),
  consentTextVersion: z.string(),
});

// ─── Device tokens ───────────────────────────────────────────────────────────

export const DevicePlatformSchema = z.enum(["web", "android", "ios"]);

export const RegisterDeviceSchema = z.object({
  token: z.string().min(10),
  platform: DevicePlatformSchema,
});

/** Location collection is bounded and consented; it is never continuous. */
export const LOCATION_COLLECTION_POLICY = {
  onlyWhileOnlineForDispatch: true,
  onlyDuringActiveDelivery: true,
  customerVisibleOnlyOutForDelivery: true,
  ttlSeconds: 60 * 60 * 24,
  requiresExplicitConsent: true,
  rateCheckMs: 5_000,
  maxAccuracyMeters: 100,
  maxSpeedMps: 40,
} as const;

/**
 * In-app / PWA guidance. We never promise background behaviour a platform does not
 * support, so the capability is reported rather than assumed.
 */
export const REMINDER_PLATFORM_CAPABILITIES = {
  web: {
    backgroundWhileClosed: false,
    requiresInstallForPush: true,
    note: "Push requires an installed PWA and user-granted notification permission.",
  },
  android: { backgroundWhileClosed: true, requiresInstallForPush: false, note: "" },
  ios: { backgroundWhileClosed: false, requiresInstallForPush: true, note: "Requires iOS 16.4+ installed PWA." },
} as const;

// ─── Phase 7: scheduling, caps and delivery (V2-C-07) ────────────────────────

/**
 * Per-account reminder cap. The Guide does not define one (blockers B1/B8), so this is a
 * defensive ceiling against unbounded growth, explicitly *not* a product rule.
 */
export const REMINDER_USER_CAP_SOURCE = "UNRESOLVED" as const;
export const REMINDER_USER_SAFETY_CAP = 50;

/** How far ahead `computeNextReminderFire` looks before giving up (covers `every_n_days` ≤ 90). */
export const REMINDER_SCHEDULE_HORIZON_DAYS = 366;

/** Channel → the consent purpose that must be granted before that channel may be used. */
export const REMINDER_CHANNEL_CONSENT_PURPOSE: Record<ReminderChannel, ConsentPurpose> = {
  push: "reminders_push",
  whatsapp: "reminders_whatsapp",
  sms: "reminders_sms",
};

/**
 * Reminder copy. The approved consent/wording is Guide- and provider-defined text (blocker B8),
 * so only the discreet default is published here. It never contains a medicine name, so a
 * lock-screen preview cannot leak what the customer is taking.
 */
export const REMINDER_MESSAGE_COPY_SOURCE = "UNRESOLVED" as const;
export const REMINDER_MESSAGE_COPY = {
  title: "Medicine reminder",
  discreetBody: "You have a medicine reminder. Open the app to see it.",
} as const;

/** The server never suggests a dosage; a refill reminder only mirrors supplied inputs. */
export const REMINDER_DOSAGE_POLICY = {
  suggestsDosage: false,
  derivesRefillFromSuppliedInputsOnly: true,
} as const;

/**
 * A reminder action opens a reviewed cart — the same revalidation path as `TEMPLATE_APPLY_FLOW`.
 * It never places an order by itself.
 */
export const REMINDER_REORDER_LINK = {
  opensReviewedCart: true,
  autoPlacesOrder: false,
} as const;

export const UPDATE_REMINDER_EMPTY_MESSAGE = "Provide at least one field to update." as const;

/**
 * Partial update of an owned reminder. At least one field must be present, otherwise the
 * request is a no-op a retry cannot be told apart from a real edit.
 *
 * `paused` is the pause/resume control (`true` = paused, `false` = resumed).
 */
export const UpdateReminderSchema = z
  .object({
    label: z.string().min(1).max(80).optional(),
    schedule: ReminderScheduleSchema.optional(),
    refillReminderEnabled: z.boolean().optional(),
    paused: z.boolean().optional(),
  })
  .refine((value) => Object.values(value).some((entry) => entry !== undefined), {
    message: UPDATE_REMINDER_EMPTY_MESSAGE,
  });
export type UpdateReminder = z.infer<typeof UpdateReminderSchema>;

export const ReminderListDtoSchema = z.object({ data: z.array(ReminderDtoSchema) });
export type ReminderListDto = z.infer<typeof ReminderListDtoSchema>;

export const DeviceTokenDtoSchema = z.object({
  id: MongoIdSchema,
  platform: DevicePlatformSchema,
  active: z.boolean(),
  lastSeenAt: z.string(),
});
export type DeviceTokenDto = z.infer<typeof DeviceTokenDtoSchema>;

/** `POST /devices` upserts by token, so re-registering the same token is not an error. */
export const DeviceRegistrationResultSchema = z.object({
  success: z.literal(true),
  device: DeviceTokenDtoSchema,
});
export type DeviceRegistrationResult = z.infer<typeof DeviceRegistrationResultSchema>;

// ─── Scheduling helpers ──────────────────────────────────────────────────────

/** IST is a fixed offset, so a UTC instant maps to one IST calendar day index. */
function istDayIndex(utcMs: number): number {
  return Math.floor((utcMs + IST_OFFSET_MINUTES * 60_000) / 86_400_000);
}

/** The UTC instant of an IST wall-clock time on a given IST day index. */
function istInstant(dayIndex: number, time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return dayIndex * 86_400_000 + (hours * 60 + minutes) * 60_000 - IST_OFFSET_MINUTES * 60_000;
}

/** 0 = Sunday, matching `ReminderScheduleSchema.weekdays`. Epoch day 0 was a Thursday. */
function istWeekday(dayIndex: number): number {
  return ((((dayIndex + 4) % 7) + 7) % 7);
}

/**
 * The first fire strictly after `fromIso`, or `null` when the schedule has ended or is
 * unbounded past the horizon. Dose reminders fire once per configured IST time; the caller
 * decides staleness and quiet hours, so this stays a pure calendar computation.
 */
export function computeNextReminderFire(
  schedule: ReminderSchedule,
  fromIso: string,
): string | null {
  const from = new Date(fromIso).getTime();
  const start = new Date(schedule.startDate).getTime();
  const end = schedule.endDate ? new Date(schedule.endDate).getTime() : null;
  const times = [...schedule.times].sort();
  const startDay = istDayIndex(start);
  const firstDay = Math.max(istDayIndex(from), startDay);
  const weekdays = new Set(schedule.weekdays ?? []);
  const intervalDays = schedule.intervalDays ?? 1;

  for (let day = firstDay; day <= firstDay + REMINDER_SCHEDULE_HORIZON_DAYS; day += 1) {
    if (schedule.type === "weekday" && !weekdays.has(istWeekday(day))) continue;
    if (schedule.type === "every_n_days" && (day - startDay) % intervalDays !== 0) continue;

    for (const time of times) {
      const instant = istInstant(day, time);
      if (instant <= from || instant < start) continue;
      if (end !== null && instant > end) return null;
      return new Date(instant).toISOString();
    }
  }
  return null;
}

/** True while IST wall-clock time sits inside the quiet window (which wraps midnight). */
export function isWithinReminderQuietHours(utcIso: string): boolean {
  const hour = new Date(new Date(utcIso).getTime() + IST_OFFSET_MINUTES * 60_000).getUTCHours();
  const { start, end } = REMINDER_QUIET_HOURS_IST;
  return start <= end ? hour >= start && hour < end : hour >= start || hour < end;
}

/** A reminder whose fire time is older than `REMINDER_STALE_DROP_MINUTES` is dropped, not sent late. */
export function isStaleReminderFire(fireAtIso: string, nowIso: string): boolean {
  return new Date(nowIso).getTime() - new Date(fireAtIso).getTime() > REMINDER_STALE_DROP_MINUTES * 60_000;
}

/** The consented channel highest in `REMINDER_CHANNEL_FALLBACK_ORDER`, or `null` if none. */
export function selectReminderChannel(
  consented: ReadonlySet<ReminderChannel>,
): ReminderChannel | null {
  return REMINDER_CHANNEL_FALLBACK_ORDER.find((channel) => consented.has(channel)) ?? null;
}

/** The discreet default body. Deliberately carries no medicine name. */
export function buildReminderMessage(input: {
  reminderId: string;
}): { title: string; body: string; data: Record<string, string> } {
  return {
    title: REMINDER_MESSAGE_COPY.title,
    body: REMINDER_MESSAGE_COPY.discreetBody,
    data: { reminderId: input.reminderId },
  };
}
