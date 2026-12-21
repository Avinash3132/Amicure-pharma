/** Schedule hourly in the shared worker environment. Replays recompute stable buckets. */
import dotenv from "dotenv";
import mongoose from "mongoose";
import { aggregateShortages } from "../server/src/modules/v2/pharmacist/service";
dotenv.config({ path: ".env.pharmacist" });
async function main() {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required");
  await mongoose.connect(process.env.MONGODB_URI);
  try {
    console.log(JSON.stringify(await aggregateShortages()));
  } finally {
    await mongoose.disconnect();
  }
}
main().catch(() => {
  console.error(
    "Shortage aggregation failed. Inspect server/database health and retry.",
  );
  process.exitCode = 1;
});
