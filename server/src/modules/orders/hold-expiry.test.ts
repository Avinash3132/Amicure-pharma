/**
 * Phase 7 / V1-605 acceptance tests — unpaid-hold expiry.
 *
 * An online order blocks reserved stock until it is paid. If the customer never pays, the hold
 * must lapse and the reservation must return to the shelf. `OrderService.expireHolds` is that
 * release; these tests exercise it against a real mongod so the atomicity claims hold where the
 * counter actually lives.
 *
 * The concurrency case matters most: the transition is gated on the order still being
 * `PENDING_PAYMENT` *and* still due, so of two racing sweeps exactly one may release.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { clearDatabase, startInMemoryMongo, stopInMemoryMongo } from "../../test-utils/mongo";
import { Medicine } from "../medicines/model";
import { Inventory } from "../inventory/model";
import { Pharmacy } from "../pharmacies/model";
import { Order } from "./model";
import { OrderService } from "./service";
import { runHoldExpirySweepOnce } from "./sweeper";

let mongo: MongoMemoryServer | undefined;

async function seedPharmacy() {
  return Pharmacy.create({
    name: "Civil Lines Pharmacy",
    address: { street: "12 Civil Lines", city: "Prayagraj", state: "Uttar Pradesh", zipCode: "211001" },
    location: { type: "Point", coordinates: [81.8463, 25.4358] },
    contactNumber: "+915322400000",
    licenseNumber: `PH-${new mongoose.Types.ObjectId().toString()}`,
    status: "active",
    onboardingStep: 3,
  });
}

async function seedMedicine() {
  return Medicine.create({
    name: "Paracetamol 500mg",
    composition: ["Paracetamol"],
    sellingPrice: 250,
    rxRequired: false,
    ddiCovered: false,
    status: "active",
  });
}

async function seedInventory(pharmacyId: string, medicineId: string, stockQuantity: number, price: number) {
  return Inventory.create({
    pharmacyId,
    medicineId,
    stockQuantity,
    reservedQuantity: 0,
    price,
    status: "in_stock",
  });
}

/** An online order left awaiting payment, holding `quantity` units. */
async function seedPendingPaymentOrder(quantity = 2) {
  const pharmacy = await seedPharmacy();
  const medicine = await seedMedicine();
  await seedInventory(pharmacy._id.toString(), medicine._id.toString(), 10, 100);

  const order = await OrderService.createOrder({
    userId: new mongoose.Types.ObjectId().toString(),
    pharmacyId: pharmacy._id.toString(),
    items: [{ medicineId: medicine._id.toString(), quantity }],
    address: { line1: "1 Main Rd", city: "Prayagraj", state: "Uttar Pradesh", pinCode: "211001" },
    slot: { type: "2-hour", windowStart: "10:00", windowEnd: "12:00" },
    paymentMethod: "razorpay",
  });

  return { order, pharmacy, medicine };
}

/** Move the persisted hold deadline so the order is due (or not due) at `when`. */
async function setHold(orderId: mongoose.Types.ObjectId, when: Date) {
  await Order.updateOne({ _id: orderId }, { $set: { holdExpiresAt: when } });
}

beforeAll(async () => {
  mongo = await startInMemoryMongo();
}, 300_000);

afterAll(async () => {
  await stopInMemoryMongo(mongo);
});

afterEach(async () => {
  await clearDatabase();
});

