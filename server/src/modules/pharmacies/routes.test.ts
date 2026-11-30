import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Express } from "express";
import type { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { createApp } from "../../app";
import { registerMapsProvider } from "../../providers";
import { createGoogleMapsProvider } from "../../providers/maps";
import { clearDatabase, startInMemoryMongo, stopInMemoryMongo } from "../../test-utils/mongo";
import { Inventory } from "../inventory/model";
import { Medicine } from "../medicines/model";
import { Pharmacy } from "./model";

let mongo: MongoMemoryServer | undefined;
let app: Express;

describe("V1 /api/v1/pharmacies/nearby Maps ETA integration", () => {
  beforeAll(async () => {
    mongo = await startInMemoryMongo();
    app = createApp();
  });

  afterEach(async () => {
    await clearDatabase();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await stopInMemoryMongo(mongo);
  });

  async function seedStoreWithMedicine() {
    await Pharmacy.init();
    const med = await Medicine.create({
      name: "Amoxicillin 500mg",
      genericName: "Amoxicillin",
      composition: ["Amoxicillin 500mg"],
      manufacturer: "Cipla",
      rxRequired: true,
      mrp: 85,
      sellingPrice: 85,
    });
    const pharmacy = await Pharmacy.create({
      name: "Civil Lines Medical",
      licenseNumber: "UP-PRY-2026-01",
      contactNumber: "9876543210",
      address: {
        street: "MG Marg",
        city: "Prayagraj",
        state: "UP",
        zipCode: "211001",
      },
      location: { type: "Point", coordinates: [81.8332, 25.4484] },
      status: "active",
    });
    await Inventory.create({
      pharmacyId: pharmacy._id,
      medicineId: med._id,
      stockQuantity: 15,
      reservedQuantity: 0,
      price: 85,
      status: "in_stock",
    });
    return { med, pharmacy };
  }

  it("falls back to haversine when Google Maps is unconfigured or fails", async () => {
    const { med } = await seedStoreWithMedicine();
    const fetchMock = vi.fn<Parameters<typeof fetch>, ReturnType<typeof fetch>>().mockResolvedValue(
      new Response("Forbidden", { status: 403 }),
    );

    registerMapsProvider(
      createGoogleMapsProvider({
        apiKey: "bad-key",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    );

    const res = await request(app)
      .get("/api/v1/pharmacies/nearby")
      .query({ lat: "25.4358", lng: "81.8463", medicineIds: med._id.toString() })
      .expect(200);

    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].etaSource).toBe("haversine");
    expect(res.body.data[0].distanceKm).toBeGreaterThan(0);
    expect(res.body.data[0].etaMinutes).toBeGreaterThanOrEqual(15);
    expect(res.body.data[0].allMedicinesAvailable).toBe(true);
    expect(res.body.data[0].totalPrice).toBe(85);
  });

  it("uses Google Routes Matrix distance and ETA with etaSource=google when available", async () => {
    const { med } = await seedStoreWithMedicine();
    const fetchMock = vi.fn<Parameters<typeof fetch>, ReturnType<typeof fetch>>().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            originIndex: 0,
            destinationIndex: 0,
            distanceMeters: 3640,
            duration: "540s",
            condition: "ROUTE_EXISTS",
          },
        ]),
        { status: 200 },
      ),
    );

    registerMapsProvider(
      createGoogleMapsProvider({
        apiKey: "valid-key",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    );

    const res = await request(app)
      .get("/api/v1/pharmacies/nearby")
      .query({ lat: "25.4358", lng: "81.8463", medicineIds: med._id.toString() })
      .expect(200);

    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({
      name: "Civil Lines Medical",
      distanceKm: 3.64,
      etaMinutes: 19, // ceil(540 / 60) + 10 min pharmacy prep
      etaSource: "google",
      allMedicinesAvailable: true,
      totalPrice: 85,
    });
  });
});
