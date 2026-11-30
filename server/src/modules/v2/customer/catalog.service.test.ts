/**
 * V2-C-03 exit evidence: catalog reads, serviceable-store ranking and the store-locked cart.
 *
 * The properties asserted here are the ones the phase is signed off on:
 *  - ranking never depends on price (and the response says so);
 *  - an exact stock count never appears in a customer response — only a bucket does;
 *  - a stock change between two validations flips the cart version;
 *  - a missing or unavailable line is named with an explicit issue, not dropped;
 *  - the 50-item bound is enforced by the request contract.
 */

import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CUSTOMER_FORBIDDEN_CATALOG_FIELDS,
  CartValidateRequestSchema,
  NearbyStoresRequestSchema,
} from "@amicure/shared";

vi.mock("../../inventory/model", () => ({ Inventory: { find: vi.fn() } }));
vi.mock("../../medicines/model", () => ({ Medicine: { find: vi.fn() } }));
vi.mock("../../medicines/service", () => ({
  MedicineService: { search: vi.fn(), getById: vi.fn() },
}));
vi.mock("../../pharmacies/service", () => ({
  pharmacyService: { findNearby: vi.fn(), getPharmacyById: vi.fn() },
}));

import { Inventory } from "../../inventory/model";
import { Medicine } from "../../medicines/model";
import { MedicineService } from "../../medicines/service";
import { pharmacyService } from "../../pharmacies/service";
import * as mapsProvider from "../../../providers/maps";
import {
  ETA_FALLBACK_METERS_PER_MINUTE,
  fallbackEtaMinutes,
  findServiceableStores,
  haversineMeters,
  searchCatalog,
  validateCart,
} from "./catalog.service";

const STORE_NEAR = new mongoose.Types.ObjectId("64b7f1c2a1d3e4f5a6b7c801");
const STORE_FAR = new mongoose.Types.ObjectId("64b7f1c2a1d3e4f5a6b7c802");
const STORE_ID = "64b7f1c2a1d3e4f5a6b7c803";
const MED_A = "64b7f1c2a1d3e4f5a6b7c8d0";
const MED_B = "64b7f1c2a1d3e4f5a6b7c8d1";
const MED_MISSING = "64b7f1c2a1d3e4f5a6b7c8d2";

/** A Mongoose query stub: only `.lean()` is used by the service. */
function lean(records: unknown[]) {
  return { lean: () => Promise.resolve(records) };
}

function keysDeep(value: unknown, acc = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    value.forEach((entry) => keysDeep(entry, acc));
  } else if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      acc.add(key);
      keysDeep(entry, acc);
    }
  }
  return acc;
}

