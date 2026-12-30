import mongoose, { type ClientSession } from "mongoose";
import { PortalError } from "@amicure/shared";
import { V2Order, V2Prescription } from "../v2/orders/models";
import { rxGate } from "../v2/orders/pharmacist.commands";
import { PharmacyAccount } from "../v2/pharmacist/models";
import { V2Delivery, type IV2Delivery } from "../v2/rider/delivery.service";
import { note, stale } from "./policy";
import { Work } from "./models";
// A split route has no authoritative per-package coverage in V2.
const covers = (d: IV2Delivery, store: string) =>
  d.packageCount === 1 &&
  d.stops.length === 1 &&
  d.stops[0].pharmacyId === store;
export async function publishReadiness(
  orderId: string,
  store: string,
  requested: "READY_FOR_PICKUP" | "ON_HOLD",
  s: ClientSession,
) {
  const deliveries = await V2Delivery.find({
    orderId,
    state: { $nin: ["DELIVERED", "CANCELLED"] },
  }).session(s);
  for (const d of deliveries) {
    const ready = requested === "READY_FOR_PICKUP" && covers(d, store);
    d.readinessState = ready ? "READY_FOR_PICKUP" : "ON_HOLD";
    d.holdReasonCategory = ready ? undefined : "REVIEW_REQUIRED";
    d.readinessRevision++;
    d.version++;
    await d.save({ session: s });
    if (!ready && d.stops.some((stop) => stop.pickupVerifiedAt))
      await Work.updateOne(
        { kind: "work-items", source: "custody/" + d.id },
        {
          $setOnInsert: {
            store,
            zone: "RECONCILIATION",
            orderId,
            title: "Review collected package " + d.id.slice(-8),
            state: "CUSTODY_EXCEPTION",
            revision: 1,
          },
        },
        { upsert: true, session: s },
      );
    await note(
      s,
      "system",
      String(d._id),
      d.readinessRevision,
      "fulfilment.readiness.updated",
      "Authoritative prescription or packing change",
      String(d.riderId),
    );
  }
}
export async function saveCustody(d: IV2Delivery, originalVersion: number) {
  // Fence the delivery row, prescription amendment, current reviewer credential and basket in one transaction.
  await mongoose.connection.transaction(async (s) => {
    const order = await V2Order.findById(d.orderId).session(s);
    const rx =
      order?.prescriptionId &&
      (await V2Prescription.findById(order.prescriptionId).session(s));
    if (rx?.clinicalRevisionId && order) {
      if (
        !covers(d, String(order.storeId)) ||
        !["PACKED", "OUT_FOR_DELIVERY"].includes(order.state) ||
        d.readinessState !== "READY_FOR_PICKUP"
      )
        throw new PortalError(
          "RX_NOT_APPROVED",
          "Current package readiness requires pharmacy review.",
        );
      await rxGate(order, s);
      await V2Order.updateOne(
        { _id: order._id },
        { $inc: { __v: 1 } },
        { session: s },
      );
      await PharmacyAccount.updateOne(
        { _id: rx.reviewedBy },
        { $inc: { __v: 1 } },
        { session: s },
      );
    }
    const result = await V2Delivery.updateOne(
      {
        _id: d._id,
        riderId: d.riderId,
        version: originalVersion,
        readinessRevision: d.readinessRevision,
      },
      {
        $set: {
          stops: d.stops,
          state: d.state,
          version: d.version,
          deliveredAt: d.deliveredAt,
        },
      },
      { session: s },
    );
    if (!result.modifiedCount) throw stale();
  });
}
