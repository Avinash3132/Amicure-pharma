import { getNodeEnv } from "../../../config/env";
import { logger } from "../../../utils/logger";
import { expirePaymentHolds } from "./order.service";

/**
 * Background hold-expiry sweeper.
 *
 * The 15-minute payment hold must actually end: with no caller, an abandoned order would keep
 * its stock reserved forever. `expirePaymentHolds` is written as an atomic claim per order, so
 * every instance may run this concurrently without double-releasing.
 *
 * Contract: docs/v2/PLAN-CONSUMER.md §3 Phase 4 ("hold expiry/release").
 */

/** The hold is minute-granular, so a one-minute tick loses nothing and stays cheap. */
const SWEEP_INTERVAL_MS = 60_000;

let timer: NodeJS.Timeout | undefined;

/** One sweep, with failures logged rather than thrown so a bad tick cannot kill the process. */
export async function runHoldSweepOnce(): Promise<void> {
  try {
    const { expired, released } = await expirePaymentHolds();
    if (expired > 0) logger.info({ expired, released }, "Expired payment holds");
  } catch (error) {
    logger.error({ err: error }, "Payment hold sweep failed");
  }
}

/** Starts the periodic sweep. Returns a stop function; disabled under test. */
export function startHoldSweeper(): () => void {
  if (getNodeEnv() === "test" || timer) return stopHoldSweeper;
  timer = setInterval(() => void runHoldSweepOnce(), SWEEP_INTERVAL_MS);
  // The sweep must not be the only thing keeping the process alive.
  timer.unref?.();
  return stopHoldSweeper;
}

export function stopHoldSweeper(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = undefined;
}
