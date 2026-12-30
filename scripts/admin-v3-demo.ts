import {seedCommunityTraining} from "./community-v4-fixtures";
// Local-only demo with a fresh replica set and the real login flow. No external messaging.
import { randomBytes, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createServer } from "vite";
import { Secret, TOTP } from "otpauth";
import { healthCapabilities } from "@amicure/shared";
import {
  AdminAccount,
  ADMIN_MODELS,
} from "../server/src/modules/v2/admin/models";
import { encrypt, hashPassword } from "../server/src/modules/v2/admin/security";
import { healthFoundationMigration } from "../server/src/modules/v3/foundation/migration";
import {
  Credential,
  Knowledge,
  PrivacyCase,
  ClinicalAccess,
  HealthMetric,
  OcrJob,
  RxRevision,
} from "../server/src/modules/v3/foundation/models";
import { createApp } from "../server/src/app";
async function main() {
  if (process.env.NODE_ENV === "production")
    throw new Error(
      "The training workspace requires a development environment.",
    );
  const mongo = await MongoMemoryReplSet.create({
    binary: { version: "7.0.24" },
    replSet: { count: 1, args: ["--nounixsocket"] },
  });
  let closeUi: undefined | (() => Promise<void>),
    closeApi: undefined | (() => Promise<void>);
  async function close() {
    try {
      await closeUi?.();
      await closeApi?.();
    } finally {
      await mongoose.disconnect();
      await mongo.stop();
    }
  }
  try {
    await mongoose.connect(mongo.getUri());
    Object.assign(process.env, {
      NODE_ENV: "development",
      PORTAL_MODE: "admin",
      ADMIN_ORIGIN: "http://localhost:5176",
      ADMIN_ALLOWED_CIDRS: "127.0.0.1/32,::1/128",
      ADMIN_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
      V2_JWT_KEY_ADMIN: randomBytes(32).toString("hex"),
      V2_JWT_KID_ADMIN: "training",
      HEALTH_V3_MODE: "development-demo",
      HEALTH_SAFETY_TEST_SET: "synthetic-training",
      PORTAL_HOST_MAP: JSON.stringify({ "localhost:5176": "admin" }),
    });
    await Promise.all(ADMIN_MODELS.map((m) => m.init()));
    await healthFoundationMigration.up({
      dryRun: false,
      appliedIds: new Set(),
      log: { info() {}, warn() {} },
    });
    const email = "operator@example.test",
      password = randomBytes(22).toString("base64url"),
      secret = new Secret({ size: 20 });
    const totp = new TOTP({ secret, algorithm: "SHA1", digits: 6, period: 30 });
    await AdminAccount.create({
      email,
      name: "Training operator",
      role: "admin",
      status: "active",
      healthCapabilities: [...healthCapabilities],
      passwordHash: await hashPassword(password),
      totpEncrypted: encrypt(secret.base32),
    });
    const oid = () => new mongoose.Types.ObjectId(),
      author = String(oid()),
      now = new Date();
    await Credential.create({
      kind: "doctor",
      name: "Training clinician",
      professionalId: "TRAIN-DOCTOR-01",
      registration: "TRAIN-REG-01",
      source: "Synthetic registry",
      evidenceRef: "training/credential-01",
      specialty: "General practice",
      applicant: author,
    });
    await Knowledge.create({
      key: "training-receipt",
      edition: 1,
      locale: "en",
      title: "Where can I find my receipt?",
      answer: "Open the completed training order and select its receipt.",
      source: "https://example.test/receipt",
      permission: "Synthetic training copy",
      author,
      freshUntil: new Date(+now + 86400000 * 30),
    });
    await PrivacyCase.create({
      requestRef: "TRAIN-ACCESS-01",
      category: "ACCESS_INCIDENT",
    });
    await ClinicalAccess.create({
      requestRef: "TRAIN-ACCESS-01",
      grantee: oid(),
      purpose: "DISPENSING",
      outcome: "DENIED",
    });
    await HealthMetric.create({
      kind: "ESCALATION_EVAL",
      sourceId: "SYNTHETIC-01",
      cohortAt: now,
      observedAt: now,
      locale: "en",
      testSet: "synthetic-training",
      outcome: "CRITICAL",
    });
    const rx = await RxRevision.create({
      prescription: oid(),
      patient: oid(),
      order: oid(),
      store: oid(),
      revision: 1,
      source: "UPLOAD",
      sourceRef: "synthetic-" + randomUUID(),
      storageKey: "training/fixture",
      basketHash: "synthetic",
    });
    await OcrJob.create({
      rxRevision: rx._id,
      extraction: 1,
      state: "FAILED",
      failure: "UNAVAILABLE",
      attempts: 1,
    });
    if(process.argv.includes("--community")){process.env.COMMUNITY_V4_MODE="local_simulation";await seedCommunityTraining();}
    const api = createApp().listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      api.once("listening", resolve);
      api.once("error", reject);
    });
    closeApi = () =>
      new Promise<void>((resolve, reject) =>
        api.close((e) => (e ? reject(e) : resolve())),
      );
    const address = api.address();
    if (!address || typeof address === "string")
      throw new Error("Local port unavailable");
    process.env.ADMIN_API_TARGET = "http://127.0.0.1:" + address.port;
    const ui = await createServer({
      root: "apps/admin",
      configFile: "apps/admin/vite.config.ts",
      server: {
        host: "127.0.0.1",
        port: 5176,
        strictPort: true,
        https: undefined,
      },
    });
    closeUi = () => ui.close();
    await ui.listen();
    console.log("Open http://localhost:5176/healthcare"+(process.argv.includes("--community")?"/community":""));
    console.log("Training email:", email);
    console.log("Training password:", password);
    const displayCode = () =>
      console.log("Training authenticator:", totp.generate());
    displayCode();
    const timer = setInterval(displayCode, 10000);
    timer.unref();
    const shutdown = () => {
      void close().then(() => process.exit(0));
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  } catch (e) {
    await close();
    throw e;
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
