// Dev-only helper: boots the API against a throwaway in-memory MongoDB.
//
// This environment has no MongoDB (and no Docker), so `server/src/index.ts` cannot
// connect. This script starts an ephemeral mongod from `mongodb-memory-server`,
// points `MONGODB_URI` at it, seeds the demo catalog and binds the demo DDI fixture,
// and only then imports the server. The data is discarded when the process exits;
// nothing here is production code.

import { readFileSync } from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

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

interface DemoDdiRule {
  medicineA: string;
  medicineB: string;
  severity: string;
  covered: boolean;
  note: string;
}

function readDemoFile<T>(name: string): T {
  return JSON.parse(readFileSync(path.resolve(process.cwd(), "data", name), "utf8")) as T;
}

/**
 * Seed the empty in-memory catalog from the same demo file the Vite dev mock serves, so the V2
 * catalog endpoints return data. Returns the demo code → inserted id map the DDI fixture needs.
 */
async function seedDemoCatalog(): Promise<Map<string, string>> {
  const { Medicine } = await import("../server/src/modules/medicines/model");
  const records = readDemoFile<DemoMedicineRecord[]>("medicines.demo.json");

  const byCode = new Map<string, string>();
  const existing = await Medicine.find().select("_id name").lean();

  if (existing.length > 0) {
    records.forEach((record, index) => {
      const match = existing.find((doc) => doc.name === record.name);
      if (match) byCode.set(record.medicineId, match._id.toString());
    });
    return byCode;
  }

  const inserted = await Medicine.insertMany(
    records.map(({ medicineId: _medicineId, ...rest }) => ({ ...rest, status: "active" })),
  );
  console.log(`[dev-seed] inserted ${inserted.length} demo medicines`);

  records.forEach((record, index) => {
    byCode.set(record.medicineId, inserted[index]!._id.toString());
  });
  return byCode;
}

/**
 * Bind the demo interaction fixture. It is labelled `isTestData`, never `licensed`, so every
 * response it produces is marked as fixture-only (D6).
 */
async function bindDemoDdiDataset(byCode: Map<string, string>): Promise<void> {
  if (byCode.size === 0) return;

  const { bindDdiDataset, pairKey } = await import(
    "../server/src/modules/v2/customer/ddi.dataset"
  );
  const severityByLabel: Record<string, "SEVERE" | "MODERATE" | "MINOR"> = {
    severe: "SEVERE",
    moderate: "MODERATE",
    mild: "MINOR",
  };

  const rules = readDemoFile<DemoDdiRule[]>("ddi-rules.demo.json");
  const pairs = new Map();
  const covered = new Set<string>();

  for (const rule of rules) {
    const a = byCode.get(rule.medicineA);
    const b = byCode.get(rule.medicineB);
    if (!a || !b) continue;

    pairs.set(pairKey(a, b), {
      medicineAId: a,
      medicineBId: b,
      severity: severityByLabel[rule.severity.toLowerCase()] ?? "UNKNOWN",
      summary: rule.note,
    });
    if (rule.covered) {
      covered.add(a);
      covered.add(b);
    }
  }

  bindDdiDataset({
    meta: { version: "DEMO-1", licensed: false, isTestData: true },
    pairs,
    coveredMedicineIds: covered,
  });
  console.log(`[dev-seed] bound ${pairs.size} demo DDI pairs (fixture, not licensed)`);
}

/**
 * Seed one active pilot pharmacy near Prayagraj with stock for every demo medicine, so the
 * serviceable-store ranking, the store-locked cart and checkout have something to work with.
 */
async function seedDemoPharmacy(): Promise<void> {
  const { Pharmacy } = await import("../server/src/modules/pharmacies/model");
  const { Inventory } = await import("../server/src/modules/inventory/model");
  const { Medicine } = await import("../server/src/modules/medicines/model");

  const pharmacy =
    (await Pharmacy.findOne({ licenseNumber: "DEMO-PH-211001" })) ??
    (await Pharmacy.create({
      name: "Amicure Demo Pharmacy, Civil Lines",
      address: {
        street: "12 Civil Lines",
        city: "Prayagraj",
        state: "Uttar Pradesh",
        zipCode: "211001",
      },
      location: { type: "Point", coordinates: [81.8463, 25.4358] },
      contactNumber: "+915322400000",
      licenseNumber: "DEMO-PH-211001",
      status: "active",
      onboardingStep: 3,
    }));

  if ((await Inventory.estimatedDocumentCount()) > 0) return;

  const medicines = await Medicine.find().select("_id sellingPrice mrp").lean();
  await Inventory.insertMany(
    medicines.map((medicine) => ({
      pharmacyId: pharmacy._id,
      medicineId: medicine._id,
      stockQuantity: 500,
      reservedQuantity: 0,
      price: medicine.sellingPrice ?? medicine.mrp ?? 1,
      status: "in_stock",
    })),
  );
  console.log(`[dev-seed] seeded 1 demo pharmacy with ${medicines.length} inventory rows`);
}

async function main(): Promise<void> {
  const mongo = await MongoMemoryServer.create({
    // Windows + on-access AV makes the first mongod boot slower than the 10s default.
    instance: { dbName: "amicure_pharma", launchTimeout: 120_000 },
  });

  process.env.MONGODB_URI = mongo.getUri("amicure_pharma");
  process.env.NODE_ENV ??= "development";
  process.env.PORT ??= "3000";

  // Vite's `/api` proxy rewrites the Host header to the API target (`localhost:3000`), and
  // portal identity is resolved from Host. Without this the browser's `/api/v2` calls would
  // 404 even though a direct `localhost:5173` call resolves to the customer portal.
  process.env.PORTAL_HOST_MAP ??= JSON.stringify({
    "localhost:5173": "customer",
    "localhost:3000": "customer",
  });

  await mongoose.connect(process.env.MONGODB_URI);
  const byCode = await seedDemoCatalog();
  await seedDemoPharmacy();
  await mongoose.disconnect();

  await bindDemoDdiDataset(byCode);

  const shutdown = async (): Promise<void> => {
    await mongo.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await import("../server/src/index");
}

main().catch((error: unknown) => {
  console.error("Failed to start the dev in-memory MongoDB:", error);
  process.exit(1);
});
