import mongoose, { Schema, type Document } from "mongoose";
import { listMigrations } from "./registry";
import type { MigrationContext, MigrationStepResult } from "./types";
import { logger } from "../utils/logger";

/**
 * Migration ledger and runner.
 *
 * The ledger makes a run idempotent: an id present in the ledger is skipped, so re-running after
 * a partial failure resumes rather than replaying.
 */

export interface IMigrationRecord extends Document {
  id: string;
  description: string;
  appliedAt: Date;
  changed: number;
}

const MigrationRecordSchema = new Schema<IMigrationRecord>(
  {
    id: { type: String, required: true, unique: true },
    description: { type: String, required: true },
    appliedAt: { type: Date, required: true },
    changed: { type: Number, required: true, default: 0 },
  },
  { timestamps: false, strict: true },
);

export const MigrationRecord =
  mongoose.models.MigrationRecord ??
  mongoose.model<IMigrationRecord>("MigrationRecord", MigrationRecordSchema);

export interface MigrationRunOutcome {
  id: string;
  status: "applied" | "skipped" | "dry_run";
  result: MigrationStepResult;
}

export async function runMigrations(options: { dryRun?: boolean } = {}): Promise<MigrationRunOutcome[]> {
  const dryRun = options.dryRun ?? true;
  const ledger = await MigrationRecord.find().select("id").lean<{ id: string }[]>();
  const appliedIds = new Set(ledger.map((entry) => entry.id));
  const log = {
    info: (message: string, meta?: Record<string, unknown>) => logger.info({ ...meta, migration: true }, message),
    warn: (message: string, meta?: Record<string, unknown>) => logger.warn({ ...meta, migration: true }, message),
  };

  const outcomes: MigrationRunOutcome[] = [];

  for (const migration of listMigrations()) {
    if (appliedIds.has(migration.id)) {
      outcomes.push({ id: migration.id, status: "skipped", result: { changed: 0 } });
      continue;
    }

    const context: MigrationContext = { dryRun, appliedIds, log };
    const result = await migration.up(context);

    if (dryRun) {
      outcomes.push({ id: migration.id, status: "dry_run", result });
      continue;
    }

    await MigrationRecord.create({
      id: migration.id,
      description: migration.description,
      appliedAt: new Date(),
      changed: result.changed,
    });
    outcomes.push({ id: migration.id, status: "applied", result });
  }

  return outcomes;
}
