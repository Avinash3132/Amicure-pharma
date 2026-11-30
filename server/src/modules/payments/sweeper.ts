import { getNodeEnv } from "../../config/env";
import { logger } from "../../utils/logger";
import { PaymentService } from "./service";

/**
 * Nightly payment reconciliation sweep (Phase 8 / V1-705).
 *
 * `PaymentService.reconcilePayments` is read-only, so every instance may run this concurrently
 * without racing. A mismatch is a monitoring signal, never an automatic money movement —
 * remediation stays an explicit admin action.
 *
 * The schedule is a plain interval rather than a queue: the repository has no queue runtime, and
 * a queue would add an operational dependency for one low-frequency read.
 */

/** Daily. Reconciliation is a settlement-hygiene check, not a latency-sensitive path. */
const SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;

let timer: NodeJS.Timeout | undefined;

/** One sweep, with failures logged rather than thrown so a bad tick cannot kill the process. */
export async function runReconciliationSweepOnce(): Promise<void> {
  try {
    const { checked, mismatches } = await PaymentService.reconcilePayments();
    if (mismatches.length > 0) {
      logger.warn({ checked, mismatches }, "Payment reconciliation found mismatches");
    }
  } catch (error) {
    logger.error({ err: error }, "Payment reconciliation sweep failed");
  }
}

/** Starts the periodic sweep. Returns a stop function; disabled under test. */
export function startPaymentReconciliationSweeper(): () => void {
  if (getNodeEnv() === "test" || timer) return stopPaymentReconciliationSweeper;
  timer = setInterval(() => void runReconciliationSweepOnce(), SWEEP_INTERVAL_MS);
  // The sweep must not be the only thing keeping the process alive.
  timer.unref?.();
  return stopPaymentReconciliationSweeper;
}

export function stopPaymentReconciliationSweeper(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = undefined;
}