function medicine(overrides: Record<string, unknown> = {}) {
  return {
    _id: MED_A,
    name: "Paracetamol 500mg",
    genericName: "Paracetamol",
    manufacturer: "Amicure",
    packSize: "10 tablets",
    composition: ["Paracetamol"],
    mrp: 25.5,
    rxRequired: false,
    ddiCovered: true,
    status: "active",
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("geo helpers", () => {
  it("returns ~0 metres for the same point and grows with separation", () => {
    expect(haversineMeters({ lat: 28.6, lng: 77.1 }, { lat: 28.6, lng: 77.1 })).toBeCloseTo(0, 5);
    const oneKm = haversineMeters({ lat: 28.6, lng: 77.1 }, { lat: 28.609, lng: 77.1 });
    expect(oneKm).toBeGreaterThan(900);
    expect(oneKm).toBeLessThan(1100);
  });

  it("never reports an ETA below one minute", () => {
    expect(fallbackEtaMinutes(0)).toBe(1);
    expect(fallbackEtaMinutes(ETA_FALLBACK_METERS_PER_MINUTE)).toBe(1);
    expect(fallbackEtaMinutes(ETA_FALLBACK_METERS_PER_MINUTE * 3)).toBe(3);
  });
});

describe("searchCatalog", () => {
  it("converts rupees to paise and never guesses a store-relative selling price", async () => {
    vi.mocked(MedicineService.search).mockResolvedValue({
      items: [medicine() as never],
      nextCursor: null,
      hasMore: false,
      total: 1,
    });

    const response = await searchCatalog({ limit: 20, rxOnly: false });

    expect(response.data[0].mrpPaise).toBe(2550);
    expect(response.data[0].sellingPaise).toBeNull();
    expect(response.meta).toEqual({ nextCursor: null, hasMore: false, total: 1 });
  });

  it("exposes no internal stock or cost field", async () => {
    vi.mocked(MedicineService.search).mockResolvedValue({
      items: [medicine() as never],
      nextCursor: null,
      hasMore: false,
      total: 1,
    });

    const keys = keysDeep(await searchCatalog({ limit: 20, rxOnly: false }));
    for (const forbidden of CUSTOMER_FORBIDDEN_CATALOG_FIELDS) {
      expect(keys.has(forbidden)).toBe(false);
    }
  });
});

describe("findServiceableStores ranking", () => {
  const request = NearbyStoresRequestSchema.parse({
    lat: 28.6,
    lng: 77.1,
    radiusMeters: 5000,
    items: [{ medicineId: MED_A, quantity: 2 }],
  });

  it("prefers a store that can fulfil the whole basket even when it is farther", async () => {
    vi.mocked(pharmacyService.findNearby).mockResolvedValue([
      { _id: STORE_NEAR, name: "Near", location: { coordinates: [77.1, 28.6] } } as never,
      { _id: STORE_FAR, name: "Far", location: { coordinates: [77.1, 28.62] } } as never,
    ]);
    vi.mocked(Inventory.find).mockReturnValue(
      lean([
        { pharmacyId: STORE_FAR, medicineId: MED_A, stockQuantity: 10, reservedQuantity: 0 },
      ]) as never,
    );

    const response = await findServiceableStores(request);

    expect(response.stores.map((store) => store.storeId)).toEqual([
      STORE_FAR.toString(),
      STORE_NEAR.toString(),
    ]);
    expect(response.stores[0].canFulfilAll).toBe(true);
    expect(response.stores[1].canFulfilAll).toBe(false);
  });

  it("orders by ETA then distance when both can fulfil the basket", async () => {
    vi.mocked(pharmacyService.findNearby).mockResolvedValue([
      { _id: STORE_FAR, name: "Far", location: { coordinates: [77.1, 28.62] } } as never,
      { _id: STORE_NEAR, name: "Near", location: { coordinates: [77.1, 28.6] } } as never,
    ]);
    vi.mocked(Inventory.find).mockReturnValue(
      lean([
        { pharmacyId: STORE_FAR, medicineId: MED_A, stockQuantity: 10, reservedQuantity: 0 },
        { pharmacyId: STORE_NEAR, medicineId: MED_A, stockQuantity: 10, reservedQuantity: 0 },
      ]) as never,
    );

    const response = await findServiceableStores(request);

    expect(response.stores.map((store) => store.storeId)).toEqual([
      STORE_NEAR.toString(),
      STORE_FAR.toString(),
    ]);
    expect(response.stores[0].distanceMeters).toBeLessThan(response.stores[1].distanceMeters);
  });

  it("carries no price and publishes that price was not used for ranking", async () => {
    vi.mocked(pharmacyService.findNearby).mockResolvedValue([
      { _id: STORE_NEAR, name: "Near", location: { coordinates: [77.1, 28.6] } } as never,
    ]);
    vi.mocked(Inventory.find).mockReturnValue(lean([]) as never);

    const response = await findServiceableStores(request);

    expect(response.priceRankingUsed).toBe(false);
    const store = response.stores[0] as unknown as Record<string, unknown>;
    expect(store.price).toBeUndefined();
    expect(store.sellingPrice).toBeUndefined();
  });

  it("refines distanceMeters and etaMinutes when Maps routes succeed", async () => {
    vi.mocked(pharmacyService.findNearby).mockResolvedValue([
      { _id: STORE_NEAR, name: "Near", location: { coordinates: [77.1, 28.6] } } as never,
    ]);
    vi.mocked(Inventory.find).mockReturnValue(lean([]) as never);
    vi.spyOn(mapsProvider, "resolveRoutesWithMaps").mockResolvedValueOnce([
      { distanceMeters: 2850, durationSeconds: 490 },
    ]);

    const response = await findServiceableStores(request);

    expect(response.stores[0]).toMatchObject({
      storeId: STORE_NEAR.toString(),
      distanceMeters: 2850,
      etaMinutes: 9, // ceil(490 / 60)
    });
  });
});

describe("validateCart", () => {
  const baseRequest = { storeId: STORE_ID, items: [{ medicineId: MED_A, quantity: 2 }] };

  beforeEach(() => {
    vi.mocked(pharmacyService.getPharmacyById).mockResolvedValue({
      _id: STORE_ID,
      status: "active",
    } as never);
  });

  it("prices each line server-side and keeps payable equal to the item total", async () => {
    vi.mocked(Medicine.find).mockReturnValue(lean([medicine()]) as never);
    vi.mocked(Inventory.find).mockReturnValue(
      lean([{ pharmacyId: STORE_ID, medicineId: MED_A, stockQuantity: 10, reservedQuantity: 0, price: 22.5 }]) as never,
    );

    const response = await validateCart(CartValidateRequestSchema.parse(baseRequest));

    expect(response.lines[0]).toMatchObject({
      sellingPaise: 2250,
      linePaise: 4500,
      stockBucket: "IN_STOCK",
      issue: "NONE",
    });
    expect(response.orderable).toBe(true);
    expect(response.fees.itemsPaise).toBe(4500);
    expect(response.fees.payablePaise).toBe(4500);
    expect(response.flags).toEqual([]);
    // No licensed DDI dataset is bound (B2), so coverage is incomplete and the cart says so
    // rather than reading as an all-clear.
    expect(response.ddi).toMatchObject({
      severity: "UNKNOWN",
      requiresPharmacistVerification: true,
    });
  });

  it("reports an insufficient line and excludes it from the total", async () => {
    vi.mocked(Medicine.find).mockReturnValue(lean([medicine()]) as never);
    vi.mocked(Inventory.find).mockReturnValue(
      lean([{ pharmacyId: STORE_ID, medicineId: MED_A, stockQuantity: 1, reservedQuantity: 0, price: 22.5 }]) as never,
    );

    const response = await validateCart(
      CartValidateRequestSchema.parse({ ...baseRequest, items: [{ medicineId: MED_A, quantity: 3 }] }),
    );

    expect(response.lines[0].issue).toBe("INSUFFICIENT_STOCK");
    expect(response.lines[0].stockBucket).toBe("LOW_STOCK");
    expect(response.orderable).toBe(false);
    expect(response.fees.itemsPaise).toBe(0);
    expect(response.flags).toContain("HAS_UNAVAILABLE_ITEMS");
  });

  it("reports an out-of-stock line with the OUT_OF_STOCK bucket", async () => {
    vi.mocked(Medicine.find).mockReturnValue(lean([medicine()]) as never);
    vi.mocked(Inventory.find).mockReturnValue(
      lean([{ pharmacyId: STORE_ID, medicineId: MED_A, stockQuantity: 5, reservedQuantity: 5, price: 22.5 }]) as never,
    );

    const response = await validateCart(CartValidateRequestSchema.parse(baseRequest));

    expect(response.lines[0].issue).toBe("OUT_OF_STOCK");
    expect(response.lines[0].stockBucket).toBe("OUT_OF_STOCK");
  });

  it("names a medicine that this store does not stock instead of dropping it", async () => {
    vi.mocked(Medicine.find).mockReturnValue(lean([medicine()]) as never);
    vi.mocked(Inventory.find).mockReturnValue(lean([]) as never);

    const response = await validateCart(CartValidateRequestSchema.parse(baseRequest));

    expect(response.lines[0].issue).toBe("UNAVAILABLE_AT_STORE");
    expect(response.lines[0].name).toBe("Paracetamol 500mg");
    expect(response.lines[0].sellingPaise).toBe(0);
  });

  it("names a withdrawn medicine with an explicit issue", async () => {
    vi.mocked(Medicine.find).mockReturnValue(
      lean([medicine({ _id: MED_MISSING, name: "Withdrawn", status: "retired" })]) as never,
    );
    vi.mocked(Inventory.find).mockReturnValue(lean([]) as never);

    const response = await validateCart(
      CartValidateRequestSchema.parse({
        storeId: STORE_ID,
        items: [{ medicineId: MED_MISSING, quantity: 1 }],
      }),
    );

    expect(response.lines[0]).toMatchObject({ issue: "UNAVAILABLE_AT_STORE", name: "Withdrawn" });
  });

  it("flags a prescription basket and never leaks exact quantities", async () => {
    vi.mocked(Medicine.find).mockReturnValue(lean([medicine({ rxRequired: true })]) as never);
    vi.mocked(Inventory.find).mockReturnValue(
      lean([{ pharmacyId: STORE_ID, medicineId: MED_A, stockQuantity: 9, reservedQuantity: 2, price: 22.5 }]) as never,
    );

    const response = await validateCart(
      CartValidateRequestSchema.parse({
        storeId: STORE_ID,
        items: [
          { medicineId: MED_A, quantity: 1 },
          { medicineId: MED_B, quantity: 1 },
        ],
      }),
    );

    expect(response.requiresPrescription).toBe(true);
    expect(response.flags).toContain("REQUIRES_PRESCRIPTION");

    const keys = keysDeep(response);
    for (const forbidden of ["stockQuantity", "reservedQuantity", "availableQty", "onHandQty"]) {
      expect(keys.has(forbidden)).toBe(false);
    }
  });

  it("flips the cart version when stock changes between two validations", async () => {
    vi.mocked(Medicine.find).mockReturnValue(lean([medicine()]) as never);

    vi.mocked(Inventory.find).mockReturnValue(
      lean([{ pharmacyId: STORE_ID, medicineId: MED_A, stockQuantity: 10, reservedQuantity: 0, price: 22.5 }]) as never,
    );
    const before = await validateCart(CartValidateRequestSchema.parse(baseRequest));

    vi.mocked(Inventory.find).mockReturnValue(
      lean([{ pharmacyId: STORE_ID, medicineId: MED_A, stockQuantity: 1, reservedQuantity: 0, price: 22.5 }]) as never,
    );
    const after = await validateCart(CartValidateRequestSchema.parse(baseRequest));

    expect(after.cartVersion).not.toBe(before.cartVersion);
    expect(after.orderable).toBe(false);
  });

  it("rejects a store that is not active", async () => {
    vi.mocked(pharmacyService.getPharmacyById).mockResolvedValue({
      _id: STORE_ID,
      status: "suspended",
    } as never);

    await expect(validateCart(CartValidateRequestSchema.parse(baseRequest))).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

describe("50-item bound", () => {
  it("accepts 50 lines and rejects 51", () => {
    const items = (count: number) =>
      Array.from({ length: count }, () => ({
        medicineId: new mongoose.Types.ObjectId().toString(),
        quantity: 1,
      }));

    expect(CartValidateRequestSchema.safeParse({ storeId: STORE_ID, items: items(50) }).success).toBe(true);
    expect(CartValidateRequestSchema.safeParse({ storeId: STORE_ID, items: items(51) }).success).toBe(false);
  });
});
