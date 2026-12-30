/**
 * Phase 10 / V1-901: golden-path end-to-end integration suite.
 *
 * This drives the real Express app (the one `index.ts` starts) over HTTP against an ephemeral
 * mongod, with the provider seams bound through the real registry. It is the acceptance test for
 * the whole product: search → cart → prescription upload → pharmacist approval → payment →
 * fulfilment → delivered, plus the audit trail that records it.
 *
 * Only the irreversible external calls are doubled — Razorpay, object storage, the SMS/WhatsApp
 * vendor. Everything else (routing, auth, reservation, optimistic locking, the order state
 * machine, the audit writer) is the production code path.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import request from "supertest";
import type { Express } from "express";
import { clearDatabase, startInMemoryMongo, stopInMemoryMongo } from "../../test-utils/mongo";
import {
  bindFakeNotificationProvider,
  bindFakePaymentProvider,
  bindFakeStorageProvider,
  type FakeNotificationProvider,
  type FakePaymentProvider,
  type FakeStorageProvider,
} from "../../test-utils/providers";
import { createApp } from "../../app";
import { Medicine } from "../medicines/model";
import { Inventory } from "../inventory/model";
import { Pharmacy } from "../pharmacies/model";
import { User, type IUser } from "../users/model";
import { Order } from "../orders/model";
import { AuditRecord } from "../audit/model";

const JWT_SECRET = "v1-golden-path-secret";

let mongo: MongoMemoryServer | undefined;
let app: Express;
let payment: FakePaymentProvider;
let storage: FakeStorageProvider;
let notifications: FakeNotificationProvider;

let phoneSeq = 0;

beforeAll(async () => {
  mongo = await startInMemoryMongo();
  payment = bindFakePaymentProvider();
  storage = bindFakeStorageProvider();
  notifications = bindFakeNotificationProvider();
  process.env.JWT_SECRET = JWT_SECRET;
  // `createPaymentOrder` refuses to run without the publishable key.
  process.env.RAZORPAY_KEY_ID = "rzp_test_goldenpath";
  app = createApp();
  // `$text` search (step 1) needs the text index built before the first query runs.
  await Medicine.init();
}, 180_000);

afterAll(async () => {
  await stopInMemoryMongo(mongo);
});

afterEach(async () => {
  await clearDatabase();
  payment.reset();
  storage.objects.clear();
  notifications.messages.length = 0;
});

/** A byte buffer that really starts with the JPEG magic bytes, padded past the 1 KiB minimum. */
function jpegBuffer(): Buffer {
  const buffer = Buffer.alloc(2048);
  [0xff, 0xd8, 0xff].forEach((byte, index) => {
    buffer[index] = byte;
  });
  return buffer;
}

function bearer(user: IUser): string {
  return `Bearer ${jwt.sign({ sub: user._id.toString() }, JWT_SECRET, { expiresIn: "1h" })}`;
}

async function seedUser(
  role: IUser["role"],
  overrides: Record<string, unknown> = {},
): Promise<IUser> {
  phoneSeq += 1;
  return User.create({
    phone: `+9198000${String(phoneSeq).padStart(5, "0")}`,
    role,
    name: `${role} ${phoneSeq}`,
    status: "active",
    ...overrides,
  });
}

async function seedPharmacy(): Promise<InstanceType<typeof Pharmacy>> {
  return Pharmacy.create({
    name: "Amicure Pilot Store 01",
    address: { street: "12 Civil Lines", city: "Prayagraj", state: "Uttar Pradesh", zipCode: "211001" },
    location: { type: "Point", coordinates: [81.8463, 25.4358] },
    contactNumber: "+915322400000",
    licenseNumber: `PH-${new mongoose.Types.ObjectId().toString()}`,
    status: "active",
    onboardingStep: 3,
  });
}

