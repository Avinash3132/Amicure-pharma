/**
 * V1 admin console (V1-801).
 *
 * The admin surface is the operational backstop, so the assertions here are about the guarantees
 * it must not break: exception filters select the right rows, remediation goes through the order
 * and payment services (releasing reservations and refunding), and every remediation appends an
 * audit line with the admin's identity.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { clearDatabase, startInMemoryMongo, stopInMemoryMongo } from "../../test-utils/mongo";
import { bindFakePaymentProvider, type FakePaymentProvider } from "../../test-utils/providers";
import { Medicine } from "../medicines/model";
import { Inventory } from "../inventory/model";
import { Pharmacy } from "../pharmacies/model";
import { Order } from "../orders/model";
import { OrderService } from "../orders/service";
import { Payment } from "../payments/model";
import { AuditRecord } from "../audit/model";
import { AdminService, STUCK_ORDER_MINUTES } from "./service";

let mongo: MongoMemoryServer | undefined;
let payments: FakePaymentProvider;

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

async function seedMedicine(patch: Record<string, unknown> = {}) {
  return Medicine.create({
    name: "Paracetamol 500mg",
    composition: ["Paracetamol"],
    sellingPrice: 250,
    rxRequired: false,
    ddiCovered: false,
    status: "active",
    ...patch,
  });
}

async function seedInventory(pharmacyId: string, medicineId: string, stock = 10, price = 100) {
  return Inventory.create({
    pharmacyId,
    medicineId,
    stockQuantity: stock,
    reservedQuantity: 0,
    price,
    status: "in_stock",
  });
}

async function codOrder(pharmacyId: string, medicineId: string) {
  return OrderService.createOrder({
    userId: new mongoose.Types.ObjectId().toString(),
    pharmacyId,
    items: [{ medicineId, quantity: 1 }],
    address: { line1: "1 Main Rd", city: "Prayagraj", state: "Uttar Pradesh", pinCode: "211001" },
    slot: { type: "2-hour", windowStart: "10:00", windowEnd: "12:00" },
    paymentMethod: "cod",
  });
}

/** Moves `updatedAt` back in time without tripping the mongoose timestamp on the way. */
async function ageOrder(orderId: mongoose.Types.ObjectId, minutes: number) {
  await Order.collection.updateOne(
    { _id: orderId },
    { $set: { updatedAt: new Date(Date.now() - minutes * 60 * 1000) } },
  );
}

beforeAll(async () => {
  mongo = await startInMemoryMongo();
  payments = bindFakePaymentProvider();
}, 180_000);

afterAll(async () => {
  await stopInMemoryMongo(mongo);
});

afterEach(async () => {
  await clearDatabase();
  payments.reset();
});

describe("AdminService.getKpis", () => {
  it("counts orders, pharmacies and revenue from money actually received", async () => {
    const pharmacy = await seedPharmacy();
    await seedPharmacy({ status: "pending", licenseNumber: "PH-PENDING" });
    const medicine = await seedMedicine();
    await seedInventory(pharmacy._id.toString(), medicine._id.toString());

    await codOrder(pharmacy._id.toString(), medicine._id.toString());
    const delivered = await codOrder(pharmacy._id.toString(), medicine._id.toString());
    delivered.status = "DELIVERED";
    delivered.paymentStatus = "COD_COLLECTED";
    await delivered.save();

    const kpis = await AdminService.getKpis();

    expect(kpis.totalOrders).toBe(2);
    expect(kpis.completedOrders).toBe(1);
    expect(kpis.totalPharmacies).toBe(2);
    expect(kpis.verifiedPharmacies).toBe(1);
    expect(kpis.pendingPharmacies).toBe(1);
    // Only the COD_COLLECTED order is revenue; the live one contributes nothing.
    expect(kpis.totalRevenue).toBe(delivered.total);
  });
});