describe("OrderService.expireHolds — V1-605", () => {
  it("expires a due hold, clears it, bumps the version and records the transition", async () => {
    const { order } = await seedPendingPaymentOrder(2);
    await setHold(order._id, new Date(Date.now() - 60_000));
    const versionBefore = order.version;

    const expired = await OrderService.expireHolds();

    expect(expired).toBe(1);
    const after = await Order.findById(order._id);
    expect(after!.status).toBe("EXPIRED");
    expect(after!.holdExpiresAt).toBeNull();
    expect(after!.cancelReason).toBe("payment_hold_expired");
    expect(after!.version).toBe(versionBefore + 1);
    expect(after!.statusHistory.at(-1)).toMatchObject({
      status: "EXPIRED",
      reason: "payment_hold_expired",
    });
  });

  it("returns the reserved units to the shelf", async () => {
    const { order, pharmacy, medicine } = await seedPendingPaymentOrder(2);
    await setHold(order._id, new Date(Date.now() - 60_000));

    const held = await Inventory.findOne({ pharmacyId: pharmacy._id, medicineId: medicine._id });
    expect(held!.reservedQuantity).toBe(2);

    await OrderService.expireHolds();

    const released = await Inventory.findOne({ pharmacyId: pharmacy._id, medicineId: medicine._id });
    expect(released!.reservedQuantity).toBe(0);
  });

  it("leaves a hold that has not yet lapsed untouched", async () => {
    const { order, pharmacy, medicine } = await seedPendingPaymentOrder(2);
    await setHold(order._id, new Date(Date.now() + 10 * 60_000));

    const expired = await OrderService.expireHolds();

    expect(expired).toBe(0);
    const after = await Order.findById(order._id);
    expect(after!.status).toBe("PENDING_PAYMENT");
    expect(after!.holdExpiresAt).toBeInstanceOf(Date);
    const held = await Inventory.findOne({ pharmacyId: pharmacy._id, medicineId: medicine._id });
    expect(held!.reservedQuantity).toBe(2);
  });

  it("ignores orders that are not awaiting payment", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine();
    await seedInventory(pharmacy._id.toString(), medicine._id.toString(), 10, 100);

    // A COD order is live immediately and carries no hold.
    const order = await OrderService.createOrder({
      userId: new mongoose.Types.ObjectId().toString(),
      pharmacyId: pharmacy._id.toString(),
      items: [{ medicineId: medicine._id.toString(), quantity: 2 }],
      address: { line1: "1 Main Rd", city: "Prayagraj", state: "Uttar Pradesh", pinCode: "211001" },
      slot: { type: "2-hour", windowStart: "10:00", windowEnd: "12:00" },
      paymentMethod: "cod",
    });
    expect(order.status).toBe("PLACED");
    await setHold(order._id, new Date(Date.now() - 60_000));

    const expired = await OrderService.expireHolds();

    expect(expired).toBe(0);
    const after = await Order.findById(order._id);
    expect(after!.status).toBe("PLACED");
  });

  it("is idempotent — a second sweep finds nothing and does not double-release", async () => {
    const { order, pharmacy, medicine } = await seedPendingPaymentOrder(2);
    await setHold(order._id, new Date(Date.now() - 60_000));

    expect(await OrderService.expireHolds()).toBe(1);
    expect(await OrderService.expireHolds()).toBe(0);

    const released = await Inventory.findOne({ pharmacyId: pharmacy._id, medicineId: medicine._id });
    expect(released!.reservedQuantity).toBe(0);
  });

  it("releases exactly once when two sweeps race", async () => {
    const { order, pharmacy, medicine } = await seedPendingPaymentOrder(2);
    await setHold(order._id, new Date(Date.now() - 60_000));

    const [a, b] = await Promise.all([OrderService.expireHolds(), OrderService.expireHolds()]);

    // Exactly one sweep owns the transition and the release.
    expect(a + b).toBe(1);
    const released = await Inventory.findOne({ pharmacyId: pharmacy._id, medicineId: medicine._id });
    expect(released!.reservedQuantity).toBe(0);
  });

  it("the runtime sweep hook expires due holds and reports how many", async () => {
    const { order } = await seedPendingPaymentOrder(2);
    await setHold(order._id, new Date(Date.now() - 60_000));

    const expired = await runHoldExpirySweepOnce();

    expect(expired).toBe(1);
    expect((await Order.findById(order._id))!.status).toBe("EXPIRED");
  });
});
