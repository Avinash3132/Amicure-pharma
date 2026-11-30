/**
 * V1 prescription module (V1-501 / V1-503 / V1-504).
 *
 * Exercises the real prescription service against an ephemeral mongod with the storage seam bound
 * through the real registry, so the invariants that matter are the ones under test: a renamed
 * executable cannot enter the store, upload is ownership- and state-gated, and a review decision
 * is the only thing that moves the linked order out of (or out of the way of) the Rx gate.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { clearDatabase, startInMemoryMongo, stopInMemoryMongo } from "../../test-utils/mongo";
import { bindFakeStorageProvider, type FakeStorageProvider } from "../../test-utils/providers";
import { Medicine } from "../medicines/model";
import { Inventory } from "../inventory/model";
import { Pharmacy } from "../pharmacies/model";
import { Order } from "../orders/model";
import { OrderService } from "../orders/service";
import { Prescription } from "./model";
import { PrescriptionService } from "./service";

let mongo: MongoMemoryServer | undefined;
let storage: FakeStorageProvider;

/** A byte buffer that really starts with the given magic bytes, padded past the 1 KiB minimum. */
function fileWithMagic(bytes: number[]): Buffer {
  const buffer = Buffer.alloc(2048);
  bytes.forEach((byte, index) => {
    buffer[index] = byte;
  });
  return buffer;
}

const JPEG_MAGIC = [0xff, 0xd8, 0xff];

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
    name: "Augmentin 625 Duo Tablet",
    composition: ["Amoxicillin", "Clavulanic Acid"],
    sellingPrice: 210,
    rxRequired: true,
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

async function seedRxOrder(pharmacyId: string, medicineId: string, customerId: string) {
  await seedInventory(pharmacyId, medicineId, 10, 199);
  return OrderService.createOrder({
    userId: customerId,
    pharmacyId,
    items: [{ medicineId, quantity: 2 }],
    address: { line1: "1 Main Rd", city: "Prayagraj", state: "Uttar Pradesh", pinCode: "211001" },
    slot: { type: "2-hour", windowStart: "10:00", windowEnd: "12:00" },
    paymentMethod: "razorpay",
    hasRx: true,
  });
}

beforeAll(async () => {
  mongo = await startInMemoryMongo();
  storage = bindFakeStorageProvider();
}, 180_000);

afterAll(async () => {
  await stopInMemoryMongo(mongo);
});

afterEach(async () => {
  await clearDatabase();
  storage.objects.clear();
});

