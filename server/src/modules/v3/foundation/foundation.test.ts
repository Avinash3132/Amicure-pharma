import { beforeAll, beforeEach, afterAll, it, expect } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { randomUUID, randomBytes } from "node:crypto";
import { healthCapabilities, HEALTHCARE_V3 } from "@amicure/shared";
import { createApp } from "../../../app";
import { signPortalAccessToken } from "../../../config/auth";
import {
  AdminAccount,
  AdminSession,
  ADMIN_MODELS,
} from "../../v2/admin/models";
import { AuditRecord } from "../../audit/model";
import { V2Order, V2Prescription } from "../../v2/orders/models";
import { PharmacyAccount } from "../../v2/pharmacist/models";
import {
  Credential,
  ConsentGrant,
  SignedReview,
  Knowledge,
  HealthRecord,
  GovernanceLog,
  Consultation,
  HealthMetric,
  OcrJob,
  RxRevision,
  Rollout,
  ClinicalAccess,
} from "./models";
import { healthFoundationMigration } from "./migration";
import {
  openHandoff,
  assign,
  sendMessage,
  messages,
  grantRecord,
  readRecord,
  groundedAnswer,
} from "./clinical";
import { processNextOcr, consultationProvider } from "./ports";
import { ingestVerifiedAmendment } from "./provider-intake";

import { metrics } from "./metrics";
const oid = () => new mongoose.Types.ObjectId(),
  id = () => String(oid());
const prefix = "/api/v2/admin/healthcare/v3",
  host = { Host: "localhost:5176", Origin: "http://localhost:5176" };
const migrationCtx = {
  dryRun: false,
  appliedIds: new Set<string>(),
  log: { info() {}, warn() {} },
};
let mongo: MongoMemoryReplSet,
  app: ReturnType<typeof createApp>,
  actor: string,
  peer: string,
  ops: string;
async function identity(capabilities: readonly string[], role = "admin") {
  const a = await AdminAccount.create({
    email: randomUUID() + "@example.test",
    name: "Training operator",
    status: "active",
    role,
    healthCapabilities: capabilities,
  });
  const sid = randomUUID();
  await AdminSession.create({
    _id: sid,
    accountId: a._id,
    familyId: sid,
    refreshHash: randomUUID(),
    expiresAt: new Date(Date.now() + 600000),
    lastSeenAt: new Date(),
    createdAt: new Date(),
  });
  return signPortalAccessToken({
    portal: "admin",
    role: role as "admin",
    userId: String(a._id),
    sessionId: sid,
  }).token;
}
const get = (path: string, token = actor) =>
  request(app)
    .get(prefix + path)
    .set(host)
    .set("Authorization", "Bearer " + token);
const post = (path: string, body: unknown, token = actor, key = randomUUID()) =>
  request(app)
    .post(prefix + path)
    .set(host)
    .set("Authorization", "Bearer " + token)
    .set("Idempotency-Key", key)
    .send(body as object);
