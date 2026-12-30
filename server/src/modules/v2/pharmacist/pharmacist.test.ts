import { beforeAll, beforeEach, afterAll, it, expect, vi } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { randomUUID, randomBytes } from "node:crypto";
import { createApp } from "../../../app";
import { signPortalAccessToken } from "../../../config/auth";
import { Pharmacy } from "../../pharmacies/model";
import { Medicine } from "../../medicines/model";
import { Inventory } from "../../inventory/model";
import { DeliverySlot } from "../../delivery/model";
import { AuditRecord } from "../../audit/model";
import { V2Order, V2Prescription, V2Payment } from "../orders/models";
import {
  PHARMACY_MODELS,
  PharmacyAccount,
  PharmacySession,
  PharmacyReceipt,
  PharmacyLeg,
  ShortageEvent,
  ShortageSignal,
} from "./models";
import { digest, type PharmacyActor } from "./common";
import { requestOtp, verifyLogin, refreshSession } from "./auth";
import {
  apply,
  invite,
  editInventory,
  claimReview,
  viewPrescription,
  aggregateShortages,
  recordShortage,
} from "./service";
import {
  decidePrescription,
  transitionOrder,
  unavailableItems,
} from "../orders/pharmacist.commands";
import {
  registerNotificationProvider,
  registerStorageProvider,
  type NotificationMessage,
} from "../../../providers";
import { evaluateDdi, clearDdiCache } from "../customer/ddi.service";
import {
  bindDdiDataset,
  unbindDdiDataset,
  pairKey,
} from "../customer/ddi.dataset";
let mongo: MongoMemoryReplSet,
  app: ReturnType<typeof createApp>,
  store: any,
  otherStore: any,
  medicine: any,
  owner: any,
  actor: PharmacyActor,
  access: string;
const messages: NotificationMessage[] = [];
const headers = { Host: "localhost:5174", Origin: "http://localhost:5174" };
const address = {
  street: "Test street",
  city: "Test city",
  state: "Test state",
  zipCode: "211010",
};
const base = "/api/v2/pharmacist";
async function token(account: any) {
  const id = randomUUID();
  await PharmacySession.create({
    _id: id,
    accountId: account._id,
    refreshHash: digest(randomUUID()),
    expiresAt: new Date(Date.now() + 3600000),
  });
  return signPortalAccessToken({
    portal: "pharmacist",
    role: account.role,
    userId: String(account._id),
    sessionId: id,
  }).token;
}
async function order(rx = false, method: "cod" | "razorpay" = "cod") {
  await Inventory.create({
    pharmacyId: store._id,
    medicineId: medicine._id,
    stockQuantity: 10,
    reservedQuantity: 2,
    price: 100,
    availability: "in_stock",
  });
  const row = await V2Order.create({
    customerId: new mongoose.Types.ObjectId(),
    storeId: store._id,
    storeName: store.name,
    items: [
      {
        medicineId: medicine._id,
        name: "Test item",
        quantity: 2,
        unitPaise: 10000,
        linePaise: 20000,
        rxRequired: rx,
      },
    ],
    totals: {
      itemsPaise: 20000,
      deliveryFeePaise: 0,
      handlingFeePaise: 0,
      discountPaise: 0,
      payablePaise: 20000,
    },
    state: rx ? "PENDING_PRESCRIPTION" : "PLACED",
    paymentState: method === "cod" ? "NOT_REQUIRED" : "PENDING",
    paymentMethod: method,
    deliveryState: "UNASSIGNED",
    requiresPrescription: rx,
    version: 1,
    cartVersion: 1,
    address: { ...address, line1: address.street, label: "Home" },
    reservation: [{ medicineId: medicine._id, quantity: 2 }],
    timeline: [],
    holdExpiresAt: rx ? new Date(Date.now() + 900000) : null,
  });
  if (rx) {
    const p = await V2Prescription.create({
      customerId: row.customerId,
      orderId: row._id,
      storageKey: "private/fixture",
      mimeType: "application/pdf",
      fileName: "fixture.pdf",
      sizeBytes: 2048,
      status: "UPLOADED",
      uploadedAt: new Date(),
    });
    row.prescriptionId = p._id as mongoose.Types.ObjectId;
    await row.save();
  }
  return row;
}
async function reviewInput(row: any) {
  const lease = await claimReview(actor, String(row._id), row.version);
  await viewPrescription(actor, String(row.prescriptionId), lease.leaseToken);
  return {
    version: row.version,
    leaseToken: lease.leaseToken,
    decision: "approve" as const,
    note: "",
    checkedItemIds: row.items.map((x: any) => String(x.medicineId)),
    verificationConfirmed: true,
    severeAcknowledged: false,
    datasetVersion: evaluateDdi(row.items.map((x: any) => String(x.medicineId)))
      .datasetVersion,
  };
}
const post = (path: string, body: any) =>
  request(app)
    .post(base + path)
    .set(headers)
    .set("Authorization", `Bearer ${access}`)
    .set("Idempotency-Key", randomUUID())
    .send(body);
