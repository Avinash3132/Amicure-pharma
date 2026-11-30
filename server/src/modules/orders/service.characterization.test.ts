/**
 * Characterization tests for the V1 order-creation path.
 *
 * This suite originally pinned the behaviour of `OrderService.createOrder` as it stood at commit
 * b375353 and recorded three P0 gaps: V2-C-01-01 (creation reserved no inventory), V2-C-01-02
 * (no `pharmacyId`, so the single-store invariant was unrepresentable) and V2-C-01-04 (no
 * payment method or payment state was persisted).
 *
 * Phase 8 closed all three on this path. The original file stated the migration rule explicitly:
 * "When Phase 4 wires reservation into this path, the 'does not reserve inventory' case must be
 * replaced with its positive counterpart." That is what this revision does — the negative P0
 * cases are replaced by their positive counterparts, and the suite now characterizes the
 * *current* `createOrder` contract against a real mongod rather than a mocked one, so the
 * reservation and pricing invariants are exercised where they actually live.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { clearDatabase, startInMemoryMongo, stopInMemoryMongo } from "../../test-utils/mongo";
import { Medicine } from "../medicines/model";
import { Inventory } from "../inventory/model";
import { Pharmacy } from "../pharmacies/model";
import { Order } from "./model";
import { COD_LIMIT_RUPEES, OrderService } from "./service";

let mongo: MongoMemoryServer | undefined;

/** A minimal, valid createOrder input for an active pharmacy. */
function baseOrder(pharmacyId: string, medicineId: string) {
  return {
    userId: new mongoose.Types.ObjectId().toString(),
    pharmacyId,
    items: [{ medicineId, quantity: 2 }],
    address: {
      line1: "1 Main Rd",
      city: "Prayagraj",
      state: "Uttar Pradesh",
      pinCode: "211001",
    },
    slot: { type: "2-hour" as const, windowStart: "10:00", windowEnd: "12:00" },
    paymentMethod: "cod" as const,
  };
}

async function seedPharmacy(overrides: Record<string, unknown> = {}) {
  return Pharmacy.create({
    name: "Civil Lines Pharmacy",
    address: { street: "12 Civil Lines", city: "Prayagraj", state: "Uttar Pradesh", zipCode: "211001" },
    location: { type: "Point", coordinates: [81.8463, 25.4358] },
    contactNumber: "+915322400000",
    licenseNumber: `PH-${new mongoose.Types.ObjectId().toString()}`,
    status: "active",
    onboardingStep: 3,
    ...overrides,
  });
}

