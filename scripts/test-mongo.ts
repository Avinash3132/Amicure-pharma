/**
 * In-memory MongoDB harness smoke check (`npm run test:mongo`).
 *
 * The integration suites depend on `server/src/test-utils/mongo.ts` booting a real `mongod` and
 * on the atomic reservation guard behaving the way the models assume. When that harness is
 * broken the failure shows up as every Mongo-backed suite timing out, which is hard to read — so
 * this script exercises the same harness directly and reports exactly what it observed.
 *
 * It is a check, not a test runner: it never reports a pass it did not observe, and it exits
 * non-zero on any failed expectation.
 */

import mongoose from "mongoose";
import {
  clearDatabase,
  startInMemoryMongo,
  stopInMemoryMongo,
} from "../server/src/test-utils/mongo";

function check(condition: boolean, label: string): void {
  if (!condition) throw new Error(`Assertion failed: ${label}`);
  console.log(`  ok - ${label}`);
}

async function main(): Promise<void> {
  const started = Date.now();
  console.log("Booting an in-memory mongod through the shared test harness...");
  const server = await startInMemoryMongo();
  console.log(`  ok - mongod ready in ${Date.now() - started}ms`);

  try {
    const { Inventory } = await import("../server/src/modules/inventory/model");
    const { inventoryService } = await import("../server/src/modules/inventory/service");

    check(mongoose.connection.readyState === 1, "mongoose is connected");

    await clearDatabase();
    check((await Inventory.countDocuments({})) === 0, "clearDatabase empties every collection");

    const pharmacyId = new mongoose.Types.ObjectId();
    const medicineId = new mongoose.Types.ObjectId();
    await Inventory.create({
      pharmacyId,
      medicineId,
      stockQuantity: 3,
      reservedQuantity: 0,
      price: 99,
    });

    const first = await inventoryService.reserveStock(
      pharmacyId.toString(),
      medicineId.toString(),
      2,
    );
    check(first !== null && first.reservedQuantity === 2, "reserveStock takes the requested units");

    const oversell = await inventoryService.reserveStock(
      pharmacyId.toString(),
      medicineId.toString(),
      2,
    );
    check(oversell === null, "reserveStock refuses to oversell the remaining unit");

    const row = await Inventory.findOne({ pharmacyId, medicineId }).lean();
    check(row?.reservedQuantity === 2, "the ledger matches exactly what was reserved");

    const released = await inventoryService.releaseStock(
      pharmacyId.toString(),
      medicineId.toString(),
      2,
    );
    check(released !== null && released.reservedQuantity === 0, "releaseStock returns the units");

    // A duplicate unique key must be rejected by the real index, not by application code.
    let duplicateRejected = false;
    try {
      await Inventory.create({ pharmacyId, medicineId, stockQuantity: 1, price: 1 });
    } catch (error) {
      duplicateRejected =
        typeof error === "object" && error !== null && (error as { code?: number }).code === 11000;
    }
    check(duplicateRejected, "the (pharmacyId, medicineId) unique index is enforced");
  } finally {
    await stopInMemoryMongo(server);
  }

  console.log("SUCCESS: In-memory MongoDB harness is healthy.");
}

main().catch((error: unknown) => {
  console.error("In-memory MongoDB harness check failed:", error);
  process.exit(1);
});
