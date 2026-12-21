import {
  PHARMACY_MODELS,
  PharmacyAccount,
  PharmacySession,
} from "../pharmacist/models";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { randomBytes, randomUUID } from "node:crypto";
import { TOTP, Secret } from "otpauth";
import { createApp } from "../../../app";
import { signPortalAccessToken } from "../../../config/auth";
import { AuditRecord } from "../../audit/model";
import { Pharmacy } from "../../pharmacies/model";
import { Medicine } from "../../medicines/model";
import { V2Order, V2Payment } from "../orders/models";
import { Zone } from "../../../config/flags";
import {
  AdminAccount,
  AdminSession,
  AdminAttempt,
  AdminCommand,
  ADMIN_MODELS,
} from "./models";
import {
  encrypt,
  digest,
  hashPassword,
  adminNetworkAllowed,
  assertAdminConfiguration,
} from "./security";
import {
  inviteAdmin,
  beginEnrollment,
  finishEnrollment,
  loginAdmin,
  refreshAdmin,
  requestRecovery,
  approveRecovery,
  type Actor,
} from "./auth";
import { csvCell, mutate, saveMedicine, validateImport } from "./service";
import { AdminMedicineSchema } from "@amicure/shared";

let mongo: MongoMemoryReplSet;
let app: ReturnType<typeof createApp>;
let actor: Actor, access: string, recovery: string, accountId: string;
const password = "A temporary integration-test passphrase 123";
const secret = new Secret({ size: 20 });
const code = () => new TOTP({ secret, digits: 6, period: 30 }).generate();
const headers = { Host: "localhost:5176", Origin: "http://localhost:5176" };
const medicine = AdminMedicineSchema.parse({
  name: "Integration fixture",
  mrpPaise: 12550,
  rxRequired: true,
  ddiCovered: false,
  provenance: "Reviewed integration fixture",
});
beforeAll(async () => {
  process.env.PORTAL_MODE = "admin";
  process.env.ADMIN_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  process.env.ADMIN_ORIGIN = headers.Origin;
  process.env.V2_JWT_KEY_ADMIN = randomBytes(32).toString("hex");
  process.env.V2_JWT_KID_ADMIN = "admin-test";
  mongo = await MongoMemoryReplSet.create({
    binary: { version: process.env.MONGOMS_VERSION ?? "8.2.6" },
    replSet: { count: 1, args: ["--nounixsocket"] },
  });
  await mongoose.connect(mongo.getUri());
  await Promise.all(
    [
      ...ADMIN_MODELS,
      ...PHARMACY_MODELS,
      AuditRecord,
      Medicine,
      Pharmacy,
      V2Order,
      V2Payment,
      Zone,
    ].map((x) => x.init()),
  );
  app = createApp();
}, 180_000);
beforeEach(async () => {
  for (const coll of await mongoose.connection.db!.collections())
    await coll.deleteMany({});
  const row = await AdminAccount.create({
    email: "operator@example.test",
    name: "Test Operator",
    role: "super_admin",
    status: "active",
    passwordHash: await hashPassword(password),
    totpEncrypted: encrypt(secret.base32),
  });
  accountId = String(row._id);
  actor = {
    userId: accountId,
    role: "super_admin",
    correlationId: randomUUID(),
  };
  const logged = await loginAdmin(row.email, password, code(), "127.0.0.1");
  access = logged.token;
  recovery = logged.refresh;
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
}, 30_000);
const api = (method: "get" | "post" | "patch" | "delete", path: string) =>
  request(app)
    [method](`/api/v2/admin${path}`)
    .set(headers)
    .set("Authorization", `Bearer ${access}`);

