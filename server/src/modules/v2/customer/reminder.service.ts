import {
  PortalError,
  REMINDER_CHANNEL_FALLBACK_ORDER,
  REMINDER_USER_SAFETY_CAP,
  buildReminderMessage,
  computeNextReminderFire,
  isStaleReminderFire,
  isWithinReminderQuietHours,
  redact,
  type CreateReminder,
  type ReminderChannel,
  type ReminderDto,
  type ReminderEventState,
  type ReminderListDto,
  type ReminderSchedule,
  type UpdateReminder,
} from "@amicure/shared";
import { requireZoneFlag } from "../../../config/flags";
import { getNotificationProvider } from "../../../providers";
import { logger } from "../../../utils/logger";
import { isReminderChannelPurpose, requireOwnedConsent, resolveConsentedChannels } from "./consent.service";
import {
  CUSTOMER_PORTAL,
  V2Customer,
  V2CustomerAddress,
  V2DeviceToken,
  V2Reminder,
  V2ReminderEvent,
  type IV2Reminder,
  type IV2ReminderEvent,
  type IV2ReminderSchedule,
} from "./models";

/**
 * Owned medicine reminders (V2-C-07).
 *
 * Four rules hold the surface together:
 *
 *  1. **Owner-scoped by construction.** Every read and write carries `customerId` in the query, so a
 *     foreign reminder id answers `NOT_FOUND` rather than being edited.
 *  2. **The server never suggests a dosage.** A reminder mirrors the schedule the customer supplied
 *     (`REMINDER_DOSAGE_POLICY`); `nextFireAt` is pure calendar arithmetic from that schedule.
 *  3. **Delivery is idempotent by construction.** A fire is claimed by inserting a
 *     `(reminderId, fireAt)` event — the durable form of `reminderFireKey` — *before* any send, so a
 *     worker restart or a retry finds the row and drops the duplicate instead of sending twice.
 *  4. **Nothing identifying reaches a log.** A mutation logs no label and no schedule, so a
 *     medicine name cannot leak into telemetry.
 *
 * `FLAG_REMINDERS` gates the whole surface and is release-blocked on the FCM/WhatsApp/DLT approvals
 * and consent text (B8), so in production reminder creation refuses with `FLAG_DISABLED`.
 *
 * Contract: shared/src/v2/reminder.ts · PLAN-CONSUMER.md §3 Phase 7
 */

// ─── Ownership, DTOs and the zone gate ───────────────────────────────────────

function toStoredSchedule(schedule: ReminderSchedule): IV2ReminderSchedule {
  return {
    type: schedule.type,
    times: [...schedule.times],
    ...(schedule.weekdays?.length ? { weekdays: [...schedule.weekdays] } : {}),
    ...(schedule.intervalDays !== undefined ? { intervalDays: schedule.intervalDays } : {}),
    startDate: new Date(schedule.startDate),
    endDate: schedule.endDate ? new Date(schedule.endDate) : null,
  };
}

function toContractSchedule(stored: IV2ReminderSchedule): ReminderSchedule {
  return {
    type: stored.type,
    times: stored.times,
    ...(stored.weekdays?.length ? { weekdays: stored.weekdays } : {}),
    ...(stored.intervalDays !== undefined ? { intervalDays: stored.intervalDays } : {}),
    startDate: stored.startDate.toISOString(),
    ...(stored.endDate ? { endDate: stored.endDate.toISOString() } : {}),
  };
}

function toReminderDto(reminder: IV2Reminder): ReminderDto {
  return {
    id: reminder._id.toString(),
    medicineId: reminder.medicineId.toString(),
    label: reminder.label,
    schedule: toContractSchedule(reminder.schedule),
    refillReminderEnabled: reminder.refillReminderEnabled,
    paused: reminder.paused,
    nextFireAt: reminder.nextFireAt ? reminder.nextFireAt.toISOString() : null,
    createdAt: reminder.createdAt.toISOString(),
    updatedAt: reminder.updatedAt.toISOString(),
  };
}

/** A log line about a reminder mutation, deliberately free of the label and the schedule. */
function logReminderMutation(action: string, reminder: IV2Reminder): void {
  logger.info(
    redact({
      action,
      reminderId: reminder._id.toString(),
      refillReminderEnabled: reminder.refillReminderEnabled,
      paused: reminder.paused,
    }) as Record<string, unknown>,
    "reminder mutation",
  );
}

/**
 * A reminder is zone-scoped, so the zone is the customer's default delivery address pin code — the
 * same pilot key the other zone flags use (B6). No address means no zone, and a zone flag that
 * cannot be on is refused rather than assumed.
 */
async function requireReminderZone(customerId: string): Promise<string> {
  const address = await V2CustomerAddress.findOne({
    customerId,
    portal: CUSTOMER_PORTAL,
  })
    .sort({ isDefault: -1, createdAt: 1 })
    .lean<{ zipCode?: string } | null>();

  if (!address?.zipCode) {
    throw new PortalError(
      "FLAG_DISABLED",
      "Reminders need a delivery address in a supported zone.",
    );
  }

  await requireZoneFlag(address.zipCode, "FLAG_REMINDERS");
  return address.zipCode;
}

