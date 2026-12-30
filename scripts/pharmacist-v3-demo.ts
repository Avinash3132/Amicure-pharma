import {seedCommunityTraining} from "./community-v4-fixtures";
// Local-only demo with a fresh replica set and the real login flow. No external messaging.
import { randomBytes, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createServer } from "vite";
import { Pharmacy } from "../server/src/modules/pharmacies/model";
import { PharmacyAccount } from "../server/src/modules/v2/pharmacist/models";
import { registerNotificationProvider } from "../server/src/providers";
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
    const phone = "+919000000301";
    const store = await Pharmacy.create({
      name: "Training Pharmacy",
      licenseNumber: randomUUID(),
      contactNumber: phone,
      address: {
        street: "Training street",
        city: "Training city",
        state: "UP",
        zipCode: "211001",
      },
      location: { type: "Point", coordinates: [81.8, 25.4] },
      status: "active",
    });
    await PharmacyAccount.create({
      phone,
      name: "Training Pharmacist",
      storeId: store._id,
      owner: true,
      status: "active",
      role: "pharmacist",
      clinicalApproved: true,
      pharmacistRegistration: "Training only",
    });
    Object.assign(process.env, {
      NODE_ENV: "development",
      PORTAL_MODE: "pharmacist",
      PHARMACIST_ORIGIN: "http://localhost:5174",
      V2_JWT_KEY_PHARMACIST: randomBytes(32).toString("hex"),
      PHARMACIST_V3_MODE: "development-demo",
      PHARMACIST_V3_DEMO_STORE: String(store._id),
      PORTAL_HOST_MAP: JSON.stringify({ "localhost:5174": "pharmacist" }),
    });
    registerNotificationProvider({
      name: "Local training terminal",
      async send(m) {
        if (m.to !== phone)
          throw new Error("Only the local training account is supported.");
        console.log("Training sign-in code:", m.body.match(/\b\d{6}\b/)?.[0]);
        return { providerMessageId: randomUUID(), channel: m.channel };
      },
    });
    if(process.argv.includes("--community")){process.env.COMMUNITY_V4_MODE="local_simulation";await seedCommunityTraining(String(store._id));}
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
    process.env.PHARMACIST_API_TARGET = "http://127.0.0.1:" + address.port;
    const ui = await createServer({
      root: "apps/pharmacist",
      configFile: "apps/pharmacist/vite.config.ts",
      server: {
        host: "127.0.0.1",
        port: 5174,
        strictPort: true,
        https: undefined,
      },
    });
    closeUi = () => ui.close();
    await ui.listen();
    console.log(
      (process.argv.includes("--community")?"Open http://localhost:5174/community":"Open http://localhost:5174/prescription-review")+" and request a code for " +
        phone +
        ". Use synthetic content only.",
    );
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