async function seedMedicine(overrides: Record<string, unknown> = {}) {
  return Medicine.create({
    name: "Paracetamol 500mg",
    composition: ["Paracetamol"],
    sellingPrice: 250,
    rxRequired: false,
    ddiCovered: false,
    status: "active",
    ...overrides,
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

beforeAll(async () => {
  mongo = await startInMemoryMongo();
}, 180_000);

afterAll(async () => {
  await stopInMemoryMongo(mongo);
});

afterEach(async () => {
  await clearDatabase();
});

describe("OrderService.createOrder — V1 characterization", () => {
  it("rejects a medicine that does not exist and reserves nothing", async () => {
    const pharmacy = await seedPharmacy();

    await expect(
      OrderService.createOrder({
        ...baseOrder(pharmacy._id.toString(), new mongoose.Types.ObjectId().toString()),
      }),
    ).rejects.toMatchObject({ code: "MEDICINE_NOT_FOUND" });

    expect(await Order.countDocuments({})).toBe(0);
    expect(await Inventory.countDocuments({ reservedQuantity: { $gt: 0 } })).toBe(0);
  });

  it("rejects a non-active medicine", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine({ status: "retired", name: "Retired Syrup" });

    await expect(
      OrderService.createOrder(baseOrder(pharmacy._id.toString(), medicine._id.toString())),
    ).rejects.toMatchObject({ code: "MEDICINE_RETIRED" });
  });

  it("prices the order from the pharmacy's inventory, not the medicine master price", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine({ sellingPrice: 250 });
    await seedInventory(pharmacy._id.toString(), medicine._id.toString(), 10, 199);

    const order = await OrderService.createOrder(
      baseOrder(pharmacy._id.toString(), medicine._id.toString()),
    );

    // 2 × ₹199 from inventory, never 2 × ₹250 from the medicine master.
    expect(order.subtotal).toBe(398);
    expect(order.total).toBe(398);
    expect(order.items[0]!.pricePerUnit).toBe(199);
  });

  it("V2-C-01-01 (closed): reserves stock atomically and records exactly what it took", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine();
    await seedInventory(pharmacy._id.toString(), medicine._id.toString(), 10, 100);

    const order = await OrderService.createOrder(
      baseOrder(pharmacy._id.toString(), medicine._id.toString()),
    );

    const inventory = await Inventory.findOne({
      pharmacyId: pharmacy._id,
      medicineId: medicine._id,
    });
    expect(inventory!.reservedQuantity).toBe(2);
    expect(order.reservation).toHaveLength(1);
    expect(order.reservation[0]!.quantity).toBe(2);
  });

  it("V2-C-01-02 (closed): persists the pharmacyId, so the single-store invariant is representable", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine();
    await seedInventory(pharmacy._id.toString(), medicine._id.toString(), 10, 100);

    const order = await OrderService.createOrder(
      baseOrder(pharmacy._id.toString(), medicine._id.toString()),
    );

    expect(order.pharmacyId.toString()).toBe(pharmacy._id.toString());
    // COD needs no payment gate: the order is live immediately.
    expect(order.status).toBe("PLACED");
    expect(order.paymentStatus).toBe("COD_PENDING");
  });

  it("V2-C-01-04 (closed): persists the payment method and an online order waits in PENDING_PAYMENT", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine();
    await seedInventory(pharmacy._id.toString(), medicine._id.toString(), 10, 100);

    const order = await OrderService.createOrder({
      ...baseOrder(pharmacy._id.toString(), medicine._id.toString()),
      paymentMethod: "razorpay",
    });

    expect(order.paymentMethod).toBe("razorpay");
    expect(order.paymentStatus).toBe("PENDING");
    expect(order.status).toBe("PENDING_PAYMENT");
    // The hold is what makes an abandoned checkout expire instead of blocking stock forever.
    expect(order.holdExpiresAt).toBeInstanceOf(Date);
  });

  it("refuses a COD order above the ceiling and releases the stock it had taken", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine();
    await seedInventory(pharmacy._id.toString(), medicine._id.toString(), 10, COD_LIMIT_RUPEES);

    await expect(
      OrderService.createOrder({
        ...baseOrder(pharmacy._id.toString(), medicine._id.toString()),
        items: [{ medicineId: medicine._id.toString(), quantity: 2 }],
      }),
    ).rejects.toMatchObject({ code: "COD_LIMIT_EXCEEDED" });

    const inventory = await Inventory.findOne({
      pharmacyId: pharmacy._id,
      medicineId: medicine._id,
    });
    expect(inventory!.reservedQuantity).toBe(0);
    expect(await Order.countDocuments({})).toBe(0);
  });

  it("releases every line it had already reserved when a later line fails", async () => {
    const pharmacy = await seedPharmacy();
    const inStock = await seedMedicine({ name: "In Stock" });
    await seedInventory(pharmacy._id.toString(), inStock._id.toString(), 5, 100);
    const missing = new mongoose.Types.ObjectId();

    await expect(
      OrderService.createOrder({
        ...baseOrder(pharmacy._id.toString(), inStock._id.toString()),
        items: [
          { medicineId: inStock._id.toString(), quantity: 1 },
          { medicineId: missing.toString(), quantity: 1 },
        ],
      }),
    ).rejects.toMatchObject({ code: "MEDICINE_NOT_FOUND" });

    const inventory = await Inventory.findOne({
      pharmacyId: pharmacy._id,
      medicineId: inStock._id,
    });
    expect(inventory!.reservedQuantity).toBe(0);
  });

  it("cannot oversell: a reservation larger than available stock is refused", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine();
    await seedInventory(pharmacy._id.toString(), medicine._id.toString(), 1, 100);

    await expect(
      OrderService.createOrder({
        ...baseOrder(pharmacy._id.toString(), medicine._id.toString()),
        items: [{ medicineId: medicine._id.toString(), quantity: 2 }],
      }),
    ).rejects.toMatchObject({ code: "OUT_OF_STOCK" });
  });
});
