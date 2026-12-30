/**
 * V2 Consumer Phase 8 — Real DB & HTTP Integration Suite
 *
 * Unlike the mocked unit/route suites in `server/src/modules/v2/**`, this suite exercises the real
 * Express app (`createApp()`), real Mongoose schemas/unique indexes/atomic updates against an
 * ephemeral mongod, and the real provider registry (`test-utils/providers`). Only irreversible
 * external gateways (Razorpay, private object storage, SMS) are bound as deterministic fakes.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import type { Express } from "express";
import {
  CUSTOMER_REFRESH_COOKIE,
  IDEMPOTENCY_HEADER,
  WEBHOOK_SIGNATURE_HEADER,
} from "@amicure/shared";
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
import { AuditRecord } from "../audit/model";
import { DeliverySlot } from "../delivery/model";
import { Inventory } from "../inventory/model";
import { Medicine } from "../medicines/model";
import { Pharmacy } from "../pharmacies/model";
import { Zone } from "../../config/flags";
import { V2Consent, V2CustomerSession, V2DeviceToken } from "./customer/models";
import { V2Order, V2Payment, V2WebhookEvent } from "./orders/models";
import { expirePaymentHolds } from "./orders/order.service";
import { applyReviewDecision } from "./orders/prescription.service";

const CUSTOMER_HOST = "localhost:5173";

let mongo: MongoMemoryServer | undefined;
let app: Express;
let payment: FakePaymentProvider;
let storage: FakeStorageProvider;
let notifications: FakeNotificationProvider;

beforeAll(async () => {
  mongo = await startInMemoryMongo();
  payment = bindFakePaymentProvider();
  storage = bindFakeStorageProvider();
  notifications = bindFakeNotificationProvider();
  process.env.RAZORPAY_KEY_ID = "rzp_test_v2_integration";
  app = createApp();
  await Promise.all([
    Medicine.init(),
    Pharmacy.init(),
    V2CustomerSession.init(),
    V2Order.init(),
    V2Payment.init(),
    V2WebhookEvent.init(),
  ]);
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

function jpegBase64(): string {
  const buf = Buffer.alloc(2048);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  return buf.toString("base64");
}

function extractRefreshCookie(res: request.Response): string {
  const raw = res.headers["set-cookie"]?.[0] ?? "";
  return raw.split(";")[0] ?? "";
}

async function loginCustomer(phone: string) {
  const otpRes = await request(app)
    .post("/api/v2/customer/auth/request-otp")
    .set("Host", CUSTOMER_HOST)
    .send({ phone })
    .expect(200);

  const verifyRes = await request(app)
    .post("/api/v2/customer/auth/verify-otp")
    .set("Host", CUSTOMER_HOST)
    .send({ phone, otp: otpRes.body.devOtp })
    .expect(200);

  return {
    accessToken: verifyRes.body.accessToken as string,
    userId: verifyRes.body.profile.userId as string,
    cookie: extractRefreshCookie(verifyRes),
    setCookieHeader: verifyRes.headers["set-cookie"]?.[0] ?? "",
  };
}

async function seedCatalog() {
  const otcMed = await Medicine.create({
    name: "Dolo 650 Tablet",
    genericName: "Paracetamol",
    composition: ["Paracetamol 650mg"],
    manufacturer: "Micro Labs",
    packSize: "15 tablets",
    mrp: 35,
    sellingPrice: 30,
    rxRequired: false,
    ddiCovered: false,
    status: "active",
  });

  const rxMed = await Medicine.create({
    name: "Augmentin 625 Duo Tablet",
    genericName: "Amoxicillin + Clavulanic Acid",
    composition: ["Amoxicillin 500mg", "Clavulanic Acid 125mg"],
    manufacturer: "GSK",
    packSize: "10 tablets",
    mrp: 220,
    sellingPrice: 199,
    rxRequired: true,
    ddiCovered: false,
    status: "active",
  });

  const nearStore = await Pharmacy.create({
    name: "Amicure Pilot Store 01",
    address: { street: "10 Civil Lines", city: "Prayagraj", state: "UP", zipCode: "211001" },
    location: { type: "Point", coordinates: [81.8463, 25.4358] },
    contactNumber: "+919900001111",
    licenseNumber: "UP-PRY-V2-001",
    status: "active",
    onboardingStep: 4,
  });

  const farCheaperStore = await Pharmacy.create({
    name: "Far Discount Store",
    address: { street: "99 Station Rd", city: "Prayagraj", state: "UP", zipCode: "211001" },
    location: { type: "Point", coordinates: [81.8563, 25.4458] },
    contactNumber: "+919900002222",
    licenseNumber: "UP-PRY-V2-002",
    status: "active",
    onboardingStep: 4,
  });

  await Inventory.create([
    { pharmacyId: nearStore._id, medicineId: otcMed._id, stockQuantity: 10, reservedQuantity: 0, price: 32 },
    { pharmacyId: nearStore._id, medicineId: rxMed._id, stockQuantity: 6, reservedQuantity: 0, price: 199 },
    { pharmacyId: farCheaperStore._id, medicineId: otcMed._id, stockQuantity: 10, reservedQuantity: 0, price: 20 },
  ]);

  const slot = await DeliverySlot.create({
    date: new Date("2026-12-01T00:00:00.000Z"),
    startTime: "10:00",
    endTime: "12:00",
    capacity: 2,
    currentLoad: 0,
    isActive: true,
  });

  return { otcMed, rxMed, nearStore, farCheaperStore, slot };
}

describe("V2 Consumer DB + HTTP integration", () => {
  it("enforces host isolation, rotating refresh cookies, reuse-family revocation, and logout", async () => {
    await request(app)
      .get("/api/v2/customer/me")
      .set("Host", "evil.example")
      .expect(404);

    await request(app)
      .get("/api/v2/customer/me")
      .set("Host", "localhost:5174")
      .expect(403);

    const session = await loginCustomer("+919876543210");
    expect(session.setCookieHeader).toContain(`${CUSTOMER_REFRESH_COOKIE}=`);
    expect(session.setCookieHeader).toContain("HttpOnly");
    expect(session.setCookieHeader).not.toContain("Domain=");

    // Rotate refresh token
    const rotated = await request(app)
      .post("/api/v2/customer/auth/refresh")
      .set("Host", CUSTOMER_HOST)
      .set("Cookie", session.cookie)
      .expect(200);

    const newCookie = extractRefreshCookie(rotated);
    expect(newCookie).not.toBe(session.cookie);

    // Replaying the old refresh token revokes the entire family and records audit
    await request(app)
      .post("/api/v2/customer/auth/refresh")
      .set("Host", CUSTOMER_HOST)
      .set("Cookie", session.cookie)
      .expect(401);

    // Even the rotated token is now revoked because the family was compromised
    await request(app)
      .post("/api/v2/customer/auth/refresh")
      .set("Host", CUSTOMER_HOST)
      .set("Cookie", newCookie)
      .expect(401);

    const reuseAudit = await AuditRecord.findOne({ action: "auth.refresh_reuse_detected" });
    expect(reuseAudit).not.toBeNull();

    // Fresh login + explicit logout revokes session and clears cookie
    const fresh = await loginCustomer("+919876543210");
    const logoutRes = await request(app)
      .post("/api/v2/customer/auth/logout")
      .set("Host", CUSTOMER_HOST)
      .set("Cookie", fresh.cookie)
      .expect(200);
    expect(logoutRes.headers["set-cookie"]?.[0]).toContain(`${CUSTOMER_REFRESH_COOKIE}=;`);

    await request(app)
      .post("/api/v2/customer/auth/refresh")
      .set("Host", CUSTOMER_HOST)
      .set("Cookie", fresh.cookie)
      .expect(401);
  });

  it("serves catalog, ranks stores without price, returns bucketed stock, and isolates customer addresses", async () => {
    const { otcMed, rxMed, nearStore, farCheaperStore } = await seedCatalog();
    const custA = await loginCustomer("+919876543211");
    const custB = await loginCustomer("+919876543212");

    const addrRes = await request(app)
      .post("/api/v2/customer/me/addresses")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${custA.accessToken}`)
      .send({
        label: "Home",
        line1: "12 Civil Lines",
        city: "Prayagraj",
        state: "UP",
        zipCode: "211001",
      })
      .expect(201);

    // Cross-customer isolation on address
    await request(app)
      .patch(`/api/v2/customer/me/addresses/${addrRes.body.id}`)
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${custB.accessToken}`)
      .send({
        label: "Hijack",
        line1: "99 Other",
        city: "Prayagraj",
        state: "UP",
        zipCode: "211001",
      })
      .expect(404);

    const catalogRes = await request(app)
      .get("/api/v2/customer/medicines?q=Dolo")
      .set("Host", CUSTOMER_HOST)
      .expect(200);
    expect(catalogRes.body.data).toHaveLength(1);
    expect(catalogRes.body.data[0].mrpPaise).toBe(3500);
    expect(catalogRes.body.data[0].sellingPaise).toBeNull();

    // Stores ranked by fulfil-all -> ETA -> distance, never price
    const basket = JSON.stringify([
      { medicineId: otcMed._id.toString(), quantity: 1 },
      { medicineId: rxMed._id.toString(), quantity: 1 },
    ]);
    const storesRes = await request(app)
      .get(
        `/api/v2/customer/stores?lat=25.4358&lng=81.8463&radiusMeters=5000&items=${encodeURIComponent(basket)}`,
      )
      .set("Host", CUSTOMER_HOST)
      .expect(200);
    expect(storesRes.body.priceRankingUsed).toBe(false);
    expect(storesRes.body.stores[0].storeId).toBe(nearStore._id.toString());
    expect(storesRes.body.stores[0].canFulfilAll).toBe(true);
    expect(storesRes.body.stores[1].storeId).toBe(farCheaperStore._id.toString());
    expect(storesRes.body.stores[1].canFulfilAll).toBe(false);

    // Cart validate leaks no exact stock counts and detects cartVersion staleness when stock drops
    const cartRes1 = await request(app)
      .post("/api/v2/customer/cart/validate")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${custA.accessToken}`)
      .send({
        storeId: nearStore._id.toString(),
        items: [{ medicineId: otcMed._id.toString(), quantity: 2 }],
      })
      .expect(200);
    expect(cartRes1.body.lines[0].stockBucket).toBe("IN_STOCK");
    expect(cartRes1.body.lines[0]).not.toHaveProperty("stockQuantity");
    expect(cartRes1.body.lines[0]).not.toHaveProperty("reservedQuantity");

    await Inventory.updateOne(
      { pharmacyId: nearStore._id, medicineId: otcMed._id },
      { $set: { stockQuantity: 3 } },
    );

    const cartRes2 = await request(app)
      .post("/api/v2/customer/cart/validate")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${custA.accessToken}`)
      .send({
        storeId: nearStore._id.toString(),
        items: [{ medicineId: otcMed._id.toString(), quantity: 2 }],
      })
      .expect(200);
    expect(cartRes2.body.lines[0].stockBucket).toBe("LOW_STOCK");
    expect(cartRes2.body.cartVersion).not.toBe(cartRes1.body.cartVersion);
  });

  it("handles idempotent COD order creation, stale cartVersion rejection, and atomic cancel release", async () => {
    const { otcMed, nearStore, slot } = await seedCatalog();
    const cust = await loginCustomer("+919876543213");

    const addrRes = await request(app)
      .post("/api/v2/customer/me/addresses")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .send({
        label: "Home",
        line1: "12 Civil Lines",
        city: "Prayagraj",
        state: "UP",
        zipCode: "211001",
      })
      .expect(201);

    const cartRes = await request(app)
      .post("/api/v2/customer/cart/validate")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .send({
        storeId: nearStore._id.toString(),
        items: [{ medicineId: otcMed._id.toString(), quantity: 2 }],
      })
      .expect(200);

    // Stale cartVersion rejected cleanly
    await request(app)
      .post("/api/v2/customer/orders")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .set(IDEMPOTENCY_HEADER, "idem-stale-version-01")
      .send({
        storeId: nearStore._id.toString(),
        addressId: addrRes.body.id,
        slotId: slot._id.toString(),
        paymentMethod: "cod",
        cartVersion: cartRes.body.cartVersion + 1,
        items: [{ medicineId: otcMed._id.toString(), quantity: 2 }],
      })
      .expect(409);

    const orderBody = {
      storeId: nearStore._id.toString(),
      addressId: addrRes.body.id,
      slotId: slot._id.toString(),
      paymentMethod: "cod",
      cartVersion: cartRes.body.cartVersion,
      items: [{ medicineId: otcMed._id.toString(), quantity: 2 }],
    };

    const created = await request(app)
      .post("/api/v2/customer/orders")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .set(IDEMPOTENCY_HEADER, "idem-cod-order-0001")
      .send(orderBody)
      .expect(201);
    expect(created.body.state).toBe("PLACED");

    // Replay returns same order without reserving again
    const replayed = await request(app)
      .post("/api/v2/customer/orders")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .set(IDEMPOTENCY_HEADER, "idem-cod-order-0001")
      .send(orderBody)
      .expect(201);
    expect(replayed.body.id).toBe(created.body.id);

    // Conflict when key is reused with a different body
    await request(app)
      .post("/api/v2/customer/orders")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .set(IDEMPOTENCY_HEADER, "idem-cod-order-0001")
      .send({
        ...orderBody,
        items: [{ medicineId: otcMed._id.toString(), quantity: 1 }],
      })
      .expect(409);

    const invAfterCreate = await Inventory.findOne({ pharmacyId: nearStore._id, medicineId: otcMed._id });
    const slotAfterCreate = await DeliverySlot.findById(slot._id);
    expect(invAfterCreate?.reservedQuantity).toBe(2);
    expect(slotAfterCreate?.currentLoad).toBe(1);

    // Cancel returns both stock and slot load
    const cancelled = await request(app)
      .post(`/api/v2/customer/orders/${created.body.id}/cancel`)
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .send({ reason: "Changed my mind" })
      .expect(200);
    expect(cancelled.body.state).toBe("CANCELLED");

    const invAfterCancel = await Inventory.findOne({ pharmacyId: nearStore._id, medicineId: otcMed._id });
    const slotAfterCancel = await DeliverySlot.findById(slot._id);
    expect(invAfterCancel?.reservedQuantity).toBe(0);
    expect(slotAfterCancel?.currentLoad).toBe(0);
  });

  it("enforces Rx gate, prescription upload, Razorpay webhook dedup, refund, and late capture after hold expiry", async () => {
    const { rxMed, nearStore, slot } = await seedCatalog();
    const cust = await loginCustomer("+919876543214");
    const stranger = await loginCustomer("+919876543215");

    const addrRes = await request(app)
      .post("/api/v2/customer/me/addresses")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .send({
        label: "Home",
        line1: "12 Civil Lines",
        city: "Prayagraj",
        state: "UP",
        zipCode: "211001",
      })
      .expect(201);

    const cartRes = await request(app)
      .post("/api/v2/customer/cart/validate")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .send({
        storeId: nearStore._id.toString(),
        items: [{ medicineId: rxMed._id.toString(), quantity: 1 }],
      })
      .expect(200);
    expect(cartRes.body.requiresPrescription).toBe(true);

    const orderRes = await request(app)
      .post("/api/v2/customer/orders")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .set(IDEMPOTENCY_HEADER, "idem-rx-order-00001")
      .send({
        storeId: nearStore._id.toString(),
        addressId: addrRes.body.id,
        slotId: slot._id.toString(),
        paymentMethod: "razorpay",
        cartVersion: cartRes.body.cartVersion,
        items: [{ medicineId: rxMed._id.toString(), quantity: 1 }],
      })
      .expect(201);
    expect(orderRes.body.state).toBe("PENDING_PRESCRIPTION");

    // Cannot pay before pharmacist approves Rx
    await request(app)
      .post("/api/v2/customer/payments/intent")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .set(IDEMPOTENCY_HEADER, "idem-rx-pay-bypass1")
      .send({ orderId: orderRes.body.id, orderVersion: orderRes.body.version })
      .expect(409);

    // Magic-byte validation rejects fake JPEG
    await request(app)
      .post("/api/v2/customer/prescriptions")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .send({
        orderId: orderRes.body.id,
        fileName: "fake.jpg",
        declaredMimeType: "image/jpeg",
        contentBase64: Buffer.alloc(2048, 0x41).toString("base64"),
      })
      .expect(400);

    // Valid prescription upload
    const rxRes = await request(app)
      .post("/api/v2/customer/prescriptions")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .send({
        orderId: orderRes.body.id,
        fileName: "rx.jpg",
        declaredMimeType: "image/jpeg",
        contentBase64: jpegBase64(),
      })
      .expect(201);
    expect(storage.objects.size).toBe(1);

    // Stranger cannot inspect prescription
    await request(app)
      .get(`/api/v2/customer/prescriptions/${rxRes.body.id}`)
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${stranger.accessToken}`)
      .expect(404);

    // Pharmacist approves -> order moves to PENDING_PAYMENT (version incremented during upload + release)
    const afterUpload = await V2Order.findById(orderRes.body.id);
    await applyReviewDecision(
      {
        prescriptionId: rxRes.body.id as string,
        orderVersion: afterUpload!.version,
        pharmacistId: new mongoose.Types.ObjectId().toString(),
        decision: "approve",
        reviewedAt: new Date().toISOString(),
      },
      "corr-rx-approve",
    );

    const afterApprove = await request(app)
      .get(`/api/v2/customer/orders/${orderRes.body.id}`)
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .expect(200);
    expect(afterApprove.body.state).toBe("PENDING_PAYMENT");

    // Create payment intent + simulate Razorpay capture webhook + duplicate replay
    const intentRes = await request(app)
      .post("/api/v2/customer/payments/intent")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .set(IDEMPOTENCY_HEADER, "idem-rx-pay-0000001")
      .send({ orderId: orderRes.body.id, orderVersion: afterApprove.body.version })
      .expect(201);

    const webhookBody = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_v2_int_1",
            order_id: intentRes.body.providerOrderId,
            amount: afterApprove.body.totals.payablePaise,
            status: "captured",
          },
        },
      },
    };

    const wh1 = await request(app)
      .post("/api/v2/customer/webhooks/razorpay")
      .set("Host", CUSTOMER_HOST)
      .set(WEBHOOK_SIGNATURE_HEADER, "sig_valid")
      .send(webhookBody)
      .expect(200);
    expect(wh1.body.outcome).toBe("APPLIED");

    const wh2 = await request(app)
      .post("/api/v2/customer/webhooks/razorpay")
      .set("Host", CUSTOMER_HOST)
      .set(WEBHOOK_SIGNATURE_HEADER, "sig_valid")
      .send(webhookBody)
      .expect(200);
    expect(wh2.body.outcome).toBe("DUPLICATE");
    expect(await V2WebhookEvent.countDocuments()).toBe(1);

    const paidOrder = await request(app)
      .get(`/api/v2/customer/orders/${orderRes.body.id}`)
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .expect(200);
    expect(paidOrder.body.state).toBe("PLACED");
    expect(paidOrder.body.paymentState).toBe("CAPTURED");

    // Cancel triggers full refund
    await request(app)
      .post(`/api/v2/customer/orders/${orderRes.body.id}/cancel`)
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .send({ reason: "Cancel after pay" })
      .expect(200);
    const paymentRow = await V2Payment.findOne({ orderId: orderRes.body.id });
    expect(paymentRow?.state).toBe("REFUNDED");
    expect(paymentRow?.refundedPaise).toBe(afterApprove.body.totals.payablePaise);

    // Second order: hold expires, then late capture webhook arrives -> refundDuePaise recorded
    const otcMed = await Medicine.findOne({ rxRequired: false });
    const cart2 = await request(app)
      .post("/api/v2/customer/cart/validate")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .send({
        storeId: nearStore._id.toString(),
        items: [{ medicineId: otcMed!._id.toString(), quantity: 1 }],
      })
      .expect(200);

    const order2 = await request(app)
      .post("/api/v2/customer/orders")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .set(IDEMPOTENCY_HEADER, "idem-hold-exp-00001")
      .send({
        storeId: nearStore._id.toString(),
        addressId: addrRes.body.id,
        paymentMethod: "razorpay",
        cartVersion: cart2.body.cartVersion,
        items: [{ medicineId: otcMed!._id.toString(), quantity: 1 }],
      })
      .expect(201);

    const intent2 = await request(app)
      .post("/api/v2/customer/payments/intent")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .set(IDEMPOTENCY_HEADER, "idem-hold-pay-00001")
      .send({ orderId: order2.body.id, orderVersion: order2.body.version })
      .expect(201);

    await V2Order.updateOne(
      { _id: order2.body.id },
      { $set: { holdExpiresAt: new Date(Date.now() - 60_000) } },
    );
    const swept = await expirePaymentHolds(new Date());
    expect(swept.expired).toBe(1);

    await request(app)
      .post("/api/v2/customer/webhooks/razorpay")
      .set("Host", CUSTOMER_HOST)
      .set(WEBHOOK_SIGNATURE_HEADER, "sig_valid")
      .send({
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_v2_late_1",
              order_id: intent2.body.providerOrderId,
              amount: order2.body.totals.payablePaise,
              status: "captured",
            },
          },
        },
      })
      .expect(200);

    const expiredOrder = await V2Order.findById(order2.body.id);
    expect(expiredOrder?.state).toBe("EXPIRED");
    expect(expiredOrder?.refundDuePaise).toBe(order2.body.totals.payablePaise);
  });

  it("enforces tracking map gating, owner-only delivery OTP, DDI escalation, zone-flag blockers, consents and devices", async () => {
    const { otcMed, nearStore } = await seedCatalog();
    const cust = await loginCustomer("+919876543216");
    const otherCust = await loginCustomer("+919876543217");

    const addrRes = await request(app)
      .post("/api/v2/customer/me/addresses")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .send({
        label: "Home",
        line1: "12 Civil Lines",
        city: "Prayagraj",
        state: "UP",
        zipCode: "211001",
      })
      .expect(201);

    const cartRes = await request(app)
      .post("/api/v2/customer/cart/validate")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .send({
        storeId: nearStore._id.toString(),
        items: [{ medicineId: otcMed._id.toString(), quantity: 1 }],
      })
      .expect(200);
    // Uncovered medicine escalates to UNKNOWN requiring pharmacist verification
    expect(cartRes.body.ddi.severity).toBe("UNKNOWN");
    expect(cartRes.body.ddi.requiresPharmacistVerification).toBe(true);

    const orderRes = await request(app)
      .post("/api/v2/customer/orders")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .set(IDEMPOTENCY_HEADER, "idem-track-order-01")
      .send({
        storeId: nearStore._id.toString(),
        addressId: addrRes.body.id,
        paymentMethod: "cod",
        cartVersion: cartRes.body.cartVersion,
        items: [{ medicineId: otcMed._id.toString(), quantity: 1 }],
      })
      .expect(201);

    // Before OUT_FOR_DELIVERY: map closed & OTP unavailable
    const preTrack = await request(app)
      .get(`/api/v2/customer/orders/${orderRes.body.id}/tracking`)
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .expect(200);
    expect(preTrack.body.map.eligible).toBe(false);
    expect(preTrack.body.etaMinutes).toBeNull();

    const preOtp = await request(app)
      .get(`/api/v2/customer/orders/${orderRes.body.id}/delivery-otp`)
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .expect(200);
    expect(preOtp.body.available).toBe(false);
    expect(preOtp.body.otp).toBeNull();

    // Simulate dispatch handover state
    await V2Order.updateOne(
      { _id: orderRes.body.id },
      {
        $set: {
          state: "OUT_FOR_DELIVERY",
          deliveryState: "OUT_FOR_DELIVERY",
          delivery: {
            assignmentId: new mongoose.Types.ObjectId(),
            riderId: new mongoose.Types.ObjectId(),
            handoverOtp: "4829",
            otpExpiresAt: new Date(Date.now() + 30 * 60_000),
            lastLocation: { lat: 25.4358, lng: 81.8463, accuracyMeters: 12, recordedAt: new Date() },
          },
        },
      },
    );

    const liveTrack = await request(app)
      .get(`/api/v2/customer/orders/${orderRes.body.id}/tracking`)
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .expect(200);
    expect(liveTrack.body.map.eligible).toBe(true);
    expect(liveTrack.body.location.stale).toBe(false);

    const ownerOtp = await request(app)
      .get(`/api/v2/customer/orders/${orderRes.body.id}/delivery-otp`)
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .expect(200);
    expect(ownerOtp.body.available).toBe(true);
    expect(ownerOtp.body.otp).toBe("4829");

    // Foreign customer gets NOT_FOUND on OTP and tracking
    await request(app)
      .get(`/api/v2/customer/orders/${orderRes.body.id}/delivery-otp`)
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${otherCust.accessToken}`)
      .expect(404);

    // Express & Urgent gates report honest refusal
    const expressRes = await request(app)
      .get("/api/v2/customer/express/eligibility?pinCode=211001")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .expect(200);
    expect(expressRes.body.eligible).toBe(false);
    expect(expressRes.body.feePaise).toBeNull();

    const urgentRes = await request(app)
      .post(`/api/v2/customer/orders/${orderRes.body.id}/urgent`)
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .send({ reasonCode: "POST_OP_DISCHARGE", orderVersion: orderRes.body.version })
      .expect(403);
    expect(urgentRes.body.error.code).toBe("FLAG_DISABLED");

    // Release-blocked zone flags stay OFF even if DB overrides enable them
    await Zone.create({
      zoneId: "211001",
      name: "Prayagraj Pilot",
      flagOverrides: { FLAG_TEMPLATES: true, FLAG_REMINDERS: true },
    });

    const tplRes = await request(app)
      .get("/api/v2/customer/templates")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .expect(403);
    expect(tplRes.body.error.code).toBe("FLAG_DISABLED");

    const remRes = await request(app)
      .get("/api/v2/customer/reminders")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .expect(403);
    expect(remRes.body.error.code).toBe("FLAG_DISABLED");

    // Consents upsert & revoke + device token reassignment
    await request(app)
      .post("/api/v2/customer/consents")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .send({
        purpose: "reminders_push",
        granted: true,
        consentTextVersion: "v1-pending",
      })
      .expect(200);

    await request(app)
      .post("/api/v2/customer/consents")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .send({
        purpose: "reminders_push",
        granted: false,
        consentTextVersion: "v1-pending",
      })
      .expect(200);

    expect(await V2Consent.countDocuments({ customerId: cust.userId, purpose: "reminders_push" })).toBe(1);

    await request(app)
      .post("/api/v2/customer/devices")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${cust.accessToken}`)
      .send({ token: "fcm-token-shared-device-001", platform: "web" })
      .expect(201);

    await request(app)
      .post("/api/v2/customer/devices")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${otherCust.accessToken}`)
      .send({ token: "fcm-token-shared-device-001", platform: "web" })
      .expect(201);

    const tokenRow = await V2DeviceToken.findOne({ token: "fcm-token-shared-device-001" });
    expect(tokenRow?.customerId.toString()).toBe(otherCust.userId);
  });
});

it("authenticates a rider and returns the persisted profile only on the rider host", async () => {
  const host = "localhost:5175";
  const phone = "9876543210";
  await request(app).post("/api/v2/rider/auth/request-otp")
    .set("Host", host).send({ phone }).expect(200);
  const otp = notifications.messages[0]?.body.match(/\b[0-9]{6}\b/)?.[0];
  expect(otp).toBeDefined();
  const login = await request(app).post("/api/v2/rider/auth/verify-otp")
    .set("Host", host).send({ phone, otp }).expect(200);
  expect(typeof login.body.data.accessToken).toBe("string");
  const bearer = `Bearer ${login.body.data.accessToken}`;
  const profile = await request(app).get("/api/v2/rider/me")
    .set("Host", host).set("Authorization", bearer).expect(200);
  expect(profile.body.data).toEqual(login.body.data.rider);
  expect(profile.body.data.status).toBe("pending");
  const refresh = () => request(app).post("/api/v2/rider/auth/refresh")
    .set("Host", host).set("Cookie", extractRefreshCookie(login));
  const attempts = await Promise.all([refresh(), refresh()]);
  expect(attempts.map(res => res.status).sort()).toEqual([200, 401]);
  const renewed = attempts.find(res => res.status === 200)!;
  expect(typeof renewed.body.data.accessToken).toBe("string");
  await request(app).get("/api/v2/rider/me").set("Host", host)
    .set("Authorization", `Bearer ${renewed.body.data.accessToken}`).expect(200);
  await request(app).get("/api/v2/rider/me").set("Host", CUSTOMER_HOST)
    .set("Authorization", bearer).expect(403);
}, 20000);
