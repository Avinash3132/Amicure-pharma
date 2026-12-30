import express from "express";
import request from "supertest";
import { partnerRoutes } from "./partners";
import { v2ErrorHandler } from "../../middleware/v2-error-handler";
import { V4LogisticsTask } from "../v2/rider/v4-tasks.service";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { randomUUID, createHmac } from "node:crypto";
import { communityMigration } from "./migration";
import { Partner, Zone, Work, Outbox } from "./models";
import { claimWork, screenDonation, responseStats, queue } from "./community";
import { dispatchOne } from "./outbox";
import { validSignature } from "./partners";
import { PharmacyAccount } from "../v2/pharmacist/models";
import { V4Donation } from "../v2/customer/v4/models";
import { clinicalTransaction } from "../v3/foundation/transaction";
import { publishReadiness } from "./readiness";
import { V2Delivery } from "../v2/rider/delivery.service";
const id = () => new mongoose.Types.ObjectId().toString();
let mongo: MongoMemoryReplSet;
beforeAll(async () => {
  process.env.COMMUNITY_V4_MODE = "local_simulation";
  mongo = await MongoMemoryReplSet.create({
    binary: { version: "7.0.24" },
    replSet: { count: 1, args: ["--nounixsocket"] },
  });
  await mongoose.connect(mongo.getUri());
  await communityMigration.up({
    dryRun: false,
    appliedIds: new Set(),
    log: { info() {}, warn() {} },
  });
}, 120000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  for (const c of await mongoose.connection.db!.collections())
    await c.deleteMany({});
});
async function fixture() {
  const store = id(),
    future = new Date(Date.now() + 86400000),
    zone = "211001";
  await Zone.create({ _id: zone, name: "Local", pilots: ["donations"] });
  const p = await Partner.create({
    name: "Local NGO",
    kind: "NGO",
    zone,
    state: "VERIFIED",
    evidence: "training",
    applicant: "operator",
    expiresAt: future,
  });
  const d = await V4Donation.create({
    patientId: id(),
    idempotencyKey: randomUUID(),
    medicineName: "Training",
    packDescription: "Synthetic",
    batchNumber: "AB01",
    expiryDate: future,
    quantity: 1,
    sealIntact: true,
    storageDeclaration: "Training declaration",
    piiRemovedConfirmed: true,
    status: "SCREENING",
  });
  const w = await Work.create({
    kind: "donation-reviews",
    source: d.id,
    store,
    zone,
    partner: p.id,
    title: "Training pack",
  });
  const staff = await Promise.all(
    [1, 2].map(async (n) => ({
      storeId: store,
      id: (
        await PharmacyAccount.create({
          phone: "+91900000000" + n,
          name: "Reviewer",
          storeId: store,
          role: "pharmacist",
          status: "active",
          clinicalApproved: true,
          credentialGoverned: true,
          credentialValidUntil: future,
        })
      ).id as string,
    })),
  );
  return { d, w, staff };
}
it.each(["APPROVE", "QUARANTINE"] as const)(
  "claims once and records %s without creating sale stock",
  async (decision) => {
    const { w, staff, d } = await fixture();
    const outcomes = await Promise.allSettled(
      staff.map((a) =>
        clinicalTransaction((s) =>
          claimWork(a, w.id, "donation-reviews", 1, "Assigned case review", s),
        ),
      ),
    );
    expect(outcomes.filter((v) => v.status === "fulfilled")).toHaveLength(1);
    const reviewer = staff[outcomes.findIndex((v) => v.status === "fulfilled")];
    await clinicalTransaction((s) =>
      screenDonation(
        reviewer,
        w.id,
        {
          decision,
          expectedRevision: 2,
          reason: "Training pack inspection",
          policy: "donation-pack/1",
          provenanceChecked: true,
          recallChecked: true,
          storageChecked: true,
          permittedPack: true,
        },
        s,
      ),
    );
    expect((await V4Donation.findById(d.id))?.status).toBe(
      decision === "APPROVE" ? "APPROVED" : "QUARANTINE_CHECK",
    );
    expect(await Outbox.countDocuments()).toBe(2);
    expect(
      await mongoose.connection.collection("inventories").countDocuments(),
    ).toBe(0);
  },
);
it("denies an expired reviewer and a different store", async () => {
  const { staff } = await fixture();
  const a = staff[0];
  await expect(
    queue({ ...a, storeId: id() }, "donation-reviews"),
  ).rejects.toThrow();
  await PharmacyAccount.updateOne(
    { _id: a.id },
    { $set: { credentialValidUntil: new Date(0) } },
  );
  await expect(queue(a, "donation-reviews")).rejects.toThrow();
});
it("fences retries and emits only metadata", async () => {
  await Outbox.create({
    entityId: id(),
    revision: 1,
    eventId: randomUUID(),
    recipient: "authorized-room",
    type: "work.claimed",
  });
  const now = new Date(Date.now() + 10);
  await dispatchOne(async () => {
    throw Error("transient");
  }, now);
  let seen = 0;
  await dispatchOne(
    async (recipient, e) => {
      expect(recipient).toBe("authorized-room");
      expect(Object.keys(e).sort()).toEqual([
        "entityId",
        "eventId",
        "occurredAt",
        "revision",
        "schemaVersion",
        "type",
      ]);
      seen++;
    },
    new Date(+now + 5000),
  );
  expect(seen).toBe(1);
  expect(await Outbox.countDocuments({ deliveryState: "DELIVERED" })).toBe(1);
});
it("holds a collected split order and preserves custody", async () => {
  const order = new mongoose.Types.ObjectId(),
    store = id(),
    rider = new mongoose.Types.ObjectId();
  await V2Delivery.create({
    orderId: order,
    riderId: rider,
    state: "PICKED_UP",
    packageCount: 2,
    stops: [
      {
        stopIndex: 0,
        pharmacyId: store,
        storeName: "Test",
        pickupZone: "Local",
        pickupCodeHash: "test",
        pickupCodeExpiresAt: new Date(),
        pickupVerifiedAt: new Date(),
      },
    ],
    dropZone: "Local",
    customerOtpHash: "test",
    customerOtpExpiresAt: new Date(),
  });
  await clinicalTransaction((s) =>
    publishReadiness(String(order), store, "ON_HOLD", s),
  );
  const d = await V2Delivery.findOne({ orderId: order });
  expect(d?.state).toBe("PICKED_UP");
  expect(d?.readinessState).toBe("ON_HOLD");
  expect(await Work.countDocuments({ state: "CUSTODY_EXCEPTION" })).toBe(1);
});
it("keeps an empty response cohort unavailable and the 60 minute threshold strict", () => {
  expect(responseStats([]).median).toBeNull();
  expect([59, 60, 61].map((v) => responseStats([v]).underTarget)).toEqual([
    true,
    false,
    false,
  ]);
});
it("accepts only current, signed partner messages", () => {
  const key = "x".repeat(32),
    now = Date.now(),
    t = String(now),
    body = Buffer.from("synthetic");
  const sig = createHmac("sha256", key)
    .update(t + ".")
    .update(body)
    .digest("hex");
  expect(validSignature(key, t, body, sig, now)).toBe(true);
  expect(validSignature(key, t, body, sig, now + 120001)).toBe(false);
  expect(validSignature(key, t, Buffer.from("different"), sig, now)).toBe(
    false,
  );
});

