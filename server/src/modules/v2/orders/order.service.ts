import {
  PAYMENT_HOLD_MINUTES,
  PortalError,
  canCustomerCancel,
  canTransitionOrder,
  type ConfirmRerouteRequest,
  type CreateOrderRequest,
  type OrderDetailDto,
  type OrderListQuery,
  type OrderListResponseDto,
  type OrderState,
  type PartialConsentRequest,
  type PaymentState,
} from "@amicure/shared";
import { V2CustomerAddress } from "../customer/models";
import { validateCart } from "../customer/catalog.service";
import { inventoryService } from "../../inventory/service";
import { DeliveryService } from "../../delivery/service";
import { pharmacyService } from "../../pharmacies/service";
import { recordAudit } from "../../audit/service";
import { hashRequest, withIdempotency, type IdempotentOutcome } from "../../idempotency/service";
import { loadOrderPayment, issueRefund } from "./payment.service";
import { loadOwnedOrder, toOrderDetailDto, toOrderSummaryDto } from "./dto";
import { emitOrderStateChanged, emitOrderUpdated } from "./realtime";
import { V2Order, type IV2Order } from "./models";

/**
 * Order core: creation, reservation, hold expiry, cancellation, re-route and partial consent.
 *
 * Two properties are load-bearing here:
 *  1. **The server owns the money.** Prices and totals always come from `validateCart`, never
 *     from the request body, and an order is bound to the cart version it was created from.
 *  2. **Reservations are atomic and reversible.** Stock and slot capacity are claimed with
 *     single conditional updates; a failure anywhere releases exactly what was taken, so a
 *     partial failure cannot strand inventory.
 *
 * Multi-document transactions are not assumed to exist. Every state change is therefore an
 * atomic conditional write that a concurrent writer can lose safely.
 *
 * Contract: shared/src/v2/order.ts · shared/src/v2/checkout.ts
 */

export interface OrderContext {
  correlationId: string;
  idempotencyKey: string;
}

interface Reservation {
  medicineId: string;
  quantity: number;
}

// ─── Reservation helpers ─────────────────────────────────────────────────────

async function releaseReservation(storeId: string, reservation: readonly Reservation[]): Promise<number> {
  let released = 0;
  for (const line of reservation) {
    const updated = await inventoryService.releaseStock(storeId, line.medicineId, line.quantity);
    if (updated) released += 1;
  }
  return released;
}

/**
 * Give back everything an order holds: its stock lines and its slot place. Shared by
 * cancellation, expiry and rejection so no path can release a different set.
 */
export async function releaseOrderReservation(order: IV2Order): Promise<number> {
  const released = await releaseReservation(
    order.storeId.toString(),
    order.reservation.map((line) => ({
      medicineId: line.medicineId.toString(),
      quantity: line.quantity,
    })),
  );
  if (order.slotId) await DeliveryService.releaseSlotLoad(order.slotId.toString(), 1);
  return released;
}

// ─── Creation ────────────────────────────────────────────────────────────────

/**
 * Creation is idempotent by request key: a retried POST returns the original order instead of
 * reserving stock twice (exit evidence: "duplicate-create").
 */
export async function createOrder(
  customerId: string,
  input: CreateOrderRequest,
  context: OrderContext,
): Promise<IdempotentOutcome<OrderDetailDto>> {
  return withIdempotency<OrderDetailDto>(
    {
      actorId: customerId,
      resource: "order",
      key: context.idempotencyKey,
      requestHash: hashRequest(input),
    },
    async () => ({
      statusCode: 201,
      body: await createOrderInternal(customerId, input, context.correlationId),
    }),
  );
}

