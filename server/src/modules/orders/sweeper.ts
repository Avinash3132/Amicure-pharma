import { getNodeEnv } from "../../config/env";
import { logger } from "../../utils/logger";
import { OrderService } from "./service";

/**
 * Unpaid-hold expiry sweep (Phase 7 / V1-605).
 *
 * An online order that is never paid sits in `PENDING_PAYMENT` holding reserved stock until its
 * 15-minute window lapses. `OrderService.expireHolds` transitions each due order to `EXPIRED` and
 * returns the reserved units to the shelf. The state change is gated on the order still being
 * `PENDING_PAYMENT` *and* still due, so concurrent sweeps cannot double-release.
 *
 * The schedule is a plain interval rather than a queue: the repository has no queue runtime, and a
 * queue would add an operational dependency for one short, idempotent update.
 */

/** Short enough that a lapsed hold frees stock promptly, long enough not to busy-poll. */
const SWEEP_INTERVAL_MS = 60 * 1000;

let timer: NodeJS.Timeout | undefined;

/** One sweep, with failures logged rather than thrown so a bad tick cannot kill the process. */
export async function runHoldExpirySweepOnce(now: Date = new Date()): Promise<number> {
  try {
    const expired = await OrderService.expireHolds(now);
    if (expired > 0) {
      logger.info({ expired }, "Expired unpaid order holds and released their reservations");
    }
    return expired;
  } catch (error) {
    logger.error({ err: error }, "Unpaid-hold expiry sweep failed");
    return 0;
  }
}

/** Starts the periodic sweep. Returns a stop function; disabled under test. */
export function startHoldExpirySweeper(): () => void {
  if (getNodeEnv() === "test" || timer) return stopHoldExpirySweeper;
  timer = setInterval(() => void runHoldExpirySweepOnce(), SWEEP_INTERVAL_MS);
  // The sweep must not be the only thing keeping the process alive.
  timer.unref?.();
  return stopHoldExpirySweeper;
}

export function stopHoldExpirySweeper(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = undefined;
}