beforeAll(async () => {
  Object.assign(process.env, {
    PORTAL_MODE: "admin",
    HEALTH_V3_MODE: "development-demo",
    V2_JWT_KEY_ADMIN: randomBytes(32).toString("hex"),
    ADMIN_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    HEALTH_SAFETY_TEST_SET: "approved-eval-1",
  });
  mongo = await MongoMemoryReplSet.create({
    binary: { version: process.env.MONGOMS_VERSION ?? "7.0.24" },
    replSet: { count: 1, args: ["--nounixsocket"] },
  });
  await mongoose.connect(mongo.getUri());
  await Promise.all([...ADMIN_MODELS, AuditRecord].map((m) => m.init()));
  await healthFoundationMigration.up(migrationCtx);
  app = createApp();
}, 180000);
beforeEach(async () => {
  for (const c of await mongoose.connection.db!.collections())
    await c.deleteMany({});
  actor = await identity(healthCapabilities);
  peer = await identity(["verify", "knowledge.review"]);
  ops = await identity(["operations"], "super_admin");
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
it("uses live MFA sessions and explicit capabilities across reads, writes and exports", async () => {
  await request(app)
    .get(prefix + "/overview")
    .set(host)
    .expect(401);
  expect((await get("/status").expect(200)).body.contract).toBe(HEALTHCARE_V3);
  await get("/overview", ops).expect(200);
  await get("/evaluation-failures", ops).expect(403);
  await get("/provider-status", ops).expect(200);
  for (const p of [
    "/knowledge",
    "/privacy",
    "/credentials",
    "/credentials/" + id() + "/evidence",
  ])
    await get(p, ops).expect(403);
  await post("/privacy/" + id() + "/audit", { export: true }, ops).expect(403);
  await get("/threads/" + id() + "/messages").expect(404);
  await AdminSession.updateMany({}, { revokedAt: new Date() });
  await get("/overview").expect(401);
});
it("independently verifies a professional and never turns admin verification into clinical approval", async () => {
  const pharmacy = await PharmacyAccount.create({
    name: "Training pharmacist",
    phone: "+919800000111",
    storeId: oid(),
    status: "active",
    pharmacistRegistration: "TRAIN-123",
  });
  const input = {
    kind: "pharmacist",
    professionalId: String(pharmacy._id),
    name: pharmacy.name,
    registration: "TRAIN-123",
    source: "Training registry",
    evidenceRef: "private/evidence-1",
    specialty: "",
  };
  const k = randomUUID(),
    c = (await post("/credentials", input, actor, k).expect(200)).body;
  expect(
    (await post("/credentials", input, actor, k).expect(200)).body.id,
  ).toBe(c.id);
  await post("/credentials", { ...input, name: "Changed" }, actor, k).expect(
    409,
  );
  const approve = {
    version: 1,
    state: "VERIFIED",
    reason: "Independent registry check",
    evidenceChecked: true,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };
  await post("/credentials/" + c.id, approve).expect(400);
  await post("/credentials/" + c.id, approve, peer).expect(200);
  expect((await PharmacyAccount.findById(pharmacy._id))?.clinicalApproved).toBe(
    true,
  );
  await post(
    "/credentials/" + c.id,
    {
      version: 2,
      state: "SUSPENDED",
      reason: "Registry status changed",
      evidenceChecked: false,
    },
    peer,
  ).expect(200);
  expect((await PharmacyAccount.findById(pharmacy._id))?.clinicalApproved).toBe(
    false,
  );
  expect(await V2Prescription.countDocuments()).toBe(0);
  expect((await get("/credentials")).body[0]).not.toHaveProperty(
    "registration",
  );
  expect(
    (await get("/credentials/" + c.id + "/evidence")).body.registration,
  ).toBe("TRAIN-123");
});
it("publishes only an independently reviewed edition, retracts and restores with locale provenance", async () => {
  const doc = {
    key: "training",
    title: "How do I view my receipt?",
    answer: "Open the order and select its receipt.",
    source: "https://example.test/training",
    permission: "Internal training material",
    locale: "en",
    freshUntil: new Date(Date.now() + 86400000).toISOString(),
  };
  const d = (await post("/knowledge", doc).expect(200)).body;
  const act = (action: string, version: number, token = actor) =>
    post(
      "/knowledge/" + d.id,
      {
        action,
        version,
        reason: "Reviewed training content",
        localeValidated: true,
      },
      token,
    );
  await act("publish", 1).expect(409);
  await act("approve", 1).expect(400);
  await act("approve", 1, peer).expect(200);
  await act("publish", 2).expect(200);
  expect(
    await groundedAnswer(id(), id(), "en", doc.title, randomUUID()),
  ).toMatchObject({ source: doc.source, version: 1 });
  await act("retract", 3).expect(200);
  expect(await Knowledge.countDocuments({ state: "PUBLISHED" })).toBe(0);
  await act("restore", 4).expect(200);
  await act("retract", 4).expect(409);
});
it("fences failed OCR retries, quarantine and stale worker results", async () => {
  await Rollout.create({ _id: "ocr", mode: "development-demo" });
  const rx = await RxRevision.create({
    prescription: oid(),
    revision: 1,
    patient: oid(),
    order: oid(),
    store: oid(),
    source: "UPLOAD",
    sourceRef: "fixture",
    storageKey: "private/fixture",
    basketHash: "fixture",
  });
  const job = await OcrJob.create({ rxRevision: rx._id, extraction: 1 });
  await processNextOcr({
    async extract() {
      throw new Error("Unavailable");
    },
  });
  const failed = (await get("/jobs")).body[0];
  expect(failed.state).toBe("FAILED");
  expect(failed).not.toHaveProperty("resultRef");
  const input = {
      action: "retry",
      reason: "Worker service restored",
      version: failed.version,
    },
    key = randomUUID();
  const result = await post("/jobs/" + job._id, input, actor, key).expect(200);
  await post("/jobs/" + job._id, input, actor, key).expect(200);
  expect(await OcrJob.countDocuments()).toBe(2);
  await processNextOcr({
    async extract(x) {
      const row = await OcrJob.findById(result.body.id);
      await post("/jobs/" + row!._id, {
        version: row!.version,
        action: "quarantine",
        reason: "Inspect extraction provenance",
      }).expect(200);
      return {
        privateResultRef: "extractions/" + x.revisionId + "/2/data.json",
      };
    },
  });
  expect(await OcrJob.findById(result.body.id)).toMatchObject({
    disposition: "QUARANTINED",
  });
  expect(await OcrJob.countDocuments({ state: "SUCCEEDED" })).toBe(0);
});
it("keeps patient notes scoped and persists chat with one claimant and idempotent sends", async () => {
  const patient = oid(),
    store = oid(),
    order = oid();
  await V2Order.collection.insertOne({
    _id: order,
    customerId: patient,
    storeId: store,
    state: "PLACED",
  } as never);
  const pharmacists = await Promise.all(
    [1, 2].map((i) =>
      PharmacyAccount.create({
        name: "Reviewer",
        phone: "+91910000000" + i,
        storeId: store,
        role: "pharmacist",
        clinicalApproved: true,
        credentialGoverned: true,
        credentialValidUntil: new Date(Date.now() + 3600000),
        status: "active",
      }),
    ),
  );
  const members = pharmacists.map((a) => ({
    id: String(a._id),
    role: "pharmacist" as const,
    store: String(store),
  }));
  const t = await openHandoff(
      String(patient),
      String(order),
      randomUUID(),
      "hi",
    ),
    tid = String(t.id);
  const race = await Promise.allSettled(
    members.map((m) => assign(m, tid, 1, "accept")),
  );
  expect(race.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  const who = race.findIndex((x) => x.status === "fulfilled"),
    m = members[who],
    other = members[1 - who],
    key = randomUUID();
  await sendMessage(m, tid, key, "Synthetic message");
  await sendMessage(m, tid, key, "Synthetic message");
  expect(await messages(m, tid)).toHaveLength(1);
  await expect(messages(other, tid)).rejects.toThrow();
  const record = await HealthRecord.create({
    patient,
    provenance: "PATIENT_REPORTED",
    revision: 1,
    sourceRef: "patient-note",
    text: "Synthetic note",
  });
  const grant = await grantRecord(
    String(patient),
    tid,
    String(record._id),
    new Date(Date.now() + 10000),
  );
  expect((await readRecord(m, tid, String(record._id), "req-01")).text).toBe(
    "Synthetic note",
  );
  await ConsentGrant.updateOne({ _id: grant._id }, { revokedAt: new Date() });
  await expect(
    readRecord(m, tid, String(record._id), "req-01"),
  ).rejects.toThrow();
  const c = (
    await post("/privacy", {
      requestRef: "req-01",
      category: "ACCESS_INCIDENT",
      reason: "Review scoped access history",
    }).expect(200)
  ).body;
  const out = await post("/privacy/" + c.id + "/audit", {
    export: true,
  }).expect(200);
  expect(out.body.map((r: { outcome: string }) => r.outcome).sort()).toEqual([
    "ALLOWED",
    "DENIED",
  ]);
  expect(JSON.stringify(out.body)).not.toContain("Synthetic note");
  await PharmacyAccount.updateOne(
    { _id: m.id },
    { credentialValidUntil: new Date(0) },
  );
  await expect(messages(m, tid)).rejects.toThrow();
});
it("keeps unsupported providers closed and rolls back flags without deleting records", async () => {
  expect(() => consultationProvider()).toThrow();
  await post("/services/abha", {
    version: 0,
    mode: "production",
    reason: "Request production rollout",
  }).expect(503);
  await post("/services/records", {
    version: 0,
    mode: "development-demo",
    reason: "Open local training only",
  }).expect(200);
  await post("/services/records", {
    version: 1,
    mode: "disabled",
    reason: "Close local training now",
  }).expect(200);
  await healthFoundationMigration.down!(migrationCtx);
  await healthFoundationMigration.up(migrationCtx);
  expect(await GovernanceLog.countDocuments()).toBe(2);
  expect(await Rollout.countDocuments()).toBe(1);
});
it("uses matured distinct consultations and per-locale adjudicated cases; zero observations never pass dispatch", async () => {
  const now = new Date(),
    completedAt = new Date(+now - 9 * 86400000);
  const c = await Consultation.create({
    patient: oid(),
    doctor: oid(),
    providerName: "fixture",
    providerRef: "await-1",
    state: "COMPLETED",
    completedAt,
  });
  await Consultation.create({
    patient: oid(),
    doctor: oid(),
    providerName: "fixture",
    providerRef: "await-2",
    state: "COMPLETED",
    completedAt: now,
  });
  const order = oid(),
    rx = oid(),
    store = oid(),
    pharmacist = oid();
  await V2Order.collection.insertOne({
    _id: order,
    customerId: c.patient,
    prescriptionId: rx,
    state: "DELIVERED",
    timeline: [{ state: "DELIVERED", at: new Date(+completedAt + 86400000) }],
  } as never);
  const revision = await RxRevision.create({
    consultation: c._id,
    prescription: rx,
    revision: 1,
    patient: c.patient,
    order,
    store,
    source: "PROVIDER",
    sourceRef: "receipt/conversion/1",
    storageKey: "fixture",
    basketHash: "binding",
  });
  await SignedReview.create({
    rxRevision: revision._id,
    order,
    patient: c.patient,
    store,
    pharmacist,
    basketHash: "binding",
    decision: "APPROVED",
    at: completedAt,
  });
  await HealthMetric.create({
    kind: "ESCALATION_EVAL",
    sourceId: "case01",
    cohortAt: completedAt,
    observedAt: completedAt,
    locale: "hi",
    testSet: "approved-eval-1",
    outcome: "CRITICAL",
  });
  const m = await metrics(30, 7, now);
  expect(m.conversion).toMatchObject({ denominator: 1, numerator: 1, rate: 1 });
  expect(m.safety.find((x) => x.locale === "hi")).toMatchObject({
    critical: 1,
    passed: false,
  });
  expect(m.dispatch).toMatchObject({ observed: 0, coverage: "UNVERIFIED" });
});
it("quarantines wrong bindings, accepts a vetted event only once, and invalidates approvals on amendment", async () => {
  const doctor = await Credential.create({
    professionalId: "training-issuer",
    registration: "fixture",
    source: "fixture",
    evidenceRef: "private/fixture",
    name: "Fixture",
    kind: "doctor",
    state: "VERIFIED",
    applicant: "training",
    expiresAt: new Date(Date.now() + 86400000),
  });
  const patient = oid(),
    store = oid(),
    order = oid();
  const rx = await V2Prescription.create({
    orderId: order,
    customerId: patient,
    storageKey: "private/old",
    fileName: "rx.pdf",
    mimeType: "application/pdf",
    sizeBytes: 2000,
    uploadedAt: new Date(),
    status: "APPROVED",
  });
  await V2Order.collection.insertOne({
    _id: order,
    customerId: patient,
    storeId: store,
    prescriptionId: rx._id,
    items: [],
    state: "ACCEPTED",
    version: 2,
  } as never);
  await Consultation.create({
    doctor: doctor._id,
    patient,
    boundPrescription: rx._id,
    providerName: "test-provider",
    providerRef: "fixture-consult",
    state: "COMPLETED",
    completedAt: new Date(),
  });
  const ev = {
    eventId: "event-1",
    appointmentRef: "fixture-consult",
    patient: String(patient),
    doctor: String(doctor._id),
    revision: 1,
    issuedAt: new Date(),
    privateDocumentRef: "prescriptions/" + patient + "/doc.pdf",
  };
  const provider = { verifiedEvent: async () => ev };
  const send = () =>
    ingestVerifiedAmendment(
      provider,
      "test-provider",
      Buffer.alloc(0),
      {},
      String(rx._id),
    );
  expect(await send()).toBe("APPLIED");
  expect(await send()).toBe("APPLIED");
  ev.eventId = "event-2";
  ev.revision = 2;
  expect(await send()).toBe("APPLIED");
  ev.eventId = "event-3";
  ev.patient = id();
  expect(await send()).toBe("QUARANTINED");
  expect(await RxRevision.countDocuments()).toBe(2);
  expect(
    (await V2Prescription.findById(rx._id).select("+originalStorageKey"))
      ?.originalStorageKey,
  ).toBe("private/old");
  expect((await V2Prescription.findById(rx._id))?.clinicalVerified).toBe(false);
});