async function createOrderInternal(
  customerId: string,
  input: CreateOrderRequest,
  correlationId: string,
): Promise<OrderDetailDto> {
  const store = await pharmacyService.getPharmacyById(input.storeId);
  if (!store || store.status !== "active") {
    throw new PortalError("NOT_FOUND", "This store is not available.");
  }

  // The address is snapshotted, so editing it later cannot rewrite a placed order's history.
  const address = await V2CustomerAddress.findOne({
    _id: input.addressId,
    customerId,
    portal: "customer",
  });
  if (!address) throw new PortalError("NOT_FOUND", "This delivery address was not found.");

  // Server-owned pricing, availability and version, computed from live stock.
  const validation = await validateCart({
    storeId: input.storeId,
    items: input.items,
    cartVersion: input.cartVersion,
  });

  if (validation.cartVersion !== input.cartVersion) {
    throw new PortalError(
      "VERSION_CONFLICT",
      "The store's stock or prices changed while you were checking out. Review the cart again.",
      [{ path: "cartVersion", message: `Expected ${input.cartVersion}, current ${validation.cartVersion}.` }],
    );
  }

  if (!validation.orderable) {
    throw new PortalError(
      "STOCK_INSUFFICIENT",
      "One or more items are no longer available at this store.",
      validation.lines
        .filter((line) => line.issue !== "NONE")
        .map((line) => ({ path: line.medicineId, message: line.issue })),
    );
  }

  // Reserve every line; on the first failure release what was already taken.
  const taken: Reservation[] = [];
  for (const line of validation.lines) {
    const reserved = await inventoryService.reserveStock(
      input.storeId,
      line.medicineId,
      line.quantity,
    );
    if (!reserved) {
      await releaseReservation(input.storeId, taken);
      throw new PortalError(
        "STOCK_INSUFFICIENT",
        "Another customer took the last of this item. Please review your cart.",
        [{ path: line.medicineId, message: "INSUFFICIENT_STOCK" }],
      );
    }
    taken.push({ medicineId: line.medicineId, quantity: line.quantity });
  }

  let slotSnapshot: IV2Order["slot"] = null;
  if (input.slotId) {
    const slot = await DeliveryService.getSlot(input.slotId);
    if (!slot || !slot.isActive) {
      await releaseReservation(input.storeId, taken);
      throw new PortalError("SLOT_UNAVAILABLE", "This delivery slot is no longer available.");
    }
    const reservedSlot = await DeliveryService.reserveSlotLoad(input.slotId, 1);
    if (!reservedSlot) {
      await releaseReservation(input.storeId, taken);
      throw new PortalError("SLOT_UNAVAILABLE", "This delivery slot is fully booked.");
    }
    slotSnapshot = {
      type: "scheduled",
      windowStart: `${slot.date.toISOString().slice(0, 10)}T${slot.startTime}:00`,
      windowEnd: `${slot.date.toISOString().slice(0, 10)}T${slot.endTime}:00`,
    };
  }

  const requiresPrescription = validation.requiresPrescription;

  // The Rx gate comes first: an order needing a prescription waits for a pharmacist decision
  // and cannot be paid for online until it is approved (exit evidence: "Rx-bypass tests").
  let state: OrderState;
  let paymentState: PaymentState;
  if (requiresPrescription) {
    state = "PENDING_PRESCRIPTION";
    paymentState = input.paymentMethod === "razorpay" ? "PENDING" : "NOT_REQUIRED";
  } else if (input.paymentMethod === "razorpay") {
    state = "PENDING_PAYMENT";
    paymentState = "PENDING";
  } else {
    state = "PLACED";
    paymentState = "NOT_REQUIRED";
  }

  const now = new Date();
  // Only a state that is still waiting on the customer carries a hold; a COD order that is
  // already placed keeps its reservation until it is fulfilled.
  const holdExpiresAt =
    state === "PENDING_PRESCRIPTION" || state === "PENDING_PAYMENT"
      ? new Date(now.getTime() + PAYMENT_HOLD_MINUTES * 60 * 1000)
      : null;

  let order: IV2Order;
  try {
    order = await V2Order.create({
      portal: "customer",
      customerId,
      storeId: store._id,
      storeName: store.name,
      items: validation.lines.map((line) => ({
        medicineId: line.medicineId,
        name: line.name,
        packSize: line.packSize ?? null,
        unitPaise: line.sellingPaise,
        quantity: line.quantity,
        linePaise: line.linePaise,
        rxRequired: line.rxRequired,
      })),
      totals: {
        itemsPaise: validation.fees.itemsPaise,
        deliveryFeePaise: validation.fees.deliveryFeePaise,
        handlingFeePaise: validation.fees.handlingFeePaise,
        discountPaise: validation.fees.discountPaise,
        payablePaise: validation.fees.payablePaise,
      },
      state,
      paymentState,
      deliveryState: "UNASSIGNED",
      paymentMethod: input.paymentMethod,
      requiresPrescription,
      prescriptionId: null,
      version: 1,
      cartVersion: validation.cartVersion,
      slotId: input.slotId ?? null,
      slot: slotSnapshot,
      address: {
        label: address.label,
        line1: address.line1,
        line2: address.line2 ?? null,
        city: address.city,
        state: address.state,
        zipCode: address.zipCode,
      },
      reservation: taken.map((line) => ({ medicineId: line.medicineId, quantity: line.quantity })),
      timeline: [{ state, at: now }],
      offer: null,
      holdExpiresAt,
      refundDuePaise: 0,
    });
  } catch (error) {
    await releaseReservation(input.storeId, taken);
    if (input.slotId) await DeliveryService.releaseSlotLoad(input.slotId, 1);
    throw error;
  }

  await recordAudit({
    portal: "customer",
    actorId: customerId,
    actorRole: "customer",
    action: "inventory.reserved",
    resource: "inventory",
    resourceId: order._id.toString(),
    correlationId,
    meta: { storeId: input.storeId, lines: taken.length },
  });

  await recordAudit({
    portal: "customer",
    actorId: customerId,
    actorRole: "customer",
    action: "order.created",
    resource: "order",
    resourceId: order._id.toString(),
    correlationId,
    meta: { state, paymentMethod: input.paymentMethod },
  });

  emitOrderUpdated(order);

  return toOrderDetailDto(order);
}

