import { getNodeEnv } from "../../../config/env";
import { logger } from "../../../utils/logger";
import { deactivateStaleDeviceTokens } from "./device.service";
import { advanceReminderAfterFire, processReminderFire } from "./reminder.service";
import { CUSTOMER_PORTAL, V2Reminder } from "./models";

/**
 * Background reminder sweeper.
 *
 * A reminder only fires because something wakes up to look for it. The tick selects unpaused
 * reminders whose precomputed `nextFireAt` has arrived, hands each to `processReminderFire` — the
 * single delivery path, which claims the fire before sending and therefore drops duplicates — and
 * then advances the reminder. The same tick retires device tokens the platform has not seen, so a
 * dead installation stops being a delivery target.
 *
 * The interval is the published `REMINDER_SCHEDULING_TARGET_SECONDS` (60): a dose is claimed within
 * a minute of its scheduled instant. The sweep is safe to run concurrently — the durable
 * `(reminderId, fireAt)` event index is the idempotency key, so two instances racing the same fire
 * send once.
 *
 * Contract: shared/src/v2/reminder.ts · PLAN-CONSUMER.md §3 Phase 7
 */

/** `REMINDER_SCHEDULING_TARGET_SECONDS`: a fire is picked up within one minute of its instant. */
const SWEEP_INTERVAL_MS = 60_000;

/** A tick handles a bounded batch; the next tick continues, so a backlog never spikes memory. */
const SWEEP_BATCH_SIZE = 200;

let timer: NodeJS.Timeout | undefined;

/**
 * One sweep, with failures logged rather than thrown so a bad tick cannot kill the process. Each
 * reminder is isolated: a single failing reminder must not starve the rest of the batch.
 */
export async function runReminderSweepOnce(now: Date = new Date()): Promise<void> {
  try {
    const nowIso = now.toISOString();

    // `$ne: null` matters: in BSON ordering a null sorts below every date, so a bare `$lte` would
    // also match a reminder whose schedule has ended.
    const due = await V2Reminder.find({
      portal: CUSTOMER_PORTAL,
      paused: false,
      nextFireAt: { $ne: null, $lte: now },
    })
      .sort({ nextFireAt: 1 })
      .limit(SWEEP_BATCH_SIZE);

    for (const reminder of due) {
      const fireAt = reminder.nextFireAt;
      if (!fireAt) continue;
      const fireAtIso = new Date(fireAt).toISOString();

      try {
        // Claim then advance: the claim is the idempotency key, the advance says what is next.
        await processReminderFire(reminder, fireAtIso, nowIso);
        await advanceReminderAfterFire(reminder, fireAtIso);
      } catch (error) {
        logger.error({ err: error, reminderId: reminder._id.toString() }, "Reminder fire failed");
      }
    }

    const retired = await deactivateStaleDeviceTokens(now);
    if (due.length > 0 || retired > 0) {
      logger.info({ due: due.length, retired }, "Reminder sweep");
    }
  } catch (error) {
    logger.error({ err: error }, "Reminder sweep failed");
  }
}

/** Starts the periodic sweep. Returns a stop function; disabled under test. */
export function startReminderSweeper(): () => void {
  if (getNodeEnv() === "test" || timer) return stopReminderSweeper;
  timer = setInterval(() => void runReminderSweepOnce(), SWEEP_INTERVAL_MS);
  // The sweep must not be the only thing keeping the process alive.
  timer.unref?.();
  return stopReminderSweeper;
}

export function stopReminderSweeper(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = undefined;
}