/** Ownership is part of the query, so a foreign id cannot produce a document. */
async function loadOwnedReminder(
  customerId: string,
  reminderId: string,
): Promise<IV2Reminder> {
  const reminder = await V2Reminder.findOne({
    _id: reminderId,
    customerId,
    portal: CUSTOMER_PORTAL,
  });
  if (!reminder) {
    throw new PortalError("NOT_FOUND", "This reminder was not found.");
  }
  return reminder;
}

/** The next fire strictly after now, or `null` when the reminder is paused or its schedule ended. */
function nextFireFor(reminder: IV2Reminder, fromIso: string): Date | null {
  if (reminder.paused) return null;
  const iso = computeNextReminderFire(toContractSchedule(reminder.schedule), fromIso);
  return iso ? new Date(iso) : null;
}

// ─── Owned CRUD ──────────────────────────────────────────────────────────────

export async function listReminders(customerId: string): Promise<ReminderListDto> {
  await requireReminderZone(customerId);

  const reminders = await V2Reminder.find({ customerId, portal: CUSTOMER_PORTAL })
    .sort({ createdAt: -1 })
    .lean<IV2Reminder[]>();

  return { data: reminders.map(toReminderDto) };
}

export async function getReminder(customerId: string, reminderId: string): Promise<ReminderDto> {
  await requireReminderZone(customerId);
  return toReminderDto(await loadOwnedReminder(customerId, reminderId));
}

export async function createReminder(
  customerId: string,
  input: CreateReminder,
): Promise<ReminderDto> {
  await requireReminderZone(customerId);

  const stored = await V2Reminder.countDocuments({ customerId, portal: CUSTOMER_PORTAL });
  if (stored >= REMINDER_USER_SAFETY_CAP) {
    throw new PortalError(
      "VALIDATION_ERROR",
      `A maximum of ${REMINDER_USER_SAFETY_CAP} reminders can be stored.`,
      [{ path: "reminders", message: "Reminder limit reached." }],
    );
  }

  // The named consent must belong to the caller and cover reminder delivery. A consent for an
  // unrelated purpose (e.g. location collection) does not authorise a reminder channel.
  const consent = await requireOwnedConsent(customerId, input.consentId);
  if (!consent.granted || !isReminderChannelPurpose(consent.purpose)) {
    throw new PortalError("VALIDATION_ERROR", "The request is not valid.", [
      {
        path: "consentId",
        message: "A granted reminder-channel consent is required.",
      },
    ]);
  }

  const firstFire = computeNextReminderFire(input.schedule, new Date().toISOString());

  const created = await V2Reminder.create({
    portal: CUSTOMER_PORTAL,
    customerId,
    medicineId: input.medicineId,
    label: input.label,
    schedule: toStoredSchedule(input.schedule),
    refillReminderEnabled: input.refillReminderEnabled,
    paused: false,
    consentId: input.consentId,
    nextFireAt: firstFire ? new Date(firstFire) : null,
  });

  logReminderMutation("reminder.created", created);
  return toReminderDto(created);
}

export async function updateReminder(
  customerId: string,
  reminderId: string,
  input: UpdateReminder,
): Promise<ReminderDto> {
  await requireReminderZone(customerId);

  // Ownership is checked before the write, so a foreign id is answered rather than modified.
  const existing = await loadOwnedReminder(customerId, reminderId);

  if (input.label !== undefined) existing.label = input.label;
  if (input.refillReminderEnabled !== undefined) {
    existing.refillReminderEnabled = input.refillReminderEnabled;
  }
  if (input.schedule !== undefined) existing.schedule = toStoredSchedule(input.schedule);
  if (input.paused !== undefined) existing.paused = input.paused;

  // Pausing clears the next fire; resuming or re-scheduling recomputes it.
  existing.nextFireAt = nextFireFor(existing, new Date().toISOString());
  await existing.save();

  logReminderMutation("reminder.updated", existing);
  return toReminderDto(existing);
}

export async function deleteReminder(customerId: string, reminderId: string): Promise<void> {
  await requireReminderZone(customerId);

  const result = await V2Reminder.deleteOne({
    _id: reminderId,
    customerId,
    portal: CUSTOMER_PORTAL,
  });
  if (result.deletedCount === 0) {
    throw new PortalError("NOT_FOUND", "This reminder was not found.");
  }
}

// ─── Delivery ────────────────────────────────────────────────────────────────

export interface ReminderFireOutcome {
  state: ReminderEventState;
  /** True when this fire was already claimed — no message was sent by this run. */
  duplicate: boolean;
  channel: ReminderChannel | null;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: number }).code === 11000
  );
}

/**
 * Where a channel would deliver to: the most recently seen active device token for push, or the
 * account phone number for WhatsApp/SMS. `null` means the channel has no target right now.
 */