// ─── Reads ───────────────────────────────────────────────────────────────────

function encodeCursor(order: IV2Order): string {
  return Buffer.from(`${order.createdAt.toISOString()}|${order._id.toString()}`).toString("base64url");
}

function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  try {
    const [createdAt, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
    const parsed = new Date(createdAt);
    if (!id || Number.isNaN(parsed.getTime())) throw new Error("bad cursor");
    return { createdAt: parsed, id };
  } catch {
    throw new PortalError("VALIDATION_ERROR", "The request is not valid.", [
      { path: "cursor", message: "Cursor is not valid." },
    ]);
  }
}

export async function listOrders(
  customerId: string,
  query: OrderListQuery,
): Promise<OrderListResponseDto> {
  const limit = query.limit ?? 20;
  const filter: Record<string, unknown> = { customerId, portal: "customer" };
  if (query.state) filter.state = query.state;
  if (query.cursor) {
    const cursor = decodeCursor(query.cursor);
    filter.$or = [
      { createdAt: { $lt: cursor.createdAt } },
      { createdAt: cursor.createdAt, _id: { $lt: cursor.id } },
    ];
  }

  // One extra row decides `hasMore` without a second count query.
  const rows = await V2Order.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1);
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  return {
    data: page.map(toOrderSummaryDto),
    meta: {
      nextCursor: hasMore ? encodeCursor(page[page.length - 1]) : null,
      hasMore,
      total: await V2Order.countDocuments({ customerId, portal: "customer" }),
    },
  };
}

export async function getOrderDetail(customerId: string, orderId: string): Promise<OrderDetailDto> {
  return toOrderDetailDto(await loadOwnedOrder(customerId, orderId));
}

// ─── Cancellation ────────────────────────────────────────────────────────────

export async function cancelOrder(
  customerId: string,
  orderId: string,
  reason: string | undefined,
  correlationId: string,
): Promise<OrderDetailDto> {
  const order = await loadOwnedOrder(customerId, orderId);

  if (!canCustomerCancel(order.state)) {
    throw new PortalError(
      "STATE_TRANSITION_INVALID",
      "This order can no longer be cancelled because it is already being packed.",
    );
  }

  // Money leaves the ledger before the order moves, so a failed refund cannot leave a
  // cancelled order holding customer funds.
  const payment = await loadOrderPayment(orderId);
  if (payment && payment.capturedPaise > payment.refundedPaise) {
    await issueRefund({
      order,
      payment,
      amountPaise: payment.capturedPaise - payment.refundedPaise,
      reason: reason ?? "order_cancelled",
      correlationId,
    });
  }

  // Conditional on the state we read, so a concurrent accept/pack wins instead of being
  // overwritten (exit evidence: concurrent state-change tests).
  const cancelled = await V2Order.findOneAndUpdate(
    { _id: orderId, customerId, portal: "customer", state: order.state },
    {
      $set: { state: "CANCELLED", cancelReason: reason ?? null, holdExpiresAt: null },
      $push: { timeline: { state: "CANCELLED", at: new Date() } },
      $inc: { version: 1 },
    },
    { new: true },
  );
  if (!cancelled) {
    throw new PortalError(
      "STATE_TRANSITION_INVALID",
      "This order changed while you were cancelling it. Reload and try again.",
    );
  }

  const released = await releaseOrderReservation(order);

  await recordAudit({
    portal: "customer",
    actorId: customerId,
    actorRole: "customer",
    action: "inventory.released",
    resource: "inventory",
    resourceId: orderId,
    correlationId,
    meta: { lines: released },
  });
  await recordAudit({
    portal: "customer",
    actorId: customerId,
    actorRole: "customer",
    action: "order.cancelled",
    resource: "order",
    resourceId: orderId,
    reason: reason ?? null,
    correlationId,
  });

  emitOrderStateChanged(cancelled);
  emitOrderUpdated(cancelled);

  return toOrderDetailDto(cancelled);
}

