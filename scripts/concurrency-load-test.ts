/**
 * V1-903 exit evidence: the reservation stampede under real concurrency.
 *
 * Fires `--buyers` simultaneous `reserveStock` calls at a single inventory row holding `--units`
 * units and reports the ledger the database actually landed on. The invariant is the point:
 * exactly `--units` calls may succeed and the rest must be rejected — anything else is
 * overselling, which is the failure mode this check exists to catch.
 *
 * It is evidence tooling, not a test: record the printed numbers in the phase report; never claim
 * a pass that was not observed. With no `--uri` it boots a throwaway in-memory mongod, so it runs
 * in this environment (no MongoDB, no Docker) exactly as the phase report line describes.
 *
 * Usage:
 *   npx tsx scripts/concurrency-load-test.ts --units 20 --buyers 200
 *   npx tsx scripts/concurrency-load-test.ts --uri "mongodb://localhost:27017/amicure_load"
 */

import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

interface Options {
  uri?: string;
  units: number;
  buyers: number;
  concurrency: number;
}

function parseArgs(argv: string[]): Options {
  const read = (name: string): string | undefined => {
    const index = argv.indexOf(`--${name}`);
    return index >= 0 ? argv[index + 1] : undefined;
  };

  return {
    uri: read("uri") ?? process.env.MONGODB_URI,
    units: Number(read("units") ?? 20),
    buyers: Number(read("buyers") ?? 200),
    concurrency: Number(read("concurrency") ?? 0),
  };
}

/** Runs `work` `count` times, capped at `size` in flight when a positive size is given. */
async function inBatches<T>(count: number, size: number, work: (index: number) => Promise<T>): Promise<T[]> {
  if (size <= 0) {
    return Promise.all(Array.from({ length: count }, (_, index) => work(index)));
  }
  const results: T[] = [];
  for (let start = 0; start < count; start += size) {
    const batch = Array.from({ length: Math.min(size, count - start) }, (_, offset) => work(start + offset));
    results.push(...(await Promise.all(batch)));
  }
  return results;
}

function percentile(sorted: number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.floor(fraction * sorted.length));
  return sorted[index]!;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const memoryServer = options.uri
    ? undefined
    : await MongoMemoryServer.create({ instance: { dbName: "amicure_load", launchTimeout: 120_000 } });
  const uri = options.uri ?? memoryServer!.getUri("amicure_load");

  await mongoose.connect(uri);

  const { Inventory } = await import("../server/src/modules/inventory/model");
  const { inventoryService } = await import("../server/src/modules/inventory/service");

  const pharmacyId = new mongoose.Types.ObjectId();
  const medicineId = new mongoose.Types.ObjectId();

  await Inventory.deleteMany({});
  await Inventory.create({ pharmacyId, medicineId, stockQuantity: options.units, reservedQuantity: 0, price: 99 });

  console.log(
    `Firing ${options.buyers} concurrent reservations at ${options.units} units ` +
      `(concurrency limit: ${options.concurrency === 0 ? "unbounded" : options.concurrency})`,
  );

  const startedAt = Date.now();
  const latencies: number[] = [];
  const attempts = await inBatches(options.buyers, options.concurrency, async () => {
    const callStarted = Date.now();
    const result = await inventoryService.reserveStock(pharmacyId.toString(), medicineId.toString(), 1);
    latencies.push(Date.now() - callStarted);
    return result;
  });
  const elapsedMs = Date.now() - startedAt;

  const granted = attempts.filter((result) => result !== null).length;
  const blocked = attempts.length - granted;
  const oversold = Math.max(0, granted - options.units);

  const row = await Inventory.findOne({ pharmacyId, medicineId }).lean();
  const onHand = row?.stockQuantity ?? 0;
  const reserved = row?.reservedQuantity ?? 0;
  const sorted = [...latencies].sort((a, b) => a - b);

  console.log(
    JSON.stringify(
      {
        buyers: options.buyers,
        units: options.units,
        granted,
        blocked,
        oversold,
        onHand,
        reserved,
        available: onHand - reserved,
        ledgerBalanced: reserved <= onHand && granted === options.units,
        latencyMs: {
          p50: percentile(sorted, 0.5),
          p95: percentile(sorted, 0.95),
          max: sorted[sorted.length - 1] ?? 0,
        },
        totalMs: elapsedMs,
      },
      null,
      2,
    ),
  );

  await mongoose.disconnect();
  if (memoryServer) await memoryServer.stop();

  if (oversold > 0 || granted !== options.units) {
    throw new Error(`Oversell detected: ${granted} reservations granted for ${options.units} units`);
  }
}

main().catch((error: unknown) => {
  console.error("Concurrency load test failed:", error);
  process.exit(1);
});
