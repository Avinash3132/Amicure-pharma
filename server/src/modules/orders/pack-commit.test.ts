/**
 * FR-INV-04 acceptance tests — commit at PACKED.
 *
 * A reservation is a promise, not a sale. Checkout moves units from available into
 * `reservedQuantity`; packing dispenses them, so `commitStock` moves the same units off
 * `stockQuantity` as well. The invariant `stockQuantity >= reservedQuantity` must hold throughout,
 * and the guard must make a second commit a no-op rather than take the units twice.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { clearDatabase, startInMemoryMongo, stopInMemoryMongo } from "../../test-utils/mongo";
import { Medicine } from "../medicines/model";
import { Inventory } from "../inventory/model";
import { Pharmacy } from "../pharmacies/model";
import { inventoryService } from "../inventory/service";
import { Order } from "./model";
import { OrderService, type OrderActor } from "./service";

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

/** A COD order in PLACED, holding a 2-unit reservation, plus a staff actor for its pharmacy. */
async function seedPlacedOrder() {
  const pharmacy = await seedPharmacy();
  const medicine = await seedMedicine();
  await seedInventory(pharmacy._id.toString(), medicine._id.toString(), 10, 100);

  const order = await OrderService.createOrder({
    userId: new mongoose.Types.ObjectId().toString(),
    pharmacyId: pharmacy._id.toString(),
    items: [{ medicineId: medicine._id.toString(), quantity: 2 }],
    address: { line1: "1 Main Rd", city: "Prayagraj", state: "Uttar Pradesh", pinCode: "211001" },
    slot: { type: "2-hour", windowStart: "10:00", windowEnd: "12:00" },
    paymentMethod: "cod",
  });

  const actor: OrderActor = {
    userId: new mongoose.Types.ObjectId().toString(),
    role: "pharmacy_staff",
    pharmacyId: pharmacy._id.toString(),
  };

  return { order, pharmacy, medicine, actor };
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

describe("InventoryService.commitStock", () => {
  it("moves the units off the shelf and clears the reservation", async () => {
    const pharmacyId = new mongoose.Types.ObjectId().toString();
    const medicineId = new mongoose.Types.ObjectId().toString();
    await Inventory.create({ pharmacyId, medicineId, stockQuantity: 10, reservedQuantity: 4, price: 100 });

    const committed = await inventoryService.commitStock(pharmacyId, medicineId, 2);

    expect(committed!.stockQuantity).toBe(8);
    expect(committed!.reservedQuantity).toBe(2);
    // The invariant is preserved: the promise never exceeds the shelf.
    expect(committed!.stockQuantity).toBeGreaterThanOrEqual(committed!.reservedQuantity);
  });

  it("refuses a second commit of the same units", async () => {
    const pharmacyId = new mongoose.Types.ObjectId().toString();
    const medicineId = new mongoose.Types.ObjectId().toString();
    await Inventory.create({ pharmacyId, medicineId, stockQuantity: 10, reservedQuantity: 2, price: 100 });

    expect(await inventoryService.commitStock(pharmacyId, medicineId, 2)).not.toBeNull();
    // Nothing left to commit: the guard matches no document instead of going negative.
    expect(await inventoryService.commitStock(pharmacyId, medicineId, 2)).toBeNull();

    const row = await Inventory.findOne({ pharmacyId, medicineId });
    expect(row!.stockQuantity).toBe(8);
    expect(row!.reservedQuantity).toBe(0);
  });
});

describe("OrderService pack — commit at PACKED (FR-INV-04)", () => {
  it("commits the order's reservation when the order is packed", async () => {
    const { order, pharmacy, medicine, actor } = await seedPlacedOrder();
    await OrderService.applyConsoleTransition(order._id.toString(), actor, "accept", {
      version: order.version,
    });

    const accept = await Order.findById(order._id);
    await OrderService.applyConsoleTransition(order._id.toString(), actor, "pack", {
      version: accept!.version,
    });

    const inventory = await Inventory.findOne({ pharmacyId: pharmacy._id, medicineId: medicine._id });
    expect(inventory!.stockQuantity).toBe(8);
    expect(inventory!.reservedQuantity).toBe(0);
    expect((await Order.findById(order._id))!.status).toBe("PACKED");
  });

  it("releases rather than commits when the order is rejected", async () => {
    const { order, pharmacy, medicine, actor } = await seedPlacedOrder();
    await OrderService.applyConsoleTransition(order._id.toString(), actor, "accept", {
      version: order.version,
    });

    const accept = await Order.findById(order._id);
    await OrderService.applyConsoleTransition(order._id.toString(), actor, "reject", {
      version: accept!.version,
      reason: "Item not available in store",
    });

    const inventory = await Inventory.findOne({ pharmacyId: pharmacy._id, medicineId: medicine._id });
    // Rejection hands the promise back: on-hand is untouched, the hold is gone.
    expect(inventory!.stockQuantity).toBe(10);
    expect(inventory!.reservedQuantity).toBe(0);
  });

  it("refuses to pack an order that has not been accepted", async () => {
    const { order, pharmacy, medicine, actor } = await seedPlacedOrder();

    await expect(
      OrderService.applyConsoleTransition(order._id.toString(), actor, "pack", {
        version: order.version,
      }),
    ).rejects.toMatchObject({ code: "STATE_TRANSITION_INVALID" });

    // The refusal left the reservation intact.
    const inventory = await Inventory.findOne({ pharmacyId: pharmacy._id, medicineId: medicine._id });
    expect(inventory!.stockQuantity).toBe(10);
    expect(inventory!.reservedQuantity).toBe(2);
  });
});