beforeAll(async () => {
  process.env.PORTAL_MODE = "pharmacist";
  process.env.V2_JWT_KEY_PHARMACIST = randomBytes(32).toString("hex");
  mongo = await MongoMemoryReplSet.create({
    binary: { version: process.env.MONGOMS_VERSION ?? "7.0.24" },
    replSet: { count: 1, args: ["--nounixsocket"] },
  });
  await mongoose.connect(mongo.getUri());
  await Promise.all(
    [
      ...PHARMACY_MODELS,
      Pharmacy,
      Medicine,
      Inventory,
      V2Order,
      V2Prescription,
      V2Payment,
      AuditRecord,
      DeliverySlot,
    ].map((x) => x.init()),
  );
  registerNotificationProvider({
    name: "TEST ONLY",
    async send(m) {
      messages.push(m);
      return { providerMessageId: randomUUID(), channel: m.channel };
    },
  });
  registerStorageProvider({
    name: "TEST ONLY",
    async putObject(x) {
      return { key: x.key };
    },
    async getObject() {
      return Buffer.from("test");
    },
    async deleteObject() {},
    async createSignedDownloadUrl() {
      return "https://private.example.test/signed";
    },
  });
  app = createApp();
}, 180000);
beforeEach(async () => {
  for (const col of await mongoose.connection.db!.collections())
    await col.deleteMany({});
  messages.length = 0;
  unbindDdiDataset();
  clearDdiCache();
  store = await Pharmacy.create({
    name: "Fixture store",
    licenseNumber: randomUUID(),
    contactNumber: "+919111111111",
    address,
    location: { type: "Point", coordinates: [81.8, 25.4] },
    status: "active",
  });
  otherStore = await Pharmacy.create({
    name: "Other store",
    licenseNumber: randomUUID(),
    contactNumber: "+919111111112",
    address,
    location: { type: "Point", coordinates: [81.8, 25.4] },
    status: "active",
  });
  medicine = await Medicine.create({
    name: "Fixture medicine",
    status: "active",
  });
  owner = await PharmacyAccount.create({
    name: "Fixture pharmacist",
    phone: "+919111111111",
    storeId: store._id,
    owner: true,
    role: "pharmacist",
    clinicalApproved: true,
    pharmacistRegistration: "fixture-registration",
  });
  actor = {
    id: String(owner._id),
    storeId: String(store._id),
    role: "pharmacist",
    owner: true,
    correlationId: randomUUID(),
  };
  access = await token(owner);
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
  delete process.env.PORTAL_MODE;
  delete process.env.V2_JWT_KEY_PHARMACIST;
});
it("requires a live session, matched host and pharmacy token", async () => {
  const good = await request(app)
    .get(base + "/me")
    .set(headers)
    .set("Authorization", `Bearer ${access}`)
    .expect(200);
  expect(good.body.phoneMasked).not.toContain("9111111111");
  const forgedSession = signPortalAccessToken({
    portal: "pharmacist",
    role: "pharmacist",
    userId: String(owner._id),
    sessionId: randomUUID(),
  }).token;
  await request(app)
    .get(base + "/me")
    .set(headers)
    .set("Authorization", `Bearer ${forgedSession}`)
    .expect(401);
  await request(app)
    .get(base + "/me")
    .set("Host", "localhost:5173")
    .set("Authorization", `Bearer ${access}`)
    .expect(404);
  await request(app)
    .get(base + "/me")
    .set("Host", "evil.test")
    .set("X-Forwarded-Host", headers.Host)
    .set("Authorization", `Bearer ${access}`)
    .expect(404);
  const customer = signPortalAccessToken({
    portal: "customer",
    role: "customer",
    userId: String(owner._id),
    sessionId: randomUUID(),
  }).token;
  await request(app)
    .get(base + "/me")
    .set(headers)
    .set("Authorization", `Bearer ${customer}`)
    .expect(401);
});
it("denies CSRF, public admin access and caller-supplied scope", async () => {
  await request(app)
    .post(base + "/auth/refresh")
    .set("Host", headers.Host)
    .set("Origin", "https://evil.test")
    .expect(403);
  await request(app).get("/api/v1/inventory").set(headers).expect(404);
  await request(app)
    .get("/api/v2/admin/me")
    .set("Host", "localhost:5176")
    .expect(404);
  await post("/inventory", {
    medicineId: String(medicine._id),
    onHandQty: 10,
    pricePaise: 100,
    reason: "Test count",
    storeId: String(otherStore._id),
  }).expect(400);
});
it("blocks pending and suspended stores while permitting pending application status", async () => {
  await Pharmacy.updateOne({ _id: store._id }, { $set: { status: "pending" } });
  await request(app)
    .get(base + "/application")
    .set(headers)
    .set("Authorization", `Bearer ${access}`)
    .expect(200);
  await request(app)
    .get(base + "/inventory")
    .set(headers)
    .set("Authorization", `Bearer ${access}`)
    .expect(403);
  await Pharmacy.updateOne(
    { _id: store._id },
    { $set: { status: "suspended" } },
  );
  await request(app)
    .get(base + "/me")
    .set(headers)
    .set("Authorization", `Bearer ${access}`)
    .expect(401);
});
it("applications cannot self-approve and retry without duplicate stores", async () => {
  const phone = "+919222222222";
  const c = await requestOtp(phone, "application", "127.0.0.1");
  const code = messages.at(-1)!.body.match(/\b\d{6}\b/)![0];
  const input = {
    phone,
    name: "New pharmacy",
    ownerName: "New owner",
    licenseNumber: "NEW-123",
    pharmacistRegistration: "REG-123",
    address,
    latitude: 25.4,
    longitude: 81.8,
    consent: true,
  };
  const key = randomUUID();
  const result = await apply(input, c.challengeId, code, key);
  expect(await apply(input, c.challengeId, code, key)).toEqual(result);
  const account = await PharmacyAccount.findOne({ phone });
  expect(account).toMatchObject({
    role: "store_staff",
    clinicalApproved: false,
    owner: true,
  });
  expect((await Pharmacy.findById(result.storeId))!.status).toBe("pending");
  expect(await Pharmacy.countDocuments({ licenseNumber: "NEW-123" })).toBe(1);
});
it("OTP has no response secret and refresh reuse revokes only its family", async () => {
  const challenge = await requestOtp(owner.phone, "login", "127.0.0.1");
  expect(Object.keys(challenge)).toEqual(["challengeId", "expiresInSeconds"]);
  const code = messages.at(-1)!.body.match(/\b\d{6}\b/)![0];
  const signed = await verifyLogin(challenge.challengeId, code);
  await expect(verifyLogin(challenge.challengeId, code)).rejects.toMatchObject({
    code: "UNAUTHENTICATED",
  });
  const rotated = await refreshSession(signed.refresh);
  await expect(refreshSession(signed.refresh)).rejects.toMatchObject({
    code: "UNAUTHENTICATED",
  });
  await expect(refreshSession(rotated.refresh)).rejects.toMatchObject({
    code: "UNAUTHENTICATED",
  });
  await request(app)
    .get(base + "/me")
    .set(headers)
    .set("Authorization", `Bearer ${access}`)
    .expect(200);
});
it("staff cannot claim/view clinical records and order DTOs exclude patient data", async () => {
  const row = await order(true);
  owner.role = "store_staff";
  owner.clinicalApproved = false;
  await owner.save();
  access = await token(owner);
  await post(`/orders/${row._id}/claim`, { version: 1 }).expect(403);
  const r = await request(app)
    .get(base + `/orders/${row._id}`)
    .set(headers)
    .set("Authorization", `Bearer ${access}`)
    .expect(200);
  for (const key of [
    "customerId",
    "address",
    "delivery",
    "ddi",
    "prescription",
    "storageKey",
  ])
    expect(r.body).not.toHaveProperty(key);
  await V2Order.updateOne(
    { _id: row._id },
    { $set: { storeId: otherStore._id } },
  );
  await request(app)
    .get(base + `/orders/${row._id}`)
    .set(headers)
    .set("Authorization", `Bearer ${access}`)
    .expect(404);
});
it("invites remain staff-only and never persist the raw invitation secret", async () => {
  const key = randomUUID();
  const result = await invite(
    actor,
    { name: "Assistant", phone: "+919333333333" },
    key,
  );
  expect(result.token).toBeTruthy();
  expect(JSON.stringify(await PharmacyReceipt.find().lean())).not.toContain(
    result.token,
  );
  expect(
    (await PharmacyAccount.findOne({ phone: "+919333333333" }))!.role,
  ).toBe("store_staff");
  expect(
    (await invite(actor, { name: "Assistant", phone: "+919333333333" }, key))
      .token,
  ).toBeUndefined();
});
it("inventory rejects reductions below reservations and stale edits", async () => {
  await order();
  const inv = await Inventory.findOne({ pharmacyId: store._id });
  await expect(
    editInventory(
      actor,
      {
        medicineId: String(medicine._id),
        onHandQty: 1,
        pricePaise: 100,
        version: inv!.__v,
        reason: "Physical inventory count",
      },
      randomUUID(),
    ),
  ).rejects.toBeDefined();
  const input = {
    medicineId: String(medicine._id),
    onHandQty: 12,
    pricePaise: 10050,
    version: inv!.__v,
    reason: "Physical inventory count",
  };
  const key = randomUUID();
  const r = await editInventory(actor, input, key);
  expect(await editInventory(actor, input, key)).toEqual(r);
  await expect(editInventory(actor, input, randomUUID())).rejects.toMatchObject(
    { code: "VERSION_CONFLICT" },
  );
  const changed = await Inventory.findById(inv!._id);
  expect(changed!.reservedQuantity).toBe(2);
  expect(changed!.price).toBe(100.5);
});
it("accepts and packs COD once under concurrent retries", async () => {
  const row = await order();
  const accepted = await transitionOrder(
    actor,
    String(row._id),
    { version: 1, action: "accept", reason: "Store accepted order" },
    randomUUID(),
  );
  expect(accepted.state).toBe("ACCEPTED");
  const key = randomUUID(),
    input = {
      version: 2,
      action: "pack" as const,
      reason: "Items checked and packed",
    };
  const results = await Promise.all([
    transitionOrder(actor, String(row._id), input, key),
    transitionOrder(actor, String(row._id), input, key),
  ]);
  expect(results.every((x) => x.state === "PACKED")).toBe(true);
  const inv = await Inventory.findOne({ pharmacyId: store._id });
  expect(inv!.stockQuantity).toBe(8);
  expect(inv!.reservedQuantity).toBe(0);
  expect(await PharmacyLeg.countDocuments({ orderId: row._id })).toBe(1);
  expect(
    await AuditRecord.countDocuments({ action: "pharmacy.order_pack" }),
  ).toBe(1);
  await expect(
    transitionOrder(
      actor,
      String(row._id),
      { ...input, version: 3 },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ code: "STATE_TRANSITION_INVALID" });
});
it("rejects parallel conflicting commands without partial stock writes", async () => {
  const row = await order();
  await transitionOrder(
    actor,
    String(row._id),
    { version: 1, action: "accept", reason: "Store accepted order" },
    randomUUID(),
  );
  const results = await Promise.allSettled(
    ["pack", "reject"].map((action) =>
      transitionOrder(
        actor,
        String(row._id),
        {
          version: 2,
          action: action as "pack" | "reject",
          reason: "Concurrent test command",
        },
        randomUUID(),
      ),
    ),
  );
  expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  const inv = await Inventory.findOne({ pharmacyId: store._id });
  expect(inv!.reservedQuantity).toBe(0);
  expect([8, 10]).toContain(inv!.stockQuantity);
});
it("online fulfilment waits for capture; rejection records due without refund fabrication", async () => {
  const row = await order(false, "razorpay");
  await expect(
    transitionOrder(
      actor,
      String(row._id),
      { version: 1, action: "accept", reason: "Store accepted order" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ code: "PAYMENT_NOT_CAPTURED" });
  await V2Payment.create({
    orderId: row._id,
    customerId: row.customerId,
    method: "razorpay",
    state: "CAPTURED",
    amountPaise: 20000,
    capturedPaise: 20000,
    refundedPaise: 2000,
  });
  await transitionOrder(
    actor,
    String(row._id),
    { version: 1, action: "reject", reason: "Cannot fulfil this order" },
    randomUUID(),
  );
  expect((await V2Order.findById(row._id))!.refundDuePaise).toBe(18000);
  expect((await V2Payment.findOne({ orderId: row._id }))!.refundedPaise).toBe(
    2000,
  );
});
it("requires an owned, viewed lease plus complete independent verification", async () => {
  const row = await order(true);
  const claim = await claimReview(actor, String(row._id), 1);
  const second = { ...actor, id: String(new mongoose.Types.ObjectId()) };
  await expect(claimReview(second, String(row._id), 1)).rejects.toMatchObject({
    code: "CONFLICT",
  });
  const input = {
    version: 1,
    leaseToken: claim.leaseToken,
    decision: "approve" as const,
    note: "",
    checkedItemIds: [String(medicine._id)],
    verificationConfirmed: true,
    severeAcknowledged: false,
    datasetVersion: evaluateDdi([String(medicine._id)]).datasetVersion,
  };
  await expect(
    decidePrescription(actor, String(row._id), input, randomUUID()),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await viewPrescription(actor, String(row.prescriptionId), claim.leaseToken);
  await expect(
    decidePrescription(
      actor,
      String(row._id),
      { ...input, verificationConfirmed: false },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ code: "RX_REVIEW_REQUIRED" });
  await expect(
    decidePrescription(
      actor,
      String(row._id),
      { ...input, checkedItemIds: [] },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  const approved = await decidePrescription(
    actor,
    String(row._id),
    input,
    randomUUID(),
  );
  expect(approved.state).toBe("PLACED");
  expect(
    (await Inventory.findOne({ pharmacyId: store._id }))!.reservedQuantity,
  ).toBe(2);
});
it("approved online Rx moves to payment with a fresh 15-minute hold", async () => {
  const row = await order(true, "razorpay");
  const input = await reviewInput(row);
  const result = await decidePrescription(
    actor,
    String(row._id),
    input,
    randomUUID(),
  );
  expect(result.state).toBe("PENDING_PAYMENT");
  const current = await V2Order.findById(row._id);
  expect(current!.holdExpiresAt!.getTime() - Date.now()).toBeGreaterThan(
    890000,
  );
});
it("rejecting Rx releases reservations and cannot be replayed with different input", async () => {
  const row = await order(true);
  const input = {
    ...(await reviewInput(row)),
    decision: "reject" as const,
    reason: "ILLEGIBLE" as const,
  };
  const key = randomUUID();
  await decidePrescription(actor, String(row._id), input, key);
  expect(
    (await Inventory.findOne({ pharmacyId: store._id }))!.reservedQuantity,
  ).toBe(0);
  await expect(
    decidePrescription(
      actor,
      String(row._id),
      { ...input, reason: "INCOMPLETE" },
      key,
    ),
  ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
});
it("requires severe acknowledgement even if the data also has coverage gaps", async () => {
  const row = await order(true);
  const second = await Medicine.create({ name: "Second fixture" });
  await Inventory.create({
    medicineId: second._id,
    pharmacyId: store._id,
    stockQuantity: 5,
    reservedQuantity: 1,
    price: 10,
  });
  row.items.push({
    medicineId: second._id as mongoose.Types.ObjectId,
    name: "Second fixture",
    quantity: 1,
    unitPaise: 1000,
    linePaise: 1000,
    rxRequired: true,
  });
  row.reservation.push({
    medicineId: second._id as mongoose.Types.ObjectId,
    quantity: 1,
  });
  await row.save();
  bindDdiDataset({
    meta: { version: "test-severe", licensed: false, isTestData: true },
    coveredMedicineIds: new Set(),
    pairs: new Map([
      [
        pairKey(String(medicine._id), String(second._id)),
        {
          medicineAId: String(medicine._id),
          medicineBId: String(second._id),
          severity: "SEVERE",
          summary: "Synthetic test only",
        },
      ],
    ]),
  });
  clearDdiCache();
  const input = await reviewInput(row);
  await expect(
    decidePrescription(actor, String(row._id), input, randomUUID()),
  ).rejects.toMatchObject({ code: "RX_REVIEW_REQUIRED" });
  expect(
    (
      await decidePrescription(
        actor,
        String(row._id),
        { ...input, severeAcknowledged: true },
        randomUUID(),
      )
    ).state,
  ).toBe("PLACED");
});
it("pharmacists cannot set delivery or cash states", async () => {
  const row = await order();
  for (const action of ["deliver", "out_for_delivery", "collect_cash"])
    await post(`/orders/${row._id}/transition`, {
      version: 1,
      action,
      reason: "Invalid domain ownership",
    }).expect(400);
  expect((await V2Order.findById(row._id))!.state).toBe("PLACED");
});
it("unavailable reports and shortage replay cannot substitute or double-count", async () => {
  const row = await order();
  const key = randomUUID(),
    input = {
      version: 1,
      medicineIds: [String(medicine._id)],
      reason: "Physical item unavailable",
    };
  await unavailableItems(actor, String(row._id), input, key);
  await unavailableItems(actor, String(row._id), input, key);
  await aggregateShortages();
  await aggregateShortages();
  expect(await ShortageEvent.countDocuments()).toBe(1);
  expect((await ShortageSignal.findOne())!.count).toBe(1);
  const event = (await ShortageEvent.findOne().lean())!;
  for (const key of ["customerId", "orderId", "phone", "address", "reason"])
    expect(event).not.toHaveProperty(key);
  expect((await V2Order.findById(row._id))!.state).toBe("PLACED");
  await recordShortage(
    actor,
    [String(medicine._id)],
    randomUUID(),
    "STOCK_CONFLICT",
  );
  await aggregateShortages();
  expect((await ShortageSignal.findOne())!.count).toBe(2);
});
it("HTTP inventory command validates and persists shared stock with the version contract", async () => {
  await post("/inventory", {
    medicineId: String(medicine._id),
    onHandQty: 7,
    pricePaise: 12345,
    reason: "Verified initial physical count",
  }).expect(200);
  const rows = await request(app)
    .get(base + "/inventory")
    .set(headers)
    .set("Authorization", `Bearer ${access}`)
    .expect(200);
  expect(rows.body.data[0]).toMatchObject({
    onHandQty: 7,
    reservedQty: 0,
    availableQty: 7,
    pricePaise: 12345,
    version: 0,
  });
});
it("OTP HTTP endpoints issue only a secure host-only refresh cookie", async () => {
  const challenge = await request(app)
    .post(base + "/auth/request-otp")
    .set(headers)
    .send({ phone: owner.phone, purpose: "login" })
    .expect(200);
  const code = messages.at(-1)!.body.match(/\b\d{6}\b/)![0];
  const result = await request(app)
    .post(base + "/auth/verify")
    .set(headers)
    .send({ challengeId: challenge.body.challengeId, code })
    .expect(200);
  const cookie = String(result.headers["set-cookie"]);
  expect(cookie).toContain("__Host-amicure-pharmacist-refresh=");
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("Secure");
  expect(cookie).toContain("SameSite=Strict");
  expect(cookie).not.toContain("Domain=");
  expect(result.body).not.toHaveProperty("refresh");
});
it("an audit failure rolls packing and stock back together", async () => {
  const row = await order();
  await transitionOrder(
    actor,
    String(row._id),
    { version: 1, action: "accept", reason: "Initial acceptance check" },
    randomUUID(),
  );
  const spy = vi
    .spyOn(AuditRecord, "create")
    .mockRejectedValueOnce(new Error("Test-only audit outage"));
  try {
    await expect(
      transitionOrder(
        actor,
        String(row._id),
        { version: 2, action: "pack", reason: "Physical packing checked" },
        randomUUID(),
      ),
    ).rejects.toThrow("Test-only audit outage");
  } finally {
    spy.mockRestore();
  }
  expect((await V2Order.findById(row._id))!.state).toBe("ACCEPTED");
  expect(await Inventory.findOne({ pharmacyId: store._id })).toMatchObject({
    stockQuantity: 10,
    reservedQuantity: 2,
  });
  expect((await PharmacyLeg.findOne({ orderId: row._id }))!.state).toBe(
    "ACCEPTED",
  );
});

it.each(["suspended", "unapproved", "reassigned", "expired-prescription"])(
  "rechecks the original reviewer and prescription before packing: %s",
  async (change) => {
    const row = await order(true);
    const decision = await reviewInput(row);
    await decidePrescription(actor, String(row._id), decision, randomUUID());
    await transitionOrder(
      actor,
      String(row._id),
      { version: 2, action: "accept", reason: "Verify physical stock" },
      randomUUID(),
    );
    if (change === "expired-prescription")
      await V2Prescription.updateOne(
        { _id: row.prescriptionId },
        { expiresAt: new Date(Date.now() - 1000) },
      );
    else
      await PharmacyAccount.updateOne(
        { _id: owner._id },
        change === "suspended"
          ? { status: "suspended" }
          : change === "unapproved"
            ? { clinicalApproved: false }
            : { storeId: otherStore._id },
      );
    await expect(
      transitionOrder(
        actor,
        String(row._id),
        { version: 3, action: "pack", reason: "Verify physical stock" },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "RX_NOT_APPROVED" });
    expect((await V2Order.findById(row._id))!.state).toBe("ACCEPTED");
    expect(await Inventory.findOne({ pharmacyId: store._id })).toMatchObject({
      reservedQuantity: 2,
      stockQuantity: 10,
    });
  },
);

it("protects clinical routes with the live store, credential and session checks", async () => {
  const path = base + "/clinical/v3";
  const makeGet = (url: string, appInstance = app) =>
    request(appInstance)
      .get(path + url)
      .set(headers)
      .set("Authorization", "Bearer " + access);
  expect((await makeGet("/status").expect(200)).body.available).toBe(false);
  await makeGet("/reviews").expect(503);
  try {
    process.env.PHARMACIST_V3_MODE = "development-demo";
    process.env.PHARMACIST_V3_DEMO_STORE = String(store._id);
    const demoApp = createApp();
    await makeGet("/reviews", demoApp).expect(200);
    await makeGet("/reviews/RX-201/context", demoApp).expect(403);
    process.env.PHARMACIST_V3_DEMO_STORE = String(otherStore._id);
    await makeGet("/reviews", createApp()).expect(403);
    await PharmacyAccount.updateOne(
      { _id: owner._id },
      { clinicalApproved: false },
    );
    await makeGet("/reviews", demoApp).expect(403);
    await PharmacyAccount.updateOne(
      { _id: owner._id },
      { status: "suspended" },
    );
    await makeGet("/reviews", demoApp).expect(401);
  } finally {
    delete process.env.PHARMACIST_V3_MODE;
    delete process.env.PHARMACIST_V3_DEMO_STORE;
  }
});
