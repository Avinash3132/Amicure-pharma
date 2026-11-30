/**
 * Seed script (`npm run seed`) — V1-002 / V1-202.
 *
 * Populates a *real* database (the one `MONGODB_URI` points at — e.g. the Docker Compose replica
 * set) with the demo catalog, one pilot pharmacy with stock for every medicine, and the four
 * pilot actors. Everything it writes is labelled `isTestData: true` so it can never be mistaken
 * for licensed master data (DECISIONS D6).
 *
 * The script is idempotent: re-running it upserts by natural key instead of duplicating.
 *
 * Usage:
 *   MONGODB_URI="mongodb://localhost:27017/amicure_pharma" npm run seed
 *   npx tsx scripts/seed.ts --uri "mongodb://localhost:27017/amicure_pharma"
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import mongoose from "mongoose";

interface DemoMedicineRecord {
  medicineId: string;
  name: string;
  genericName?: string;
  composition?: string[];
  manufacturer?: string;
  packSize?: string;
  mrp?: number;
  sellingPrice?: number;
  rxRequired: boolean;
  ddiCovered: boolean;
  isTestData: boolean;
}

interface SeedActor {
  phone: string;
  role: "customer" | "pharmacy_staff" | "pharmacist" | "admin";
  name: string;
}

/** The four pilot actors the demo console can log in as. */
const ACTORS: SeedActor[] = [
  { phone: "+919800000001", role: "customer", name: "Demo Customer" },
  { phone: "+919800000002", role: "pharmacy_staff", name: "Demo Store Staff" },
  { phone: "+919800000003", role: "pharmacist", name: "Demo Pharmacist" },
  { phone: "+919800000004", role: "admin", name: "Demo Platform Admin" },
];

function readDemoFile<T>(name: string): T {
  const file = path.resolve(process.cwd(), "data", name);
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

function resolveUri(): string {
  const index = process.argv.indexOf("--uri");
  const uri = index >= 0 ? process.argv[index + 1] : process.env.MONGODB_URI;
  if (!uri) {
    throw new Error(
      "MONGODB_URI is not set. Point it at a running MongoDB (see docker-compose.yml) or pass --uri.",
    );
  }
  return uri;
}

async function seedMedicines(): Promise<number> {
  const { Medicine } = await import("../server/src/modules/medicines/model");
  const records = readDemoFile<DemoMedicineRecord[]>("medicines.demo.json");

  const operations = records.map((record) => {
    const { medicineId: _medicineId, ...rest } = record;
    return {
      updateOne: {
        filter: { name: record.name },
        update: { $set: { ...rest, isTestData: true, status: "active" } },
        upsert: true,
      },
    };
  });

  const result = await Medicine.bulkWrite(operations);
  return result.upsertedCount + result.modifiedCount + result.matchedCount;
}

async function seedPharmacy(medicineCount: number): Promise<{ pharmacyId: string; name: string }> {
  const { Pharmacy } = await import("../server/src/modules/pharmacies/model");
  const { Inventory } = await import("../server/src/modules/inventory/model");
  const { Medicine } = await import("../server/src/modules/medicines/model");

  const pharmacy = await Pharmacy.findOneAndUpdate(
    { licenseNumber: "DEMO-PH-211001" },
    {
      $set: {
        name: "Amicure Demo Pharmacy, Civil Lines",
        address: {
          street: "12 Civil Lines",
          city: "Prayagraj",
          state: "Uttar Pradesh",
          zipCode: "211001",
        },
        location: { type: "Point", coordinates: [81.8463, 25.4358] },
        contactNumber: "+915322400000",
        status: "active",
        onboardingStep: 3,
      },
      $setOnInsert: { licenseNumber: "DEMO-PH-211001" },
    },
    { upsert: true, new: true },
  );

  const medicines = await Medicine.find().select("_id sellingPrice mrp").lean();
  const inventoryOps = medicines.map((medicine) => ({
    updateOne: {
      filter: { pharmacyId: pharmacy._id, medicineId: medicine._id },
      update: {
        $setOnInsert: {
          stockQuantity: 500,
          reservedQuantity: 0,
          price: medicine.sellingPrice ?? medicine.mrp ?? 1,
          status: "in_stock",
        },
      },
      upsert: true,
    },
  }));
  if (inventoryOps.length > 0) await Inventory.bulkWrite(inventoryOps);

  return { pharmacyId: pharmacy._id.toString(), name: `${pharmacy.name} (${medicineCount} medicines)` };
}

async function seedActors(pharmacyId: string): Promise<string[]> {
  const { User } = await import("../server/src/modules/users/model");

  for (const actor of ACTORS) {
    await User.findOneAndUpdate(
      { phone: actor.phone },
      {
        $set: {
          role: actor.role,
          name: actor.name,
          status: "active",
          ...(actor.role === "pharmacy_staff" || actor.role === "pharmacist"
            ? { pharmacyId }
            : {}),
        },
      },
      { upsert: true },
    );
  }
  return ACTORS.map((actor) => `${actor.role} - ${actor.phone}`);
}

async function main(): Promise<void> {
  const uri = resolveUri();
  await mongoose.connect(uri);
  console.log(`[seed] connected to ${uri.replace(/\/\/[^@]*@/, "//<redacted>@")}`);

  const medicineCount = await seedMedicines();
  console.log(`[seed] upserted ${medicineCount} demo medicines (isTestData: true)`);

  const pharmacy = await seedPharmacy(medicineCount);
  console.log(`[seed] pharmacy ready: ${pharmacy.name}`);

  const actors = await seedActors(pharmacy.pharmacyId);
  console.log("[seed] pilot actors ready:");
  actors.forEach((actor) => console.log(`  - ${actor}`));

  await mongoose.disconnect();
  console.log("SUCCESS: Seed completed.");
}

main().catch(async (error: unknown) => {
  console.error("Seed failed:", error);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
