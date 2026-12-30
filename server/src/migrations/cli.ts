import {communityMigration} from "../modules/v4/migration";
import {healthFoundationMigration} from "../modules/v3/foundation/migration";
import {registerMigration} from "./registry";
import dotenv from "dotenv";
import mongoose from "mongoose";
import { runMigrations } from "./run";
import { listMigrations } from "./registry";
import { logger } from "../utils/logger";

/**
 * Migration runner.
 *
 * Dry run is the default: `npm run migrate` reports what would change, `npm run migrate -- --apply`
 * writes. Nothing runs on server boot, and production use requires an explicit authorization,
 * a backup and a rollback plan (plan guardrail 5).
 */
async function main(): Promise<void> {
  dotenv.config();
  registerMigration(healthFoundationMigration);
  registerMigration(communityMigration);

  const dryRun = !process.argv.includes("--apply");
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error("MONGODB_URI is required to run migrations");
  }

  const migrations = listMigrations();
  logger.info({ count: migrations.length, dryRun }, "Migration run starting");

  await mongoose.connect(uri);
  try {
    const outcomes = await runMigrations({ dryRun });
    for (const outcome of outcomes) {
      logger.info(
        { id: outcome.id, status: outcome.status, changed: outcome.result.changed },
        outcome.result.details ?? "migration processed",
      );
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  logger.error({ err: error }, "Migration run failed");
  process.exit(1);
});