async function resolveRecipient(
  customerId: string,
  channel: ReminderChannel,
): Promise<string | null> {
  if (channel === "push") {
    const device = await V2DeviceToken.findOne({
      customerId,
      portal: CUSTOMER_PORTAL,
      active: true,
    }).sort({ lastSeenAt: -1 });
    return device ? device.token : null;
  }

  const customer = await V2Customer.findOne({ _id: customerId, portal: CUSTOMER_PORTAL }).lean<{
    phone?: string;
  } | null>();
  return customer?.phone ?? null;
}

/**
 * The consented channel highest in the fallback order that also has a target right now. Consent
 * alone is not enough — a consented channel with no device or phone simply falls through.
 */
async function selectDeliverableChannel(
  customerId: string,
  consented: ReadonlySet<ReminderChannel>,
): Promise<{ channel: ReminderChannel; to: string } | null> {
  for (const channel of REMINDER_CHANNEL_FALLBACK_ORDER) {
    if (!consented.has(channel)) continue;
    const to = await resolveRecipient(customerId, channel);
    if (to) return { channel, to };
  }
  return null;
}

async function finalizeEvent(
  claim: IV2ReminderEvent,
  state: ReminderEventState,
  channel: ReminderChannel | null,
  reason: string | null,
): Promise<void> {
  claim.state = state;
  claim.channel = channel;
  claim.reason = reason;
  await claim.save();

  // No reminder content, no recipient and no token in the line.
  logger.info(
    redact({
      action: "reminder.fire",
      reminderId: claim.reminderId.toString(),
      state,
      channel,
      reason,
    }) as Record<string, unknown>,
    "reminder delivery",
  );
}

/**
 * Process one scheduled fire for one reminder.
 *
 * The claim is inserted first: the unique `(reminderId, fireAt)` index is the durable idempotency
 * key, so a restart or a retry that reaches the same fire finds the row and drops the duplicate
 * rather than sending twice. The reminder's `nextFireAt` is advanced by the caller
 * (`advanceReminderAfterFire`) so the two concerns — "did this dose go out" and "what is next" —
 * stay separate.
 */
export async function processReminderFire(
  reminder: IV2Reminder,
  fireAtIso: string,
  nowIso: string,
): Promise<ReminderFireOutcome> {
  let claim: IV2ReminderEvent;
  try {
    claim = await V2ReminderEvent.create({
      reminderId: reminder._id,
      customerId: reminder.customerId,
      fireAt: new Date(fireAtIso),
      state: "SCHEDULED",
      at: new Date(nowIso),
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      return { state: "SCHEDULED", duplicate: true, channel: null };
    }
    throw error;
  }

  // A dose reminder older than the drop window is discarded, never delivered late.
  if (isStaleReminderFire(fireAtIso, nowIso)) {
    await finalizeEvent(claim, "SKIPPED_STALE", null, "fire_at_too_old");
    return { state: "SKIPPED_STALE", duplicate: false, channel: null };
  }

  // Only refill reminders respect the IST quiet window; a dose reminder keeps its own time.
  if (reminder.refillReminderEnabled && isWithinReminderQuietHours(fireAtIso)) {
    await finalizeEvent(claim, "SKIPPED_QUIET_HOURS", null, "quiet_hours_ist");
    return { state: "SKIPPED_QUIET_HOURS", duplicate: false, channel: null };
  }

  const consented = await resolveConsentedChannels(reminder.customerId.toString());
  const target = await selectDeliverableChannel(reminder.customerId.toString(), consented);
  if (!target) {
    const reason = consented.size === 0 ? "no_consented_channel" : "no_delivery_target";
    await finalizeEvent(claim, "SKIPPED_OPT_OUT", null, reason);
    return { state: "SKIPPED_OPT_OUT", duplicate: false, channel: null };
  }

  const message = buildReminderMessage({ reminderId: reminder._id.toString() });
  try {
    await getNotificationProvider().send({
      channel: target.channel,
      to: target.to,
      title: message.title,
      body: message.body,
      data: message.data,
    });
    await finalizeEvent(claim, "SENT", target.channel, null);
    return { state: "SENT", duplicate: false, channel: target.channel };
  } catch (error) {
    const reason =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code: unknown }).code)
        : "send_failed";
    await finalizeEvent(claim, "FAILED", target.channel, reason);
    return { state: "FAILED", duplicate: false, channel: target.channel };
  }
}

/**
 * Advance a reminder past the fire that was just handled. Guarded so a duplicate sweep run — or a
 * restart that re-selects the same fire — cannot advance `nextFireAt` twice, and so a reminder whose
 * schedule has ended stops firing (`nextFireAt` becomes `null`).
 */
export async function advanceReminderAfterFire(
  reminder: IV2Reminder,
  fireAtIso: string,
): Promise<void> {
  const current = reminder.nextFireAt ? new Date(reminder.nextFireAt).getTime() : null;
  if (current === null) return;
  if (current > new Date(fireAtIso).getTime()) return;

  reminder.nextFireAt = nextFireFor(reminder, new Date().toISOString());
  await reminder.save();
}