async function seedScheduleHMedicine(): Promise<InstanceType<typeof Medicine>> {
  return Medicine.create({
    name: "Augmentin 625 Duo Tablet",
    composition: ["Amoxicillin", "Clavulanic Acid"],
    manufacturer: "GlaxoSmithKline",
    sellingPrice: 210,
    rxRequired: true,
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

/** Read the order as staff so the optimistic-lock version is the one the console actually has. */
async function loadOrder(orderId: string, token: string) {
  const res = await request(app)
    .get(`/api/v1/orders/${orderId}`)
    .set("Authorization", token);
  expect(res.status).toBe(200);
  return res.body.data as { status: string; version: number };
}

async function consoleTransition(orderId: string, action: string, token: string) {
  const order = await loadOrder(orderId, token);
  return request(app)
    .post(`/api/v1/orders/${orderId}/${action}`)
    .set("Authorization", token)
    .send({ version: order.version });
}

describe("Golden path E2E (V1-901)", () => {
  it("drives search → cart → Rx → approval → payment → fulfilment → delivered with an audit trail", async () => {
    // ── Seeding: an active pharmacy, a Schedule H medicine, stock, and the four actors ──
    const pharmacy = await seedPharmacy();
    const medicine = await seedScheduleHMedicine();
    await seedInventory(pharmacy._id.toString(), medicine._id.toString(), 10, 199);

    const customer = await seedUser("customer");
    const staff = await seedUser("pharmacy_staff", { pharmacyId: pharmacy._id });
    const pharmacist = await seedUser("pharmacist", { pharmacyId: pharmacy._id });
    const admin = await seedUser("admin");

    // ── 1. Patient searches and discovers the Schedule H medicine ──
    const search = await request(app)
      .get("/api/v1/medicines")
      .query({ q: "Augmentin", rxRequired: "true" });
    expect(search.status).toBe(200);
    expect(search.body.data.map((m: { _id: string }) => m._id)).toContain(
      medicine._id.toString(),
    );

    // ── 2. Adds it to the cart and checks out for the 10:00–12:00 slot in Prayagraj 211001 ──
    const created = await request(app)
      .post("/api/v1/orders")
      .set("Authorization", bearer(customer))
      .set("Idempotency-Key", "golden-path-order-1")
      .send({
        pharmacyId: pharmacy._id.toString(),
        items: [{ medicineId: medicine._id.toString(), quantity: 2 }],
        address: { line1: "1 Main Rd", city: "Prayagraj", state: "Uttar Pradesh", pinCode: "211001" },
        slot: { type: "2-hour", windowStart: "10:00", windowEnd: "12:00" },
        paymentMethod: "razorpay",
        hasRx: true,
      });
    expect(created.status).toBe(201);
    const orderId = created.body.data.order._id as string;
    expect(created.body.data.order.status).toBe("PENDING_PRESCRIPTION");
    // The line was priced from the pharmacy's inventory, not the medicine master.
    expect(created.body.data.order.total).toBe(398);

    // An order waiting at the Rx gate cannot be paid for yet.
    const prematurePayment = await request(app)
      .post("/api/v1/payments/create-order")
      .set("Authorization", bearer(customer))
      .send({ orderId });
    expect(prematurePayment.status).toBe(409);
    expect(prematurePayment.body.error.code).toBe("STATE_TRANSITION_INVALID");

    // ── 3. Patient uploads the prescription document ──
    const upload = await request(app)
      .post("/api/v1/prescriptions/upload")
      .query({ orderId })
      .set("Authorization", bearer(customer))
      .attach("prescription", jpegBuffer(), { filename: "rx.jpg", contentType: "image/jpeg" });
    expect(upload.status).toBe(201);
    const prescriptionId = upload.body.data.prescriptionId as string;
    expect(upload.body.data.status).toBe("QUEUED");
    // The API returns a short-lived signed URL, never the object bytes.
    expect(upload.body.data.signedUrl).toContain("signed=test");

    // ── 4. Pharmacist picks it up from the queue and approves it ──
    const queue = await request(app)
      .get("/api/v1/prescriptions/queue")
      .set("Authorization", bearer(pharmacist));
    expect(queue.status).toBe(200);
    expect(queue.body.data.map((row: { _id: string }) => row._id)).toContain(prescriptionId);

    const review = await request(app)
      .patch(`/api/v1/prescriptions/${prescriptionId}/review`)
      .query({ action: "approve" })
      .set("Authorization", bearer(pharmacist))
      .send({ note: "Valid prescription, registration UP-PHARM-88219." });
    expect(review.status).toBe(200);
    expect(review.body.data.prescription.status).toBe("APPROVED");
    expect(review.body.data.orderStatus).toBe("PENDING_PAYMENT");

    // ── 5. Payment: Razorpay test order, verified Checkout signature, order to PLACED ──
    const intent = await request(app)
      .post("/api/v1/payments/create-order")
      .set("Authorization", bearer(customer))
      .send({ orderId });
    expect(intent.status).toBe(200);
    const razorpayOrderId = intent.body.data.razorpayOrderId as string;
    expect(intent.body.data.amountInPaise).toBe(39800);

    const verified = await request(app)
      .post("/api/v1/payments/verify")
      .set("Authorization", bearer(customer))
      .send({
        orderId,
        razorpayOrderId,
        razorpayPaymentId: "pay_test_goldenpath",
        razorpaySignature: "signature_test",
      });
    expect(verified.status).toBe(200);
    expect(verified.body.data.paymentStatus).toBe("CAPTURED");
    expect(verified.body.data.orderStatus).toBe("PLACED");

    // ── 6–9. Fulfilment: accept → pack → dispatch → deliver ──
    for (const [action, expected] of [
      ["accept", "ACCEPTED"],
      ["pack", "PACKED"],
      ["dispatch", "OUT_FOR_DELIVERY"],
      ["deliver", "DELIVERED"],
    ] as const) {
      const step = await consoleTransition(orderId, action, bearer(staff));
      expect(step.status, `${action} failed: ${JSON.stringify(step.body)}`).toBe(200);
      expect(step.body.data.order.status).toBe(expected);
    }

    const finalOrder = await loadOrder(orderId, bearer(customer));
    expect(finalOrder.status).toBe("DELIVERED");

    // ── Stock invariant: packing commits the promise into a sale (FR-INV-04) ──
    // Two units were reserved at checkout and committed when the order was packed, so they have
    // left the shelf exactly once: on-hand drops 10 → 8 and no reservation is left behind.
    const inventory = await Inventory.findOne({
      pharmacyId: pharmacy._id,
      medicineId: medicine._id,
    });
    expect(inventory!.stockQuantity).toBe(8);
    expect(inventory!.reservedQuantity).toBe(0);
    expect(inventory!.stockQuantity - inventory!.reservedQuantity).toBe(8);

    // ── 10. Append-only audit trail: every statutory step is recorded ──
    const audit = await request(app)
      .get("/api/v1/audit")
      .query({ limit: 200 })
      .set("Authorization", bearer(admin));
    expect(audit.status).toBe(404); // Audit HTTP is now private-admin only.
    const auditRows = await AuditRecord.find().select("action").lean();
    const actions = new Set(auditRows.map(row => row.action));
    for (const action of [
      "order.created",
      "prescription.uploaded",
      "prescription.reviewed",
      "payment.intent_created",
      "payment.captured",
    ]) {
      expect(actions, `missing audit action ${action}`).toContain(action);
    }

    // The external side effects went through the bound providers exactly once.
    expect(payment.intents).toHaveLength(1);
    expect(storage.objects.size).toBe(1);
    expect(notifications.messages).toHaveLength(0);
  });

  it("refuses a customer running a pharmacy console action", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedScheduleHMedicine();
    await seedInventory(pharmacy._id.toString(), medicine._id.toString(), 5, 100);
    const customer = await seedUser("customer");

    const created = await request(app)
      .post("/api/v1/orders")
      .set("Authorization", bearer(customer))
      .set("Idempotency-Key", "golden-path-authz-1")
      .send({
        pharmacyId: pharmacy._id.toString(),
        items: [{ medicineId: medicine._id.toString(), quantity: 1 }],
        address: { line1: "1 Main Rd", city: "Prayagraj", state: "Uttar Pradesh", pinCode: "211001" },
        slot: { type: "2-hour", windowStart: "10:00", windowEnd: "12:00" },
        paymentMethod: "cod",
      });
    const orderId = created.body.data.order._id as string;

    const forbidden = await request(app)
      .post(`/api/v1/orders/${orderId}/accept`)
      .set("Authorization", bearer(customer))
      .send({});
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe("FORBIDDEN");
  });

  it("stops at the Rx gate when the pharmacist rejects the prescription", async () => {
    const pharmacy = await seedPharmacy();
    const medicine = await seedScheduleHMedicine();
    await seedInventory(pharmacy._id.toString(), medicine._id.toString(), 5, 100);
    const customer = await seedUser("customer");
    const pharmacist = await seedUser("pharmacist", { pharmacyId: pharmacy._id });

    const created = await request(app)
      .post("/api/v1/orders")
      .set("Authorization", bearer(customer))
      .set("Idempotency-Key", "golden-path-reject-1")
      .send({
        pharmacyId: pharmacy._id.toString(),
        items: [{ medicineId: medicine._id.toString(), quantity: 1 }],
        address: { line1: "1 Main Rd", city: "Prayagraj", state: "Uttar Pradesh", pinCode: "211001" },
        slot: { type: "2-hour", windowStart: "10:00", windowEnd: "12:00" },
        paymentMethod: "cod",
        hasRx: true,
      });
    const orderId = created.body.data.order._id as string;

    const upload = await request(app)
      .post("/api/v1/prescriptions/upload")
      .query({ orderId })
      .set("Authorization", bearer(customer))
      .attach("prescription", jpegBuffer(), { filename: "rx.jpg", contentType: "image/jpeg" });
    const prescriptionId = upload.body.data.prescriptionId as string;

    const review = await request(app)
      .patch(`/api/v1/prescriptions/${prescriptionId}/review`)
      .query({ action: "reject" })
      .set("Authorization", bearer(pharmacist))
      .send({ reasonCode: "ILLEGIBLE", note: "Blurred scan" });
    expect(review.status).toBe(200);
    expect(review.body.data.orderStatus).toBe("REJECTED");

    // The reservation the customer's order had taken is released, and the exception is recorded
    // for the admin console's `rejected_prescription` filter.
    const inventory = await Inventory.findOne({
      pharmacyId: pharmacy._id,
      medicineId: medicine._id,
    });
    expect(inventory!.reservedQuantity).toBe(0);
    const order = await Order.findById(orderId);
    expect(order!.status).toBe("REJECTED");
    expect(order!.exceptions).toContain("rejected_prescription");
  });
});