/**
 * Reject an order through a guarded transition and return its stock.
 *
 * Used by the prescription gate: a rejected prescription ends the order, and the reservation it
 * was holding must not stay locked.
 */
export async function rejectOrder(
  order: IV2Order,
  reason: string,
  correlationId: string,
): Promise<IV2Order> {
  if (!canTransitionOrder(order.state, "REJECTED")) {
    throw new PortalError(
      "STATE_TRANSITION_INVALID",
      `An order in ${order.state} cannot be rejected.`,
    );
  }

  const updated = await V2Order.findOneAndUpdate(
    { _id: order._id, version: order.version },
    {
      $set: { state: "REJECTED", holdExpiresAt: null, cancelReason: reason },
      $push: { timeline: { state: "REJECTED", at: new Date() } },
      $inc: { version: 1 },
    },
    { new: true },
  );
  if (!updated) throw new PortalError("VERSION_CONFLICT", "This order changed while it was rejected.");

  await releaseOrderReservation(order);

  await recordAudit({
    portal: "customer",
    actorId: null,
    actorRole: "system",
    action: "order.state_changed",
    resource: "order",
    resourceId: order._id.toString(),
    reason,
    correlationId,
    meta: { from: order.state, to: "REJECTED" },
  });

  emitOrderStateChanged(updated);
  emitOrderUpdated(updated);

  return updated;
}

// ─── Hold expiry ─────────────────────────────────────────────────────────────

/**
 * Expire holds that ran out and give the stock back.
 *
 * The sweep is written as an atomic claim per order, so it is safe to run on every instance at
 * the same time: only one caller transitions a given order, and only that caller releases its
 * reservation (exit evidence: "hold expiry/release").
 */