describe("AdminService.listOrders", () => {
  it("filters to orders carrying a payment_mismatch exception", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine();
    await seedInventory(pharmacy._id.toString(), medicine._id.toString());
    const clean = await codOrder(pharmacy._id.toString(), medicine._id.toString());
    const flagged = await codOrder(pharmacy._id.toString(), medicine._id.toString());
    await Order.updateOne({ _id: flagged._id }, { $set: { exceptions: ["payment_mismatch"] } });

    const page = await AdminService.listOrders({ exceptionType: "payment_mismatch" });

    expect(page.data).toHaveLength(1);
    expect(page.data[0]!._id).toBe(flagged._id.toString());
    expect(page.data[0]!._id).not.toBe(clean._id.toString());
  });

  it("derives a stuck_order exception from the age of an active order", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine();
    await seedInventory(pharmacy._id.toString(), medicine._id.toString());
    const order = await codOrder(pharmacy._id.toString(), medicine._id.toString());
    await ageOrder(order._id, STUCK_ORDER_MINUTES + 5);

    const stuck = await AdminService.listOrders({ exceptionType: "stuck_order" });
    expect(stuck.data.map((row) => row._id)).toContain(order._id.toString());
    expect(stuck.data[0]!.exceptions).toContain("stuck_order");
  });

  it("excludes a recently progressed order from the stuck filter", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine();
    await seedInventory(pharmacy._id.toString(), medicine._id.toString());
    await codOrder(pharmacy._id.toString(), medicine._id.toString());

    const stuck = await AdminService.listOrders({ exceptionType: "stuck_order" });
    expect(stuck.data).toHaveLength(0);
  });
});

describe("AdminService.resolveException", () => {
  it("rejects an unknown action", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine();
    await seedInventory(pharmacy._id.toString(), medicine._id.toString());
    const order = await codOrder(pharmacy._id.toString(), medicine._id.toString());

    await expect(
      AdminService.resolveException(order._id.toString(), { userId: new mongoose.Types.ObjectId().toString(), role: "admin" }, {
        action: "delete_everything",
        notes: "trying something",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("requires notes for statutory justification", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine();
    await seedInventory(pharmacy._id.toString(), medicine._id.toString());
    const order = await codOrder(pharmacy._id.toString(), medicine._id.toString());

    await expect(
      AdminService.resolveException(order._id.toString(), { userId: new mongoose.Types.ObjectId().toString(), role: "admin" }, {
        action: "contact_pharmacy",
        notes: "hi",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("cancels an order and releases its reservation", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine();
    await seedInventory(pharmacy._id.toString(), medicine._id.toString(), 5, 100);
    const order = await codOrder(pharmacy._id.toString(), medicine._id.toString());
    const adminId = new mongoose.Types.ObjectId().toString();

    const outcome = await AdminService.resolveException(order._id.toString(), { userId: adminId, role: "admin" }, {
      action: "order_cancellation",
      notes: "Customer requested cancellation by phone",
    });

    expect(outcome.result).toBe("cancelled");
    const fresh = await Order.findById(order._id);
    expect(fresh!.status).toBe("CANCELLED");
    const inventory = await Inventory.findOne({ pharmacyId: pharmacy._id, medicineId: medicine._id });
    expect(inventory!.reservedQuantity).toBe(0);
    // The remediation is on the record with the admin's identity.
    const audit = await AuditRecord.find({ action: "admin.action", resourceId: order._id.toString() });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.actorId).toBe(adminId);
  });

  it("refunds a captured online payment within the captured amount", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine();
    await seedInventory(pharmacy._id.toString(), medicine._id.toString(), 5, 100);
    const order = await OrderService.createOrder({
      userId: new mongoose.Types.ObjectId().toString(),
      pharmacyId: pharmacy._id.toString(),
      items: [{ medicineId: medicine._id.toString(), quantity: 1 }],
      address: { line1: "1 Main Rd", city: "Prayagraj", state: "Uttar Pradesh", pinCode: "211001" },
      slot: { type: "2-hour", windowStart: "10:00", windowEnd: "12:00" },
      paymentMethod: "razorpay",
    });
    await Order.updateOne(
      { _id: order._id },
      { $set: { status: "PLACED", paymentStatus: "CAPTURED" } },
    );
    await Payment.updateOne(
      { orderId: order._id },
      { $set: { status: "CAPTURED", razorpayPaymentId: "pay_test_1", amount: order.total } },
    );

    const outcome = await AdminService.resolveException(order._id.toString(), {
      userId: new mongoose.Types.ObjectId().toString(),
      role: "admin",
    }, { action: "manual_refund", notes: "Duplicate capture on a retried checkout" });

    expect(outcome.result).toBe("refunded");
    expect(payments.refunds).toHaveLength(1);
    const payment = await Payment.findOne({ orderId: order._id });
    expect(payment!.status).toBe("REFUNDED");
  });
});
