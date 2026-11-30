import { type OrderStateChangedPayload, type PaymentStatusDto } from "@amicure/shared";
import { buildRealtimeEnvelope, emitToPortal, orderRoom, setOrderAccessPredicate } from "../../../realtime/server";
import { logger } from "../../../utils/logger";
import { loadOwnedOrder, toOrderSummaryDto } from "./dto";
import { type IV2Order } from "./models";

/**
 * Order realtime wiring (V2-C-05).
 *
 * Two responsibilities, both deliberately kept out of the order service:
 *
 *  1. **Ownership predicate.** Order-room access is deny-all until the order service registers
 *     it (`docs/v2/SHARED-BACKEND-CONTRACT.md` §5). The predicate reuses `loadOwnedOrder`, whose
 *     ownership is part of the query, so a socket can only join the room of an order it owns.
 *  2. **Post-commit emission.** The order state machines own the truth; this module turns a
 *     committed document into an envelope. `seq` is the order's `version`, which already increments
 *     on every guarded write, so ordering cannot regress.
 *
 * Emission never fails the request: a realtime hiccup is a monitoring problem, and REST remains
 * authoritative (`REALTIME_GAP_POLICY.restIsAuthoritative`). This mirrors the audit writer.
 *
 * Contract: shared/src/v2/realtime.ts · docs/v2/SHARED-BACKEND-CONTRACT.md §5
 */

/**
 * Binds the customer half of order-room access.
 *
 * The predicate slot is single-valued, so a later portal registering its own rules replaces this
 * one; that is why only the customer branch is answered here and every other portal stays denied.
 */
export function registerOrderRealtimeAccess(): void {
  setOrderAccessPredicate(async (identity, orderId) => {
    if (identity.portal !== "customer") return false;
    try {
      await loadOwnedOrder(identity.userId, orderId);
      return true;
    } catch {
      // A foreign or missing order is simply not joinable; never an error to the socket.
      return false;
    }
  });
}

function emit(room: string, event: Parameters<typeof buildRealtimeEnvelope>[0]): void {
  try {
    emitToPortal("customer", room, buildRealtimeEnvelope(event));
  } catch (error) {
    logger.warn({ err: error, event: event.event, room }, "Realtime emit failed");
  }
}

/** The minimized order DTO changed (items, totals, offer, delivery). */
export function emitOrderUpdated(order: IV2Order): void {
  emit(orderRoom(order._id.toString()), {
    event: "v2:order.updated",
    seq: order.version,
    orderId: order._id.toString(),
    data: toOrderSummaryDto(order),
  });
}

/** A guarded order transition committed. */
export function emitOrderStateChanged(order: IV2Order): void {
  const payload: OrderStateChangedPayload = {
    orderId: order._id.toString(),
    state: order.state,
    version: order.version,
  };
  emit(orderRoom(order._id.toString()), {
    event: "v2:order.state_changed",
    seq: order.version,
    orderId: order._id.toString(),
    data: payload,
  });
}

/** The payment state committed. The order carries the sequence, so payment and order stay ordered. */
export function emitPaymentUpdated(order: IV2Order, status: PaymentStatusDto): void {
  emit(orderRoom(order._id.toString()), {
    event: "v2:payment.updated",
    seq: order.version,
    orderId: order._id.toString(),
    data: status,
  });
}
