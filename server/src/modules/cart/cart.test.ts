/**
 * Phase 5 / V1-401 exit evidence: `POST /api/v1/cart/validate`.
 *
 * The endpoint the customer cart store calls before checkout is driven over the real Express app
 * against an ephemeral mongod, so the contract asserted here is the one the client receives:
 * live availability, catalogue-sourced Rx flags, the bound dataset's DDI verdict, and the
 * `{ data }` envelope.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { MongoMemoryServer } from "mongodb-memory-server";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import request from "supertest";
import type { Express } from "express";
import { DDI_COPY } from "@amicure/shared";
import { clearDatabase, startInMemoryMongo, stopInMemoryMongo } from "../../test-utils/mongo";
import { createApp } from "../../app";
import { Medicine } from "../medicines/model";
import { Inventory } from "../inventory/model";
import { Pharmacy } from "../pharmacies/model";
import { User, type IUser } from "../users/model";
import {
  bindDdiDataset,
  pairKey,
  unbindDdiDataset,
  type DdiPairEntry,
  type IDdiDataset,
} from "../v2/customer/ddi.dataset";
import { clearDdiCache } from "../v2/customer/ddi.service";

const JWT_SECRET = "v1-cart-secret";

let mongo: MongoMemoryServer | undefined;
let app: Express;
let phoneSeq = 0;

beforeAll(async () => {
  mongo = await startInMemoryMongo();
  process.env.JWT_SECRET = JWT_SECRET;
  app = createApp();
}, 300_000);

afterAll(async () => {
  await stopInMemoryMongo(mongo);
});

beforeEach(() => {
  unbindDdiDataset();
  clearDdiCache();
});

afterEach(async () => {
  unbindDdiDataset();
  clearDdiCache();
  await clearDatabase();
});

function bearer(user: IUser): string {
  return `Bearer ${jwt.sign({ sub: user._id.toString() }, JWT_SECRET, { expiresIn: "1h" })}`;
}

async function seedCustomer(): Promise<IUser> {
  phoneSeq += 1;
  return User.create({
    phone: `+9197000${String(phoneSeq).padStart(5, "0")}`,
    role: "customer",
    name: `customer ${phoneSeq}`,
    status: "active",
  });
}

async function seedPharmacy(status: "active" | "pending" = "active") {
  return Pharmacy.create({
    name: "Amicure Pilot Store 01",
    address: { street: "12 Civil Lines", city: "Prayagraj", state: "Uttar Pradesh", zipCode: "211001" },
    location: { type: "Point", coordinates: [81.8463, 25.4358] },
    contactNumber: "+915322400000",
    licenseNumber: `PH-${new mongoose.Types.ObjectId().toString()}`,
    status,
    onboardingStep: 3,
  });
}

async function seedMedicine(rxRequired: boolean, name = "Paracetamol 500mg") {
  return Medicine.create({
    name,
    composition: ["Paracetamol"],
    manufacturer: "Demo Labs",
    sellingPrice: 10,
    rxRequired,
    ddiCovered: false,
    status: "active",
  });
}

async function seedInventory(pharmacyId: string, medicineId: string, stockQuantity: number, price: number, reservedQuantity = 0) {
  return Inventory.create({
    pharmacyId,
    medicineId,
    stockQuantity,
    reservedQuantity,
    price,
    status: "in_stock",
  });
}

/** A labelled fixture: never licensed, always marked as test data (D6). */
function fixture(
  pairs: Array<[string, DdiPairEntry]>,
  covered: string[],
  version = "cart-fixture-1",
): IDdiDataset {
  return {
    meta: { version, licensed: false, isTestData: true },
    pairs: new Map(pairs),
    coveredMedicineIds: new Set(covered),
  };
}

function pairEntry(a: string, b: string, severity: DdiPairEntry["severity"], summary: string): [string, DdiPairEntry] {
  return [pairKey(a, b), { medicineAId: a, medicineBId: b, severity, summary }];
}

