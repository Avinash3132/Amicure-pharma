import {
  PortalError,
  canCustomerCancel,
  canCustomerPay,
  type OrderCustomerAction,
  type OrderDetailDto,
  type OrderSummaryDto,
} from "@amicure/shared";
import { V2Order, type IV2Order } from "./models";

/**
 * Order DTO projection and the server-computed action set.
 *
 * Every response the customer portal sees is built here from an explicit allowlist, so a field
 * added to the order document is never leaked by accident, and `allowedActions` is decided by
 * the server from the four state machines rather than by the client inferring it.
 *
 * Contract: shared/src/v2/order.ts (`OrderDetailDto.allowedActions`)
 */

export async function loadOwnedOrder(customerId: string, orderId: string): Promise<IV2Order> {
  // Ownership is part of the query, not a check after the read: a foreign id cannot even
  // produce a document (exit evidence: cross-user order access).
  const order = await V2Order.findOne({ _id: orderId, customerId, portal: "customer" });
  if (!order) throw new PortalError("NOT_FOUND", "This order was not found.");
  return order;
}

/**
 * The actions the customer may take next.
 *
 * Cancellation stops at PACKED (the parcel has left the shelf); payment is offered only for an
 * online order that is still awaiting payment; a prescription can be uploaded only while the
 * order is held at the Rx gate.
 */
export function allowedActionsFor(order: IV2Order): OrderCustomerAction[] {
  const actions: OrderCustomerAction[] = [];

  if (canCustomerCancel(order.state)) actions.push("cancel");

  if (
    canCustomerPay({
      state: order.state,
      paymentState: order.paymentState,
      paymentMethod: order.paymentMethod,
    })
  ) {
    actions.push("pay");
  }

  if (
    order.requiresPrescription &&
    order.prescriptionId === null &&
    order.state === "PENDING_PRESCRIPTION"
  ) {
    actions.push("upload_prescription");
  }

  // The re-route offer and the partial-item choice are the two explicit answers to "this store
  // can no longer serve the whole basket"; neither is ever applied silently.
  if (order.offer && !isTerminal(order.state)) {
    actions.push("confirm_reroute");
    if (order.offer.unavailableMedicineIds.length > 0) actions.push("consent_partial");
  }

  return actions;
}

function isTerminal(state: IV2Order["state"]): boolean {
  return state === "DELIVERED" || state === "REJECTED" || state === "CANCELLED" || state === "EXPIRED";
}

export function toOrderSummaryDto(order: IV2Order): OrderSummaryDto {
  return {
    id: order._id.toString(),
    version: order.version,
    state: order.state,
    paymentState: order.paymentState,
    deliveryState: order.deliveryState,
    storeId: order.storeId.toString(),
    storeName: order.storeName,
    itemsCount: order.items.reduce((total, item) => total + item.quantity, 0),
    totals: {
      itemsPaise: order.totals.itemsPaise,
      deliveryFeePaise: order.totals.deliveryFeePaise,
      handlingFeePaise: order.totals.handlingFeePaise,
      discountPaise: order.totals.discountPaise,
      payablePaise: order.totals.payablePaise,
    },
    requiresPrescription: order.requiresPrescription,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
  };
}

export function toOrderDetailDto(order: IV2Order): OrderDetailDto {
  return {
    ...toOrderSummaryDto(order),
    items: order.items.map((item) => ({
      medicineId: item.medicineId.toString(),
      name: item.name,
      ...(item.packSize ? { packSize: item.packSize } : {}),
      unitPaise: item.unitPaise,
      quantity: item.quantity,
      linePaise: item.linePaise,
      rxRequired: item.rxRequired,
    })),
    ...(order.slot
      ? {
          slot: {
            type: order.slot.type,
            windowStart: order.slot.windowStart,
            windowEnd: order.slot.windowEnd,
          },
        }
      : {}),
    timeline: order.timeline.map((entry) => ({
      state: entry.state,
      at: entry.at.toISOString(),
    })),
    allowedActions: allowedActionsFor(order),
  };
}