describe("private admin integration", () => {
  it("requires private origin, a real session, and the admin audience", async () => {
    expect((await api("get", "/overview")).status).toBe(200);
    expect(
      (await request(app).get("/api/v2/admin/overview").set(headers)).status,
    ).toBe(401);
    expect(
      (
        await api("post", "/medicines")
          .set("Origin", "https://public.example")
          .send(medicine)
      ).status,
    ).toBe(403);
    const foreign = signPortalAccessToken({
      portal: "customer",
      role: "customer",
      userId: accountId,
      sessionId: randomUUID(),
    });
    expect(
      (
        await api("get", "/overview").set(
          "Authorization",
          `Bearer ${foreign.token}`,
        )
      ).status,
    ).toBe(401);
    const absent = signPortalAccessToken({
      portal: "admin",
      role: "super_admin",
      userId: accountId,
      sessionId: randomUUID(),
    });
    expect(
      (
        await api("get", "/overview").set(
          "Authorization",
          `Bearer ${absent.token}`,
        )
      ).status,
    ).toBe(401);
    expect(
      (await request(app).get("/api/v1/admin/dashboard").set(headers)).status,
    ).toBe(404);
  });
  it("never trusts forwarded client IP and fails closed on production configuration", () => {
    expect(adminNetworkAllowed("127.0.0.1")).toBe(true);
    expect(adminNetworkAllowed("203.0.113.10")).toBe(false);
    const old = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "production";
      expect(adminNetworkAllowed("127.0.0.1")).toBe(false);
      expect(assertAdminConfiguration).toThrow();
    } finally {
      process.env.NODE_ENV = old;
    }
  });
  it("public customer mode never mounts admin routes, even with an admin Host", async () => {
    process.env.PORTAL_MODE = "customer";
    try {
      expect(
        (await request(createApp()).get("/api/v2/admin/contract").set(headers))
          .status,
      ).toBe(404);
    } finally {
      process.env.PORTAL_MODE = "admin";
    }
  });
  it("sets a host-only Secure HttpOnly SameSite cookie and rejects TOTP replay", async () => {
    await expect(
      loginAdmin("operator@example.test", password, code(), "127.0.0.1"),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    const backup = randomUUID();
    await AdminAccount.updateOne(
      { _id: accountId },
      { $set: { recoveryHashes: [digest(backup)] } },
    );
    const response = await request(app)
      .post("/api/v2/admin/auth/login")
      .set(headers)
      .send({ email: "operator@example.test", password, code: backup });
    expect(response.status).toBe(200);
    const cookie = String(response.headers["set-cookie"]);
    expect(cookie).toContain("__Host-amicure-admin-refresh");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).not.toContain("Domain=");
    await expect(
      loginAdmin("operator@example.test", password, backup, "127.0.0.1"),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });
  it("rotates refresh tokens and revokes the family when a prior token is reused", async () => {
    const next = await refreshAdmin(recovery);
    expect(next.refresh).not.toBe(recovery);
    await expect(refreshAdmin(recovery)).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
    await expect(refreshAdmin(next.refresh)).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
    expect((await api("get", "/me")).status).toBe(401);
  });
  it("enforces idle and absolute session limits without letting polling extend idle", async () => {
    const initial = (await AdminSession.findOne())!.lastSeenAt.getTime();
    await api("get", "/overview");
    expect((await AdminSession.findOne())!.lastSeenAt.getTime()).toBe(initial);
    await AdminSession.updateMany(
      {},
      { $set: { lastSeenAt: new Date(Date.now() - 16 * 60_000) } },
    );
    expect((await api("get", "/overview")).status).toBe(401);
    await expect(refreshAdmin(recovery)).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
    await AdminSession.updateMany(
      {},
      { $set: { lastSeenAt: new Date(), expiresAt: new Date(Date.now() - 1) } },
    );
    expect((await api("get", "/me")).status).toBe(401);
  });
  it("immediately revokes access for suspended accounts", async () => {
    await AdminAccount.updateOne(
      { _id: accountId },
      { $set: { status: "suspended" } },
    );
    expect((await api("get", "/me")).status).toBe(401);
  });
  it("enrolls only invited accounts and consumes the invitation once", async () => {
    const invitation = await inviteAdmin(
      { email: "new@example.test", name: "New Admin", role: "admin" },
      actor,
    );
    const setup = await beginEnrollment(invitation.enrollmentToken);
    const otp = new TOTP({
      secret: Secret.fromBase32(setup.secret),
    }).generate();
    const enrolled = await finishEnrollment(
      invitation.enrollmentToken,
      password,
      otp,
    );
    expect(enrolled.recoveryCodes).toHaveLength(8);
    await expect(
      beginEnrollment(invitation.enrollmentToken),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    const signed = await loginAdmin(
      "new@example.test",
      password,
      enrolled.recoveryCodes[0],
      "127.0.0.1",
    );
    expect(signed.account.role).toBe("admin");
    expect(
      (
        await api("get", "/accounts").set(
          "Authorization",
          `Bearer ${signed.token}`,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await api("post", "/accounts/invite")
          .set("Authorization", `Bearer ${signed.token}`)
          .send({
            email: "x@example.test",
            name: "New Operator",
            role: "super_admin",
          })
      ).status,
    ).toBe(403);
  });
  it("requires two distinct authorized people for account recovery", async () => {
    const target = await AdminAccount.create({
      email: "target@example.test",
      name: "Target",
      role: "admin",
      status: "active",
    });
    const req = await requestRecovery(
      String(target._id),
      "Lost authenticator device",
      actor,
    );
    await expect(approveRecovery(req.id, actor)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    const second = await AdminAccount.create({
      email: "approver@example.test",
      name: "Approver",
      role: "super_admin",
      status: "active",
    });
    const approved = await approveRecovery(req.id, {
      ...actor,
      userId: String(second._id),
    });
    expect(approved.enrollmentToken).toBeTruthy();
    expect((await AdminAccount.findById(target._id))?.status).toBe("invited");
    await expect(
      approveRecovery(req.id, { ...actor, userId: String(second._id) }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("commits catalog changes and their audit atomically, replays one request, and rejects stale updates", async () => {
    const key = randomUUID();
    const write = () =>
      api("post", "/medicines").set("Idempotency-Key", key).send(medicine);
    const first = await write();
    expect(first.status).toBe(201);
    expect((await write()).body).toEqual(first.body);
    expect(await Medicine.countDocuments()).toBe(1);
    expect(
      await AuditRecord.countDocuments({ action: "admin.medicine_created" }),
    ).toBe(1);
    expect((await Medicine.findById(first.body.id))?.mrp).toBe(125.5);
    expect(
      (
        await api("post", "/medicines")
          .set("Idempotency-Key", key)
          .send({ ...medicine, mrpPaise: 500 })
      ).status,
    ).toBe(409);
    const update = {
      medicine: { ...medicine, mrpPaise: 600 },
      version: first.body.version,
    };
    expect(
      (
        await api("patch", `/medicines/${first.body.id}`)
          .set("Idempotency-Key", randomUUID())
          .send(update)
      ).status,
    ).toBe(200);
    expect(
      (
        await api("patch", `/medicines/${first.body.id}`)
          .set("Idempotency-Key", randomUUID())
          .send(update)
      ).status,
    ).toBe(409);
    await expect(
      mutate(actor, randomUUID(), "rollback", medicine, async (session) => {
        await saveMedicine(
          undefined,
          { ...medicine, name: "Rollback" },
          undefined,
          actor,
          session,
        );
        throw new Error("Synthetic abort");
      }),
    ).rejects.toThrow("Synthetic abort");
    expect(await Medicine.countDocuments({ name: "Rollback" })).toBe(0);
    expect(
      await AuditRecord.countDocuments({ action: "admin.medicine_created" }),
    ).toBe(1);
  });
  it("serializes concurrent catalog creation even with different request keys", async () => {
    const responses = await Promise.all(
      [1, 2].map(() =>
        api("post", "/medicines")
          .set("Idempotency-Key", randomUUID())
          .send(medicine),
      ),
    );
    expect(responses.map((x) => x.status).sort()).toEqual([201, 409]);
    expect(await Medicine.countDocuments()).toBe(1);
  });
  it("requires human licence confirmation and keeps unapproved zone features disabled", async () => {
    const pharmacy = await Pharmacy.create({
      name: "Review fixture",
      licenseNumber: "TEST-LICENCE",
      contactNumber: "0000000000",
      address: {
        street: "Fixture",
        city: "Fixture",
        state: "Fixture",
        zipCode: "000000",
      },
      location: { type: "Point", coordinates: [77, 27] },
    });
    const body = {
      status: "active",
      reason: "Fixture licence reviewed",
      version: 0,
    };
    expect(
      (
        await api("patch", `/pharmacies/${pharmacy._id}/status`)
          .set("Idempotency-Key", randomUUID())
          .send(body)
      ).status,
    ).toBe(400);
    expect(
      (
        await api("patch", `/pharmacies/${pharmacy._id}/status`)
          .set("Idempotency-Key", randomUUID())
          .send({ ...body, licenceVerified: true })
      ).status,
    ).toBe(200);
    expect((await Pharmacy.findById(pharmacy._id))?.status).toBe("active");
    const zone = await Zone.create({
      zoneId: "admin-test-zone",
      name: "Test zone",
    });
    const response = await api("patch", `/zones/${zone._id}/flags`)
      .set("Idempotency-Key", randomUUID())
      .send({
        version: 0,
        flags: { FLAG_EMERGENCY: true },
        reason: "Attempt controlled rollout",
      });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(
      (await Zone.findById(zone._id))?.flagOverrides?.FLAG_EMERGENCY,
    ).not.toBe(true);
  });
  it("validates import rows, denies test data and protects CSV exports", async () => {
    expect(validateImport([medicine, medicine])[1].valid).toBe(false);
    expect(validateImport([{ ...medicine, isTestData: true }])[0].valid).toBe(
      false,
    );
    expect(validateImport([{ ...medicine, ddiCovered: true }])[0].valid).toBe(
      false,
    );
    expect(csvCell("=1+1")).toBe('"\'=1+1"');
    expect(
      (await api("get", "/audit/export")).headers["content-type"],
    ).toContain("text/csv");
    await expect(
      AuditRecord.updateMany({}, { $set: { reason: "rewritten" } }),
    ).rejects.toThrow();
  });
  it("minimizes order data and queues review without changing payments or fulfillment", async () => {
    const id = new mongoose.Types.ObjectId();
    await V2Order.collection.insertOne({
      _id: id,
      customerId: new mongoose.Types.ObjectId(),
      storeId: new mongoose.Types.ObjectId(),
      storeName: "Test pharmacy",
      state: "PLACED",
      paymentState: "CAPTURED",
      version: 1,
      totals: { payablePaise: 10000 },
      items: [],
      timeline: [],
      delivery: { handoverOtp: "123456", lastLocation: { lat: 1, lng: 1 } },
      address: { addressLine: "Sensitive address" },
      createdAt: new Date(),
    });
    await V2Payment.collection.insertOne({
      orderId: id,
      state: "CAPTURED",
      amountPaise: 10000,
      capturedPaise: 10000,
      refundedPaise: 0,
    });
    const detail = await api("get", `/orders/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.delivery).toBeUndefined();
    expect(detail.body.address).toBeUndefined();
    expect(detail.body.customerId).toBeUndefined();
    const input = {
      kind: "REFUND",
      version: 1,
      reason: "Customer support review",
      amountPaise: 10001,
    };
    expect(
      (
        await api("post", `/orders/${id}/requests`)
          .set("Idempotency-Key", randomUUID())
          .send(input)
      ).status,
    ).toBeGreaterThanOrEqual(400);
    input.amountPaise = 1000;
    expect(
      (
        await api("post", `/orders/${id}/requests`)
          .set("Idempotency-Key", randomUUID())
          .send(input)
      ).body.executed,
    ).toBe(false);
    expect((await V2Payment.findOne({ orderId: id }))?.refundedPaise).toBe(0);
    expect((await V2Order.findById(id))?.state).toBe("PLACED");
    expect(await AdminCommand.countDocuments()).toBe(1);
  });
  it("enforces bounded requests and persistent rate limits", async () => {
    expect((await api("get", "/orders?limit=100000")).status).toBe(400);
    for (let i = 0; i < 10; i++)
      await loginAdmin(
        "absent@example.test",
        password,
        "000000",
        "192.0.2.1",
      ).catch(() => {});
    await expect(
      loginAdmin("absent@example.test", password, "000000", "192.0.2.1"),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(await AdminAttempt.countDocuments()).toBeGreaterThan(0);
  }, 20000);
});

it("private clinical credential handoff requires independent evidence and revokes pharmacy sessions", async () => {
  const pharmacist = await PharmacyAccount.create({
    name: "Credential fixture",
    phone: "+919444444444",
    storeId: new mongoose.Types.ObjectId(),
    role: "store_staff",
    pharmacistRegistration: "REG-fixture",
  });
  const sid = randomUUID();
  await PharmacySession.create({
    _id: sid,
    accountId: pharmacist._id,
    refreshHash: "fixture-only",
    expiresAt: new Date(Date.now() + 60000),
  });
  const path = `/api/v2/admin/pharmacist-accounts/${pharmacist._id}/credentials`;
  const input = {
    version: 1,
    clinicalApproved: true,
    evidenceVerified: false,
    reason: "Independent registration check",
  };
  await request(app)
    .patch(path)
    .set(headers)
    .set("Authorization", `Bearer ${access}`)
    .set("Idempotency-Key", randomUUID())
    .send(input)
    .expect(400);
  await request(app)
    .patch(path)
    .set(headers)
    .set("Authorization", `Bearer ${access}`)
    .set("Idempotency-Key", randomUUID())
    .send({ ...input, evidenceVerified: true })
    .expect(200);
  expect(await PharmacyAccount.findById(pharmacist._id)).toMatchObject({
    role: "pharmacist",
    clinicalApproved: true,
    version: 2,
  });
  expect((await PharmacySession.findById(sid))!.revokedAt).toBeTruthy();
  await request(app)
    .patch(path)
    .set(headers)
    .set("Authorization", `Bearer ${access}`)
    .set("Idempotency-Key", randomUUID())
    .send({ ...input, version: 2, clinicalApproved: false })
    .expect(200);
  expect(await PharmacyAccount.findById(pharmacist._id)).toMatchObject({
    role: "store_staff",
    clinicalApproved: false,
  });
  expect(
    await AuditRecord.countDocuments({
      action: "admin.pharmacist_credentials_reviewed",
    }),
  ).toBe(2);
});
it("credential handoff rejects unauthenticated and invalid requests", async () => {
  const id = String(new mongoose.Types.ObjectId());
  await request(app)
    .patch(`/api/v2/admin/pharmacist-accounts/${id}/credentials`)
    .set(headers)
    .send({})
    .expect(401);
  await request(app)
    .patch(`/api/v2/admin/pharmacist-accounts/${id}/credentials`)
    .set(headers)
    .set("Authorization", `Bearer ${access}`)
    .set("Idempotency-Key", randomUUID())
    .send({ version: "wrong" })
    .expect(400);
});