describe("POST /api/v1/cart/validate", () => {
  it("requires authentication", async () => {
    await request(app)
      .post("/api/v1/cart/validate")
      .send({ pharmacyId: new mongoose.Types.ObjectId().toString(), items: [] })
      .expect(401);
  });

  it("rejects a malformed pharmacyId", async () => {
    const customer = await seedCustomer();
    const response = await request(app)
      .post("/api/v1/cart/validate")
      .set("Authorization", bearer(customer))
      .send({ pharmacyId: "not-an-id", items: [{ medicineId: "x", quantity: 1 }] });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("returns 404 for an unknown pharmacy", async () => {
    const customer = await seedCustomer();
    const response = await request(app)
      .post("/api/v1/cart/validate")
      .set("Authorization", bearer(customer))
      .send({
        pharmacyId: new mongoose.Types.ObjectId().toString(),
        items: [{ medicineId: new mongoose.Types.ObjectId().toString(), quantity: 1 }],
      });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("PHARMACY_NOT_FOUND");
  });

  it("validates a fully available cart and prices it from live inventory", async () => {
    const customer = await seedCustomer();
    const pharmacy = await seedPharmacy();
    const medA = await seedMedicine(false, "Paracetamol 500mg");
    const medB = await seedMedicine(false, "Cetirizine 10mg");
    await seedInventory(pharmacy._id.toString(), medA._id.toString(), 20, 10);
    await seedInventory(pharmacy._id.toString(), medB._id.toString(), 5, 15);

    bindDdiDataset(
      fixture([], [medA._id.toString(), medB._id.toString()], "cart-fixture-happy"),
    );

    const response = await request(app)
      .post("/api/v1/cart/validate")
      .set("Authorization", bearer(customer))
      .send({
        pharmacyId: pharmacy._id.toString(),
        items: [
          { medicineId: medA._id.toString(), quantity: 2 },
          { medicineId: medB._id.toString(), quantity: 1 },
        ],
      });

    expect(response.status).toBe(200);
    const { data } = response.body;

    expect(data.valid).toBe(true);
    expect(data.pharmacy).toMatchObject({
      _id: pharmacy._id.toString(),
      name: "Amicure Pilot Store 01",
      pinCode: "211001",
      serviceable: true,
    });
    expect(data.items).toHaveLength(2);
    expect(data.items[0]).toMatchObject({
      medicineId: medA._id.toString(),
      unitPrice: 10,
      totalPrice: 20,
      availableQty: 20,
      inStock: true,
      rxRequired: false,
      ddiCovered: true,
    });
    // Delivery fee is zero until the fee policy is settled (blocker B1), matching OrderService.
    expect(data.pricing).toEqual({ subtotal: 35, deliveryFee: 0, total: 35 });
    expect(data.stockConflicts).toEqual([]);
    expect(data.hasRx).toBe(false);
    expect(data.ddi.hasInteractions).toBe(false);
    expect(data.ddi.unknownMedicines).toEqual([]);
    expect(data.ddi.uncoveredMedicines).toEqual([]);
    expect(data.ddi.requiresPharmacistReview).toBe(false);
    expect(data.ddi.disclaimer).toBe(DDI_COPY.NONE);
  });

  it("reports a stock conflict when the requested quantity exceeds availability", async () => {
    const customer = await seedCustomer();
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine(false);
    // 5 on hand, 3 already reserved → 2 available.
    await seedInventory(pharmacy._id.toString(), medicine._id.toString(), 5, 12, 3);

    const response = await request(app)
      .post("/api/v1/cart/validate")
      .set("Authorization", bearer(customer))
      .send({
        pharmacyId: pharmacy._id.toString(),
        items: [{ medicineId: medicine._id.toString(), quantity: 3 }],
      });

    expect(response.status).toBe(200);
    const { data } = response.body;

    expect(data.valid).toBe(false);
    expect(data.items[0].availableQty).toBe(2);
    expect(data.items[0].inStock).toBe(false);
    expect(data.stockConflicts).toEqual([
      {
        medicineId: medicine._id.toString(),
        name: "Paracetamol 500mg",
        requestedQty: 3,
        availableQty: 2,
      },
    ]);
  });

  it("derives the prescription requirement from the catalogue, not the request", async () => {
    const customer = await seedCustomer();
    const pharmacy = await seedPharmacy();
    const medicine = await seedMedicine(true, "Augmentin 625 Duo Tablet");
    await seedInventory(pharmacy._id.toString(), medicine._id.toString(), 10, 210);

    const response = await request(app)
      .post("/api/v1/cart/validate")
      .set("Authorization", bearer(customer))
      .send({
        pharmacyId: pharmacy._id.toString(),
        items: [{ medicineId: medicine._id.toString(), quantity: 1 }],
      });

    expect(response.status).toBe(200);
    expect(response.body.data.hasRx).toBe(true);
    expect(response.body.data.items[0].rxRequired).toBe(true);
  });

  it("lists medicines absent from the active catalogue as unknown", async () => {
    const customer = await seedCustomer();
    const pharmacy = await seedPharmacy();
    const missingId = new mongoose.Types.ObjectId().toString();

    const response = await request(app)
      .post("/api/v1/cart/validate")
      .set("Authorization", bearer(customer))
      .send({
        pharmacyId: pharmacy._id.toString(),
        items: [{ medicineId: missingId, quantity: 1 }],
      });

    expect(response.status).toBe(200);
    const { data } = response.body;
    expect(data.valid).toBe(false);
    expect(data.ddi.unknownMedicines).toEqual([missingId]);
    expect(data.items).toEqual([]);
  });

  it("reports coverage as incomplete when the dataset cannot speak about a line", async () => {
    const customer = await seedCustomer();
    const pharmacy = await seedPharmacy();
    const medA = await seedMedicine(false, "Paracetamol 500mg");
    const medB = await seedMedicine(false, "Cetirizine 10mg");
    await seedInventory(pharmacy._id.toString(), medA._id.toString(), 20, 10);
    await seedInventory(pharmacy._id.toString(), medB._id.toString(), 20, 10);

    // Default dataset covers nothing, so the cart must not be reported as interaction-free.
    const response = await request(app)
      .post("/api/v1/cart/validate")
      .set("Authorization", bearer(customer))
      .send({
        pharmacyId: pharmacy._id.toString(),
        items: [
          { medicineId: medA._id.toString(), quantity: 1 },
          { medicineId: medB._id.toString(), quantity: 1 },
        ],
      });

    expect(response.status).toBe(200);
    const { data } = response.body;
    expect(data.valid).toBe(true); // stock is fine
    expect(data.ddi.uncoveredMedicines.map((m: { medicineId: string }) => m.medicineId)).toEqual([
      medA._id.toString(),
      medB._id.toString(),
    ]);
    expect(data.items.every((item: { ddiCovered: boolean }) => item.ddiCovered === false)).toBe(true);
    expect(data.ddi.requiresPharmacistReview).toBe(true);
    expect(data.ddi.disclaimer).toBe(DDI_COPY.UNKNOWN);
  });

  it("surfaces a severe interaction from the bound dataset", async () => {
    const customer = await seedCustomer();
    const pharmacy = await seedPharmacy();
    const medA = await seedMedicine(false, "Warfarin 5mg Tablet");
    const medB = await seedMedicine(false, "Aspirin 75mg Tablet");
    await seedInventory(pharmacy._id.toString(), medA._id.toString(), 20, 30);
    await seedInventory(pharmacy._id.toString(), medB._id.toString(), 20, 5);

    bindDdiDataset(
      fixture(
        [pairEntry(medA._id.toString(), medB._id.toString(), "SEVERE", "Bleeding risk.")],
        [medA._id.toString(), medB._id.toString()],
        "cart-fixture-severe",
      ),
    );

    const response = await request(app)
      .post("/api/v1/cart/validate")
      .set("Authorization", bearer(customer))
      .send({
        pharmacyId: pharmacy._id.toString(),
        items: [
          { medicineId: medA._id.toString(), quantity: 1 },
          { medicineId: medB._id.toString(), quantity: 1 },
        ],
      });

    expect(response.status).toBe(200);
    const { data } = response.body;
    expect(data.ddi.hasInteractions).toBe(true);
    expect(data.ddi.hasSevere).toBe(true);
    expect(data.ddi.interactions).toHaveLength(1);
    expect(data.ddi.interactions[0]).toMatchObject({
      medicineA: medA._id.toString(),
      medicineB: medB._id.toString(),
      medicineAName: "Warfarin 5mg Tablet",
      medicineBName: "Aspirin 75mg Tablet",
      severity: "severe",
      note: "Bleeding risk.",
    });
    expect(data.ddi.requiresPharmacistReview).toBe(true);
    expect(data.ddi.disclaimer).toBe(DDI_COPY.SEVERE);
  });
});