describe("PrescriptionService.upload", () => {
  it("rejects a file whose content does not match its declared type (renamed executable)", async () => {
    const customerId = new mongoose.Types.ObjectId().toString();
    // PKZIP magic, but declared as a JPEG.
    const zip = fileWithMagic([0x50, 0x4b, 0x03, 0x04]);

    await expect(
      PrescriptionService.upload(
        customerId,
        { buffer: zip, fileName: "rx.jpg", declaredMimeType: "image/jpeg" },
        "req-1",
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    expect(storage.objects.size).toBe(0);
    expect(await Prescription.countDocuments({})).toBe(0);
  });

  it("stores the object under a private key and records a QUEUED prescription", async () => {
    const customerId = new mongoose.Types.ObjectId().toString();

    const result = await PrescriptionService.upload(
      customerId,
      { buffer: fileWithMagic(JPEG_MAGIC), fileName: "rx.jpg", declaredMimeType: "image/jpeg" },
      "req-2",
    );

    expect(result.status).toBe("QUEUED");
    expect(result.signedUrl).toContain("signed=test");
    expect(storage.objects.size).toBe(1);
    const [key] = [...storage.objects.keys()];
    expect(key.startsWith(`prescriptions/${customerId}/`)).toBe(true);

    const stored = await Prescription.findById(result.prescriptionId);
    expect(stored!.status).toBe("QUEUED");
    expect(stored!.storageKey).toBe(key);
  });

  it("refuses to attach a prescription to an order that does not need one", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine({ rxRequired: false });
    const customerId = new mongoose.Types.ObjectId().toString();
    await seedInventory(pharmacy._id.toString(), medicine._id.toString(), 5, 100);
    const order = await OrderService.createOrder({
      userId: customerId,
      pharmacyId: pharmacy._id.toString(),
      items: [{ medicineId: medicine._id.toString(), quantity: 1 }],
      address: { line1: "1 Main Rd", city: "Prayagraj", state: "Uttar Pradesh", pinCode: "211001" },
      slot: { type: "2-hour", windowStart: "10:00", windowEnd: "12:00" },
      paymentMethod: "cod",
    });
    expect(order.status).toBe("PLACED");

    await expect(
      PrescriptionService.upload(
        customerId,
        {
          orderId: order._id.toString(),
          buffer: fileWithMagic(JPEG_MAGIC),
          fileName: "rx.jpg",
          declaredMimeType: "image/jpeg",
        },
        "req-3",
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("refuses to attach a prescription to an Rx order that has already left the gate", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine();
    const customerId = new mongoose.Types.ObjectId().toString();
    const order = await seedRxOrder(pharmacy._id.toString(), medicine._id.toString(), customerId);
    // Simulate the gate having been cleared elsewhere (e.g. an earlier approval).
    await Order.updateOne({ _id: order._id }, { $set: { status: "PENDING_PAYMENT" } });

    await expect(
      PrescriptionService.upload(
        customerId,
        {
          orderId: order._id.toString(),
          buffer: fileWithMagic(JPEG_MAGIC),
          fileName: "rx.jpg",
          declaredMimeType: "image/jpeg",
        },
        "req-3b",
      ),
    ).rejects.toMatchObject({ code: "STATE_TRANSITION_INVALID" });
  });
});

describe("PrescriptionService.getForReview", () => {
  it("claims a QUEUED prescription for the reviewer", async () => {
    const customerId = new mongoose.Types.ObjectId().toString();
    const reviewerId = new mongoose.Types.ObjectId().toString();
    const { prescriptionId } = await PrescriptionService.upload(
      customerId,
      { buffer: fileWithMagic(JPEG_MAGIC), fileName: "rx.jpg", declaredMimeType: "image/jpeg" },
      "req-4",
    );

    const review = await PrescriptionService.getForReview(prescriptionId, {
      userId: reviewerId,
      role: "pharmacist",
    });

    expect(review.prescription.status).toBe("REVIEWING");
    expect(review.prescription.reviewerId).toBe(reviewerId);
    expect(review.signedUrl).toContain("signed=test");
  });
});

describe("PrescriptionService.review", () => {
  it("approving a razorpay Rx order releases the gate to PENDING_PAYMENT", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine();
    const customerId = new mongoose.Types.ObjectId().toString();
    const order = await seedRxOrder(pharmacy._id.toString(), medicine._id.toString(), customerId);
    expect(order.status).toBe("PENDING_PRESCRIPTION");

    const { prescriptionId } = await PrescriptionService.upload(
      customerId,
      {
        orderId: order._id.toString(),
        buffer: fileWithMagic(JPEG_MAGIC),
        fileName: "rx.jpg",
        declaredMimeType: "image/jpeg",
      },
      "req-5",
    );

    const outcome = await PrescriptionService.review(
      prescriptionId,
      { userId: new mongoose.Types.ObjectId().toString(), role: "pharmacist" },
      { action: "approve" },
      "req-5",
    );

    expect(outcome.prescription.status).toBe("APPROVED");
    expect(outcome.orderStatus).toBe("PENDING_PAYMENT");
    const fresh = await Order.findById(order._id);
    expect(fresh!.status).toBe("PENDING_PAYMENT");
    expect(fresh!.paymentStatus).toBe("PENDING");
    expect(fresh!.holdExpiresAt).toBeInstanceOf(Date);
    // Approval keeps the reservation: the stock is still held for the customer.
    const inventory = await Inventory.findOne({ pharmacyId: pharmacy._id, medicineId: medicine._id });
    expect(inventory!.reservedQuantity).toBe(2);
  });

  it("rejecting an Rx order releases the reservation and records the exception", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine();
    const customerId = new mongoose.Types.ObjectId().toString();
    const order = await seedRxOrder(pharmacy._id.toString(), medicine._id.toString(), customerId);

    const { prescriptionId } = await PrescriptionService.upload(
      customerId,
      {
        orderId: order._id.toString(),
        buffer: fileWithMagic(JPEG_MAGIC),
        fileName: "rx.jpg",
        declaredMimeType: "image/jpeg",
      },
      "req-6",
    );

    const outcome = await PrescriptionService.review(
      prescriptionId,
      { userId: new mongoose.Types.ObjectId().toString(), role: "pharmacist" },
      { action: "reject", reasonCode: "ILLEGIBLE", note: "Blurred scan" },
      "req-6",
    );

    expect(outcome.prescription.status).toBe("REJECTED");
    expect(outcome.orderStatus).toBe("REJECTED");
    const fresh = await Order.findById(order._id);
    expect(fresh!.status).toBe("REJECTED");
    expect(fresh!.exceptions).toContain("rejected_prescription");
    const inventory = await Inventory.findOne({ pharmacyId: pharmacy._id, medicineId: medicine._id });
    expect(inventory!.reservedQuantity).toBe(0);
  });

  it("refuses a second decision on an already-reviewed prescription", async () => {
    const customerId = new mongoose.Types.ObjectId().toString();
    const reviewerId = new mongoose.Types.ObjectId().toString();
    const { prescriptionId } = await PrescriptionService.upload(
      customerId,
      { buffer: fileWithMagic(JPEG_MAGIC), fileName: "rx.jpg", declaredMimeType: "image/jpeg" },
      "req-7",
    );

    await PrescriptionService.review(prescriptionId, { userId: reviewerId, role: "pharmacist" }, { action: "approve" }, "req-7");
    await expect(
      PrescriptionService.review(prescriptionId, { userId: reviewerId, role: "pharmacist" }, { action: "reject", reasonCode: "ILLEGIBLE" }, "req-7"),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("PrescriptionService.queue", () => {
  it("lists only waiting prescriptions, oldest first", async () => {
    const customerId = new mongoose.Types.ObjectId().toString();
    await PrescriptionService.upload(
      customerId,
      { buffer: fileWithMagic(JPEG_MAGIC), fileName: "rx.jpg", declaredMimeType: "image/jpeg" },
      "req-8",
    );
    await PrescriptionService.upload(
      customerId,
      { buffer: fileWithMagic(JPEG_MAGIC), fileName: "rx2.jpg", declaredMimeType: "image/jpeg" },
      "req-8",
    );

    const queue = await PrescriptionService.queue(50);
    expect(queue).toHaveLength(2);
    expect(queue[0]!.ageMinutes).toBeGreaterThanOrEqual(0);
    expect(queue.every((item) => item.status === "QUEUED")).toBe(true);
  });
});