it("requires independent custody evidence before the NGO can accept a donation and replays one acknowledgement", async () => {
  const { w, d } = await fixture();
  const principal = String(w.partner),
    key = "test-only-partner-secret-for-local-events";
  process.env.COMMUNITY_SIMULATOR_KEYS = JSON.stringify({ [principal]: key });
  await Work.updateOne({ _id: w.id }, { $set: { state: "APPROVED" } });
  const task = await V4LogisticsTask.create({
    taskType: "NGO_PICKUP",
    opaqueRef: randomUUID(),
    state: "HANDED_OVER",
    partnerId: principal,
    zone: w.zone,
    windowLabel: "Training",
    packageCount: 1,
    sealedPackageId: "PACK",
    handlingCode: "SEALED_DONATION_PACK",
    pickupLabel: "Training",
    destinationLabel: "Training",
    pickupProofHash: "synthetic",
    handoverProofHash: "synthetic",
    proofExpiresAt: new Date(Date.now() + 60000),
  });
  await V4Donation.updateOne(
    { _id: d.id },
    { $set: { status: "PICKUP_SCHEDULED", logisticsTaskId: task.id } },
  );
  const app = express();
  app.use(
    express.json({
      verify(req, _res, b) {
        (req as typeof req & { rawBody: Buffer }).rawBody = b;
      },
    }),
  );
  app.use(partnerRoutes());
  app.use(v2ErrorHandler);
  const submit = (type: string, revision: number, eventId = randomUUID()) => {
    const ts = String(Date.now()),
      body = JSON.stringify({
        entity: d.id,
        id: eventId,
        type,
        revision,
        evidence: "Synthetic custody evidence",
      });
    const signature = createHmac("sha256", key)
      .update(ts + "./events\n" + body)
      .digest("hex");
    return request(app)
      .post("/events")
      .set({
        "Content-Type": "application/json",
        "X-Community-Partner": principal,
        "X-Community-Time": ts,
        "X-Community-Signature": signature,
      })
      .send(body);
  };
  await submit("ACCEPTED", 1).expect(409);
  await submit("COLLECTED", 1).expect(200);
  await submit("RECEIVED", 2).expect(200);
  const eventId = randomUUID();
  await submit("ACCEPTED", 3, eventId).expect(200);
  await submit("ACCEPTED", 3, eventId).expect(200);
  expect(await V4Donation.findById(d.id)).toMatchObject({
    status: "ACCEPTED",
    revision: 4,
    taxEligible: false,
    acknowledgementId: "ACK-" + d.id,
  });
  expect(await Outbox.countDocuments()).toBe(3);
});
