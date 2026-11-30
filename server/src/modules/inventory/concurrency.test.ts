import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import type { MongoMemoryServer } from "mongodb-memory-server";
import { clearDatabase, startInMemoryMongo, stopInMemoryMongo } from "../../test-utils/mongo";
import { Inventory } from "./model";
import { inventoryService } from "./service";

/**
 * V1-903 — load check: no overselling under a reservation stampede.
 *
 * The unit suite (`service.test.ts`) asserts the *shape* of the atomic filter. This suite asserts
 * the behaviour it buys: an in-memory mongod applies 200 simultaneous `findOneAndUpdate`
 * reservations to a single 20-unit row, and the guard — not application code, not a lock — is what
 * keeps the ledger correct. A mock cannot express this, because the invariant only exists inside
 * the database's per-document atomicity.
 */

const PHARMACY_ID = new mongoose.Types.ObjectId();
const MEDICINE_ID = new mongoose.Types.ObjectId();

const UNITS = 20;
const BUYERS = 200;

describe("V1-903 inventory reservation concurrency", () => {
  let mongo: MongoMemoryServer | undefined;

  beforeAll(async () => {
    mongo = await startInMemoryMongo();
  }, 180_000);

  afterAll(async () => {
    await stopInMemoryMongo(mongo);
  });

  it("never oversells when 200 buyers race for 20 units", async () => {
    await clearDatabase();
    await Inventory.create({
      pharmacyId: PHARMACY_ID,
      medicineId: MEDICINE_ID,
      stockQuantity: UNITS,
      reservedQuantity: 0,
      price: 99,
    });

    const startedAt = Date.now();
    const attempts = await Promise.all(
      Array.from({ length: BUYERS }, () =>
        inventoryService.reserveStock(PHARMACY_ID.toString(), MEDICINE_ID.toString(), 1),
      ),
    );
    const elapsedMs = Date.now() - startedAt;

    const granted = attempts.filter((result) => result !== null);
    const blocked = attempts.filter((result) => result === null);

    expect(granted).toHaveLength(UNITS);
    expect(blocked).toHaveLength(BUYERS - UNITS);

    const finalRow = await Inventory.findOne({
      pharmacyId: PHARMACY_ID,
      medicineId: MEDICINE_ID,
    });

    expect(finalRow?.stockQuantity).toBe(UNITS);
    expect(finalRow?.reservedQuantity).toBe(UNITS);
    // Zero phantom stock: the ledger balances exactly.
    expect((finalRow?.stockQuantity ?? 0) - (finalRow?.reservedQuantity ?? 0)).toBe(0);

    // Evidence for the phase report — never claim a timing that was not observed.
    console.log(
      `[V1-903] ${BUYERS} concurrent reservations for ${UNITS} units: ` +
        `${granted.length} granted, ${blocked.length} blocked, ${elapsedMs}ms total`,
    );
  }, 120_000);

  it("keeps a partial reservation honest when units are scarcer than the buyer count", async () => {
    await clearDatabase();
    await Inventory.create({
      pharmacyId: PHARMACY_ID,
      medicineId: MEDICINE_ID,
      stockQuantity: UNITS,
      reservedQuantity: 0,
      price: 99,
    });

    // Ten buyers each want 3 units — only six can be satisfied out of 20 (6 * 3 = 18, a 7th would
    // need 21). The guard must reject the remainder rather than let reserved exceed stock.
    const attempts = await Promise.all(
      Array.from({ length: 10 }, () =>
        inventoryService.reserveStock(PHARMACY_ID.toString(), MEDICINE_ID.toString(), 3),
      ),
    );

    const granted = attempts.filter((result) => result !== null);
    expect(granted).toHaveLength(6);

    const finalRow = await Inventory.findOne({
      pharmacyId: PHARMACY_ID,
      medicineId: MEDICINE_ID,
    });
    expect(finalRow?.reservedQuantity).toBe(18);
    expect(finalRow!.reservedQuantity).toBeLessThanOrEqual(finalRow!.stockQuantity);
  }, 60_000);

  it("releases exactly as much as it reserved under concurrent churn", async () => {
    await clearDatabase();
    await Inventory.create({
      pharmacyId: PHARMACY_ID,
      medicineId: MEDICINE_ID,
      stockQuantity: UNITS,
      reservedQuantity: 0,
      price: 99,
    });

    // Reserve everything, then race the releases. The `reservedQuantity >= quantity` guard makes
    // every extra release a no-op, so the counter lands on zero instead of going negative.
    await Promise.all(
      Array.from({ length: UNITS }, () =>
        inventoryService.reserveStock(PHARMACY_ID.toString(), MEDICINE_ID.toString(), 1),
      ),
    );

    const releases = await Promise.all(
      Array.from({ length: UNITS + 5 }, () =>
        inventoryService.releaseStock(PHARMACY_ID.toString(), MEDICINE_ID.toString(), 1),
      ),
    );
    expect(releases.filter((result) => result !== null)).toHaveLength(UNITS);

    const finalRow = await Inventory.findOne({
      pharmacyId: PHARMACY_ID,
      medicineId: MEDICINE_ID,
    });
    expect(finalRow?.reservedQuantity).toBe(0);
    expect(finalRow?.stockQuantity).toBe(UNITS);
  }, 60_000);
});
