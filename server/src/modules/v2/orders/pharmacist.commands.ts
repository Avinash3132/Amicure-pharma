/** Store-scoped commands extend the shared order core. No alternate inventory/payment engine. */
import type { ClientSession } from "mongoose";
import {
  PortalError,
  PAYMENT_HOLD_MINUTES,
  canTransitionOrder,
  type PharmacyReviewSchema,
} from "@amicure/shared";
import type { z } from "zod";
import { V2Order, V2Prescription, V2Payment, type IV2Order } from "./models";
import { Inventory } from "../../inventory/model";
import { inventoryService } from "../../inventory/service";
import { DeliverySlot } from "../../delivery/model";
import { ReviewLease, PharmacyLeg } from "../pharmacist/models";
import {
  audit,
  clinical,
  digest,
  mutate,
  objectId,
  type PharmacyActor,
} from "../pharmacist/common";
import { basketHash, orderDto, recordShortage } from "../pharmacist/service";
import { evaluateDdi } from "../customer/ddi.service";
import { emitOrderStateChanged, emitOrderUpdated } from "./realtime";
async function held(order: IV2Order, s: ClientSession) {
  if (order.reservation.length !== order.items.length)
    throw new PortalError(
      "STOCK_INSUFFICIENT",
      "Reservation requires reconciliation.",
    );
  for (const item of order.items) {
    const line = order.reservation.find(
      (x) => String(x.medicineId) === String(item.medicineId),
    );
    if (!line || line.quantity !== item.quantity)
      throw new PortalError(
        "STOCK_INSUFFICIENT",
        "Reservation no longer matches reviewed items.",
      );
    const inv = await Inventory.findOne({
      pharmacyId: order.storeId,
      medicineId: item.medicineId,
      reservedQuantity: { $gte: item.quantity },
      $expr: { $gte: ["$stockQuantity", "$reservedQuantity"] },
    }).session(s);
    if (!inv)
      throw new PortalError(
        "STOCK_INSUFFICIENT",
        "Reserved stock is unavailable. Reconcile stock before progressing.",
      );
  }
  if (
    order.slotId &&
    !(await DeliverySlot.exists({
      _id: order.slotId,
      isActive: true,
      currentLoad: { $gt: 0 },
    }).session(s))
  )
    throw new PortalError(
      "SLOT_UNAVAILABLE",
      "The reserved delivery slot is unavailable.",
    );
}
async function release(order: IV2Order, s: ClientSession) {
  for (const line of order.reservation)
    if (
      !(await inventoryService.releaseStock(
        String(order.storeId),
        String(line.medicineId),
        line.quantity,
        s,
      ))
    )
      throw new PortalError(
        "STOCK_INSUFFICIENT",
        "Reservation release requires reconciliation.",
      );
  if (order.slotId) {
    const r = await DeliverySlot.updateOne(
      { _id: order.slotId, currentLoad: { $gt: 0 } },
      { $inc: { currentLoad: -1 } },
      { session: s },
    );
    if (!r.modifiedCount)
      throw new PortalError(
        "SLOT_UNAVAILABLE",
        "Slot release requires reconciliation.",
      );
  }
}
async function emit(id: string) {
  const row = await V2Order.findById(id);
  if (row) {
    emitOrderStateChanged(row);
    emitOrderUpdated(row);
  }
}
async function rxGate(order: IV2Order, s: ClientSession) {
  if (!order.requiresPrescription && !order.items.some((x) => x.rxRequired))
    return;
  const rx = await V2Prescription.findOne({
    _id: order.prescriptionId,
    orderId: order._id,
    status: "APPROVED",
    clinicalVerified: true,
    reviewedBasketHash: basketHash(order.items),
  }).session(s);
  if (!rx)
    throw new PortalError(
      "RX_NOT_APPROVED",
      "Current items need a valid pharmacist review.",
    );
}
export async function decidePrescription(
  actor: PharmacyActor,
  orderId: string,
  input: z.infer<typeof PharmacyReviewSchema>,
  key: string,
) {
  clinical(actor);
  const result = await mutate(
    actor,
    key,
    `review:${orderId}`,
    input,
    async (s) => {
      const order = await V2Order.findOne({
        _id: objectId(orderId),
        storeId: actor.storeId,
        version: input.version,
        state: "PENDING_PRESCRIPTION",
        holdExpiresAt: { $gt: new Date() },
      }).session(s);
      if (!order?.prescriptionId)
        throw new PortalError(
          "VERSION_CONFLICT",
          "Order changed, expired or has no prescription.",
        );
      const lease = await ReviewLease.findOne({
        _id: order.prescriptionId,
        storeId: actor.storeId,
        actorId: actor.id,
        orderVersion: input.version,
        tokenHash: digest(input.leaseToken),
        expiresAt: { $gt: new Date() },
        viewedAt: { $ne: null },
      }).session(s);
      if (!lease?.viewedAt)
        throw new PortalError(
          "FORBIDDEN",
          "Claim and view the current prescription before deciding.",
        );
      const rx = await V2Prescription.findOne({
        _id: order.prescriptionId,
        orderId: order._id,
        status: { $in: ["UPLOADED", "PENDING_REVIEW"] },
      }).session(s);
      if (!rx)
        throw new PortalError(
          "CONFLICT",
          "Prescription has already been reviewed.",
        );
      const ddi = evaluateDdi(order.items.map((x) => String(x.medicineId)));
      if (input.datasetVersion !== ddi.datasetVersion)
        throw new PortalError(
          "VERSION_CONFLICT",
          "Clinical dataset changed. Review it again.",
        );
      const next =
        input.decision === "reject"
          ? "REJECTED"
          : order.paymentMethod === "razorpay"
            ? "PENDING_PAYMENT"
            : "PLACED";
      if (input.decision === "approve") {
        const ids = order.items.map((x) => String(x.medicineId));
        if (
          new Set(input.checkedItemIds).size !== ids.length ||
          ids.some((x) => !input.checkedItemIds.includes(x))
        )
          throw new PortalError(
            "VALIDATION_ERROR",
            "Check every item and quantity against the prescription.",
          );
        if (!input.verificationConfirmed)
          throw new PortalError(
            "RX_REVIEW_REQUIRED",
            "Confirm independent clinical verification, including incomplete DDI coverage.",
          );
        if (
          (ddi.severity === "SEVERE" ||
            ddi.findings.some((x) => x.severity === "SEVERE")) &&
          !input.severeAcknowledged
        )
          throw new PortalError(
            "RX_REVIEW_REQUIRED",
            "Explicit severe interaction acknowledgement is required.",
          );
        await held(order, s);
      } else {
        if (!input.reason)
          throw new PortalError(
            "VALIDATION_ERROR",
            "Choose a canonical rejection reason.",
          );
        await release(order, s);
        order.reservation = [];
      }
      const reviewedAt = new Date();
      rx.status = input.decision === "approve" ? "APPROVED" : "REJECTED";
      rx.reviewedBy = objectId(actor.id);
      rx.reviewedAt = reviewedAt;
      rx.reviewedOrderVersion = order.version;
      rx.reviewedBasketHash = basketHash(order.items);
      rx.reviewedDatasetVersion = ddi.datasetVersion;
      rx.clinicalVerified = input.verificationConfirmed;
      rx.severeAcknowledged = input.severeAcknowledged;
      rx.rejectionReason = input.decision === "reject" ? input.reason! : null;
      rx.rejectionNote = input.note || null;
      await rx.save({ session: s });
      order.state = next;
      order.holdExpiresAt =
        next === "PENDING_PAYMENT"
          ? new Date(Date.now() + PAYMENT_HOLD_MINUTES * 60000)
          : null;
      order.version++;
      order.timeline.push({ state: next, at: reviewedAt });
      await order.save({ session: s });
      await ReviewLease.deleteOne({ _id: rx._id }, { session: s });
      await audit(
        actor,
        "pharmacy.prescription_decided",
        "prescription",
        String(rx._id),
        `${input.decision}; ${input.reason ?? ddi.severity}; dataset ${ddi.datasetVersion}`,
        s,
      );
      return orderDto(order);
    },
  );
  await emit(orderId);
  return result;
}
export async function transitionOrder(
  actor: PharmacyActor,
  id: string,
  input: {
    version: number;
    action: "accept" | "pack" | "reject";
    reason: string;
  },
  key: string,
) {
  const result = await mutate(actor, key, `order:${id}`, input, async (s) => {
    const order = await V2Order.findOne({
      _id: objectId(id),
      storeId: actor.storeId,
      version: input.version,
    }).session(s);
    if (!order)
      throw new PortalError(
        "VERSION_CONFLICT",
        "Order changed or is outside your store.",
      );
    const next =
      input.action === "accept"
        ? "ACCEPTED"
        : input.action === "pack"
          ? "PACKED"
          : "REJECTED";
    if (
      !["PLACED", "ACCEPTED"].includes(order.state) ||
      !canTransitionOrder(order.state, next)
    )
      throw new PortalError(
        "STATE_TRANSITION_INVALID",
        "This action is not allowed in the current state.",
      );
    if (input.action !== "reject") {
      await rxGate(order, s);
      if (
        order.paymentMethod === "razorpay" &&
        order.paymentState !== "CAPTURED"
      )
        throw new PortalError(
          "PAYMENT_NOT_CAPTURED",
          "Online payment must be captured before fulfilment.",
        );
      await held(order, s);
    }
    if (input.action === "pack") {
      for (const line of order.reservation)
        if (
          !(await inventoryService.commitStock(
            String(order.storeId),
            String(line.medicineId),
            line.quantity,
            s,
          ))
        )
          throw new PortalError(
            "STOCK_INSUFFICIENT",
            "Reserved stock changed. Nothing was packed.",
          );
      order.reservation = [];
    }
    if (input.action === "reject") {
      await release(order, s);
      order.reservation = [];
      const payment = await V2Payment.findOne({ orderId: order._id }).session(
        s,
      );
      order.refundDuePaise = Math.max(
        0,
        (payment?.capturedPaise ?? 0) - (payment?.refundedPaise ?? 0),
      );
    }
    order.state = next;
    order.version++;
    order.holdExpiresAt = null;
    order.timeline.push({ state: next, at: new Date() });
    await order.save({ session: s });
    await PharmacyLeg.updateOne(
      { orderId: order._id },
      { $set: { storeId: order.storeId, state: next, version: order.version } },
      { upsert: true, session: s },
    );
    await audit(
      actor,
      `pharmacy.order_${input.action}`,
      "order",
      id,
      input.reason,
      s,
    );
    return orderDto(order);
  });
  await emit(id);
  return result;
}
export async function unavailableItems(
  actor: PharmacyActor,
  id: string,
  input: { version: number; medicineIds: string[]; reason: string },
  key: string,
) {
  const result = await mutate(
    actor,
    key,
    `unavailable:${id}`,
    input,
    async (s) => {
      const order = await V2Order.findOne({
        _id: objectId(id),
        storeId: actor.storeId,
        version: input.version,
        state: { $in: ["PLACED", "ACCEPTED"] },
      }).session(s);
      if (!order)
        throw new PortalError(
          "VERSION_CONFLICT",
          "Order changed or cannot accept an unavailable-item report.",
        );
      if (
        input.medicineIds.some(
          (x) => !order.items.some((y) => String(y.medicineId) === x),
        )
      )
        throw new PortalError(
          "VALIDATION_ERROR",
          "Only items in this order can be reported.",
        );
      await audit(
        actor,
        "pharmacy.unavailable_reported",
        "order",
        id,
        input.reason,
        s,
      );
      return {
        recorded: true,
        message:
          "Escalation recorded. Use rejection if the order cannot be fulfilled. No substitution, partial fulfilment or refund has been executed.",
      };
    },
  );
  await recordShortage(
    actor,
    input.medicineIds,
    `${id}:${input.version}`,
    "STOCK_REJECTION",
  );
  return result;
}