export async function expirePaymentHolds(
  now: Date = new Date(),
): Promise<{ expired: number; released: number }> {
  const due = await V2Order.find({
    portal: "customer",
    state: { $in: ["PENDING_PRESCRIPTION", "PENDING_PAYMENT"] },
    holdExpiresAt: { $ne: null, $lte: now },
  }).limit(100);

  let expired = 0;
  let released = 0;

  for (const order of due) {
    const claimed = await V2Order.findOneAndUpdate(
      {
        _id: order._id,
        state: { $in: ["PENDING_PRESCRIPTION", "PENDING_PAYMENT"] },
        holdExpiresAt: { $ne: null, $lte: now },
      },
      {
        $set: { state: "EXPIRED", holdExpiresAt: null },
        $push: { timeline: { state: "EXPIRED", at: now } },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!claimed) continue;

    expired += 1;
    released += await releaseOrderReservation(claimed);

    await recordAudit({
      portal: "customer",
      actorId: null,
      actorRole: "system",
      action: "order.expired",
      resource: "order",
      resourceId: claimed._id.toString(),
      correlationId: "hold-expiry-sweep",
    });

    emitOrderStateChanged(claimed);
    emitOrderUpdated(claimed);
  }

  return { expired, released };
}

// ─── Re-route ────────────────────────────────────────────────────────────────

/**
 * Answer a re-route offer. Accepting moves the whole order to the offered store (revalidated and
 * newly reserved); declining cancels it and returns the stock. Neither happens implicitly.
 */
export async function confirmReroute(
  customerId: string,
  orderId: string,
  input: ConfirmRerouteRequest,
  correlationId: string,
): Promise<OrderDetailDto> {
  const order = await loadOwnedOrder(customerId, orderId);
  if (!order.offer) {
    throw new PortalError("STATE_TRANSITION_INVALID", "This order has no open re-route offer.");
  }
  if (order.version !== input.orderVersion) {
    throw new PortalError("VERSION_CONFLICT", "This order changed since you opened it.");
  }

  if (!input.accept) {
    return cancelOrder(customerId, orderId, "reroute_declined", correlationId);
  }

  const store = await pharmacyService.getPharmacyById(input.storeId);
  if (!store || store.status !== "active") {
    throw new PortalError("NOT_FOUND", "The offered store is not available.");
  }

  const items = order.items.map((item) => ({
    medicineId: item.medicineId.toString(),
    quantity: item.quantity,
  }));
  const validation = await validateCart({ storeId: input.storeId, items });
  if (!validation.orderable) {
    throw new PortalError(
      "STOCK_INSUFFICIENT",
      "The offered store can no longer serve the whole order.",
      validation.lines
        .filter((line) => line.issue !== "NONE")
        .map((line) => ({ path: line.medicineId, message: line.issue })),
    );
  }

  // Reserve at the new store first, persist the swap under optimistic version lock, and only
  // then release the old store's reservation so a VERSION_CONFLICT cannot strand the order.
  const taken: Reservation[] = [];
  for (const line of validation.lines) {
    const reserved = await inventoryService.reserveStock(input.storeId, line.medicineId, line.quantity);
    if (!reserved) {
      await releaseReservation(input.storeId, taken);
      throw new PortalError("STOCK_INSUFFICIENT", "Another customer took the last of this item.");
    }
    taken.push({ medicineId: line.medicineId, quantity: line.quantity });
  }

  const updated = await V2Order.findOneAndUpdate(
    { _id: orderId, customerId, portal: "customer", version: input.orderVersion },
    {
      $set: {
        storeId: store._id,
        storeName: store.name,
        offer: null,
        reservation: taken,
        items: validation.lines.map((line) => ({
          medicineId: line.medicineId,
          name: line.name,
          packSize: line.packSize ?? null,
          unitPaise: line.sellingPaise,
          quantity: line.quantity,
          linePaise: line.linePaise,
          rxRequired: line.rxRequired,
        })),
        totals: {
          itemsPaise: validation.fees.itemsPaise,
          deliveryFeePaise: validation.fees.deliveryFeePaise,
          handlingFeePaise: validation.fees.handlingFeePaise,
          discountPaise: validation.fees.discountPaise,
          payablePaise: validation.fees.payablePaise,
        },
      },
      $push: { timeline: { state: order.state, at: new Date() } },
      $inc: { version: 1 },
    },
    { new: true },
  );
  if (!updated) {
    await releaseReservation(input.storeId, taken);
    throw new PortalError("VERSION_CONFLICT", "This order changed while you were confirming.");
  }

  await releaseReservation(
    order.storeId.toString(),
    order.reservation.map((line) => ({
      medicineId: line.medicineId.toString(),
      quantity: line.quantity,
    })),
  );

  await recordAudit({
    portal: "customer",
    actorId: customerId,
    actorRole: "customer",
    action: "order.reroute_confirmed",
    resource: "order",
    resourceId: orderId,
    correlationId,
    meta: { storeId: input.storeId },
  });

  emitOrderUpdated(updated);

  return toOrderDetailDto(updated);
}

// ─── Partial-item consent ────────────────────────────────────────────────────

/**
 * Keep only the lines the customer accepted, re-price on the server, and refund the removed
 * value if the order was already paid (exit evidence: "partial-item consent/refund commands",
 * "refund arithmetic").
 */
export async function consentPartial(
  customerId: string,
  orderId: string,
  input: PartialConsentRequest,
  correlationId: string,
): Promise<OrderDetailDto> {
  const order = await loadOwnedOrder(customerId, orderId);
  if (order.version !== input.orderVersion) {
    throw new PortalError("VERSION_CONFLICT", "This order changed since you opened it.");
  }
  if (!order.offer) {
    throw new PortalError("STATE_TRANSITION_INVALID", "This order has no open item change to answer.");
  }

  const accepted = new Set(input.acceptedMedicineIds);
  const removed = order.items.filter((item) => !accepted.has(item.medicineId.toString()));
  if (removed.length === 0) {
    throw new PortalError("VALIDATION_ERROR", "No items were removed from this order.");
  }

  const kept = order.items.filter((item) => accepted.has(item.medicineId.toString()));
  const validation = await validateCart({
    storeId: order.storeId.toString(),
    items: kept.map((item) => ({ medicineId: item.medicineId.toString(), quantity: item.quantity })),
  });
  if (!validation.orderable) {
    throw new PortalError(
      "STOCK_INSUFFICIENT",
      "The items you kept are not all available at this store.",
      validation.lines
        .filter((line) => line.issue !== "NONE")
        .map((line) => ({ path: line.medicineId, message: line.issue })),
    );
  }

  // Refund the removed value when money has already been taken, before the order is rewritten.
  const removedPaise = removed.reduce((total, item) => total + item.linePaise, 0);
  const payment = await loadOrderPayment(orderId);
  if (removedPaise > 0 && payment && payment.capturedPaise > payment.refundedPaise) {
    await issueRefund({
      order,
      payment,
      amountPaise: Math.min(removedPaise, payment.capturedPaise - payment.refundedPaise),
      reason: "partial_item_consent",
      correlationId,
    });
  }

  const updated = await V2Order.findOneAndUpdate(
    { _id: orderId, customerId, portal: "customer", version: input.orderVersion },
    {
      $set: {
        items: validation.lines.map((line) => ({
          medicineId: line.medicineId,
          name: line.name,
          packSize: line.packSize ?? null,
          unitPaise: line.sellingPaise,
          quantity: line.quantity,
          linePaise: line.linePaise,
          rxRequired: line.rxRequired,
        })),
        totals: {
          itemsPaise: validation.fees.itemsPaise,
          deliveryFeePaise: validation.fees.deliveryFeePaise,
          handlingFeePaise: validation.fees.handlingFeePaise,
          discountPaise: validation.fees.discountPaise,
          payablePaise: validation.fees.payablePaise,
        },
        requiresPrescription: validation.requiresPrescription,
        offer: null,
        reservation: kept.map((item) => ({
          medicineId: item.medicineId,
          quantity: item.quantity,
        })),
      },
      $push: { timeline: { state: order.state, at: new Date() } },
      $inc: { version: 1 },
    },
    { new: true },
  );
  if (!updated) {
    throw new PortalError("VERSION_CONFLICT", "This order changed while you were answering.");
  }

  await releaseReservation(
    order.storeId.toString(),
    removed.map((item) => ({
      medicineId: item.medicineId.toString(),
      quantity: item.quantity,
    })),
  );

  await recordAudit({
    portal: "customer",
    actorId: customerId,
    actorRole: "customer",
    action: "order.partial_consent",
    resource: "order",
    resourceId: orderId,
    correlationId,
    meta: { removed: removed.length, removedPaise },
  });

  emitOrderUpdated(updated);

  return toOrderDetailDto(updated);
}

// ─── Shared transition used by the prescription gate ─────────────────────────

/**
 * Move an order out of the Rx gate once the pharmacist approves, or hold it and publish a
 * re-route offer when the store can no longer serve the basket.
 */
export async function releaseFromRxGate(
  order: IV2Order,
  correlationId: string,
): Promise<IV2Order> {
  const validation = await validateCart({
    storeId: order.storeId.toString(),
    items: order.items.map((item) => ({
      medicineId: item.medicineId.toString(),
      quantity: item.quantity,
    })),
  });

  if (!validation.orderable) {
    const unavailable = validation.lines
      .filter((line) => line.issue !== "NONE")
      .map((line) => line.medicineId);
    const updated = await V2Order.findOneAndUpdate(
      { _id: order._id, version: order.version },
      {
        $set: {
          offer: {
            offeredAt: new Date(),
            unavailableMedicineIds: unavailable,
          },
        },
        $push: { timeline: { state: order.state, at: new Date() } },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!updated) throw new PortalError("VERSION_CONFLICT", "This order changed while it was reviewed.");
    emitOrderUpdated(updated);
    return updated;
  }

  const nextState: OrderState = order.paymentMethod === "razorpay" ? "PENDING_PAYMENT" : "PLACED";
  if (!canTransitionOrder(order.state, nextState)) {
    throw new PortalError(
      "STATE_TRANSITION_INVALID",
      `An order in ${order.state} cannot move to ${nextState}.`,
    );
  }

  const updated = await V2Order.findOneAndUpdate(
    { _id: order._id, version: order.version },
    {
      $set: {
        state: nextState,
        paymentState: order.paymentMethod === "razorpay" ? "PENDING" : "NOT_REQUIRED",
        holdExpiresAt:
          nextState === "PENDING_PAYMENT"
            ? new Date(Date.now() + PAYMENT_HOLD_MINUTES * 60 * 1000)
            : null,
      },
      $push: { timeline: { state: nextState, at: new Date() } },
      $inc: { version: 1 },
    },
    { new: true },
  );
  if (!updated) throw new PortalError("VERSION_CONFLICT", "This order changed while it was reviewed.");

  await recordAudit({
    portal: "customer",
    actorId: null,
    actorRole: "system",
    action: "order.state_changed",
    resource: "order",
    resourceId: order._id.toString(),
    correlationId,
    meta: { from: order.state, to: nextState },
  });

  emitOrderStateChanged(updated);
  emitOrderUpdated(updated);

  return updated;
}
