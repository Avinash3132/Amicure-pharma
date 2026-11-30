import {
  PortalError,
  rankServiceableStores,
  stockBucket,
  toPaise,
  type CartLineDto,
  type CartValidateRequest,
  type CartValidateResponseDto,
  type CatalogSearchQuery,
  type CatalogSearchResponseDto,
  type MedicineDetailDto,
  type MedicineSummaryDto,
  type NearbyStoresRequest,
  type ServiceableStore,
  type ServiceableStoresResponseDto,
} from "@amicure/shared";
import { Inventory } from "../../inventory/model";
import { Medicine, type IMedicine } from "../../medicines/model";
import { MedicineService } from "../../medicines/service";
import { pharmacyService } from "../../pharmacies/service";
import { resolveRoutesWithMaps } from "../../../providers/maps";
import { evaluateDdi } from "./ddi.service";

/**
 * Customer catalog reads: medicine search/detail, serviceable stores and store-locked cart
 * validation.
 *
 * Two rules are enforced here rather than left to the caller:
 *  1. an exact stock count never leaves this module — only `StockBucket` values do;
 *  2. the store list carries no price at all, so ranking by price is not expressible from the
 *     response, and the response states `priceRankingUsed: false` as a checkable property.
 *
 * Contract: shared/src/v2/catalog.ts · shared/src/v2/commerce.ts
 */

// ─── Geo helpers ─────────────────────────────────────────────────────────────

const EARTH_RADIUS_METERS = 6_371_000;

/**
 * Delivery-ETA fallback. No route/ETA source is bound yet: the Maps provider
 * (`server/src/providers`) requires credentials that are unverified (blocker B3), so an
 * unconfigured provider throws rather than returning a fabricated ETA. This constant is a
 * transparent, documented stand-in — explicitly **not** a Guide-derived SLA.
 */
export const ETA_FALLBACK_METERS_PER_MINUTE = 250;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function haversineMeters(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
): number {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(from.lat)) * Math.cos(toRadians(to.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function fallbackEtaMinutes(distanceMeters: number): number {
  return Math.max(1, Math.ceil(distanceMeters / ETA_FALLBACK_METERS_PER_MINUTE));
}

// ─── Catalog ─────────────────────────────────────────────────────────────────

/** V1 stores MRP and price as decimal rupees; the V2 contract is integer paise. */
function paiseOrNull(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return toPaise(value);
}

/**
 * Describes the prescription gate without naming a drug schedule, so no clinical copy is
 * invented (blocker B1).
 */
const RX_PRESCRIPTION_NOTE =
  "This medicine requires a valid prescription. A pharmacist will review it before dispatch.";

function toMedicineSummaryDto(medicine: IMedicine): MedicineSummaryDto {
  return {
    id: medicine._id.toString(),
    name: medicine.name,
    genericName: medicine.genericName ?? null,
    manufacturer: medicine.manufacturer ?? null,
    packSize: medicine.packSize ?? null,
    composition: medicine.composition ?? [],
    mrpPaise: paiseOrNull(medicine.mrp),
    // "Best selling price across serviceable stores at request time" needs a location, which a
    // catalog query does not carry. `null` is the honest value; prices arrive with the
    // store-locked cart instead of being guessed from a global price.
    sellingPaise: null,
    rxRequired: medicine.rxRequired,
    ddiCovered: medicine.ddiCovered,
  };
}

export async function searchCatalog(query: CatalogSearchQuery): Promise<CatalogSearchResponseDto> {
  const result = await MedicineService.search({
    query: query.q,
    cursor: query.cursor,
    limit: query.limit,
    rxRequired: query.rxOnly ? true : undefined,
    status: "active",
  });

  return {
    data: result.items.map(toMedicineSummaryDto),
    meta: {
      nextCursor: result.nextCursor,
      hasMore: result.hasMore,
      total: result.total,
    },
  };
}

export async function getMedicineDetail(id: string): Promise<MedicineDetailDto> {
  const medicine = await MedicineService.getById(id);
  if (!medicine || medicine.status !== "active") {
    throw new PortalError("NOT_FOUND", "This medicine was not found.");
  }
  return {
    ...toMedicineSummaryDto(medicine),
    prescriptionNote: medicine.rxRequired ? RX_PRESCRIPTION_NOTE : null,
  };
}

// ─── Serviceable stores ──────────────────────────────────────────────────────

/**
 * Availability per store, keyed `storeId -> medicineId -> available`. The available figure is
 * internal only: callers reduce it to counts and buckets and never forward it.
 */
async function loadAvailability(
  storeIds: readonly string[],
  items: NearbyStoresRequest["items"],
): Promise<Map<string, Map<string, number>>> {
  const availability = new Map<string, Map<string, number>>();
  if (storeIds.length === 0 || items.length === 0) return availability;

  const records = await Inventory.find({
    pharmacyId: { $in: storeIds },
    medicineId: { $in: items.map((item) => item.medicineId) },
  }).lean();

  for (const record of records) {
    const storeKey = record.pharmacyId.toString();
    const perMedicine = availability.get(storeKey) ?? new Map<string, number>();
    perMedicine.set(
      record.medicineId.toString(),
      Math.max(0, record.stockQuantity - record.reservedQuantity),
    );
    availability.set(storeKey, perMedicine);
  }
  return availability;
}

export async function findServiceableStores(
  input: NearbyStoresRequest,
): Promise<ServiceableStoresResponseDto> {
  const pharmacies = await pharmacyService.findNearby(input.lng, input.lat, input.radiusMeters);

  const candidates = pharmacies.filter(
    (pharmacy) =>
      Array.isArray(pharmacy.location?.coordinates) && pharmacy.location.coordinates.length === 2,
  );

  const availability = await loadAvailability(
    candidates.map((pharmacy) => pharmacy._id.toString()),
    input.items,
  );

  const requestedCount = input.items.length;

  const routeMetrics = await resolveRoutesWithMaps(
    { lat: input.lat, lng: input.lng },
    candidates.map((pharmacy) => {
      const [storeLng, storeLat] = pharmacy.location.coordinates;
      return { lat: storeLat, lng: storeLng };
    }),
    "TWO_WHEELER",
  );

  const stores: ServiceableStore[] = candidates.map((pharmacy, index) => {
    const storeId = pharmacy._id.toString();
    const [storeLng, storeLat] = pharmacy.location.coordinates;
    const metric = routeMetrics[index] ?? null;
    const distanceMeters = metric
      ? metric.distanceMeters
      : Math.round(
          haversineMeters({ lat: input.lat, lng: input.lng }, { lat: storeLat, lng: storeLng }),
        );
    const etaMinutes = metric
      ? Math.max(1, Math.ceil(metric.durationSeconds / 60))
      : fallbackEtaMinutes(distanceMeters);
    const perMedicine = availability.get(storeId);
    const availableCount = input.items.filter(
      (item) => (perMedicine?.get(item.medicineId) ?? 0) >= item.quantity,
    ).length;

    return {
      storeId,
      name: pharmacy.name,
      distanceMeters,
      etaMinutes,
      canFulfilAll: availableCount === requestedCount,
      availableCount,
      requestedCount,
    };
  });

  return {
    stores: rankServiceableStores(stores),
    radiusMeters: input.radiusMeters,
    // Literal, published so "ranking never uses price" is observable rather than a comment.
    priceRankingUsed: false,
  };
}

// ─── Store-locked cart validation ────────────────────────────────────────────

/**
 * Deterministic version of the validated payload. It changes whenever a price, a stock bucket
 * or an issue changes, so a client holding an older version can detect that the cart went stale
 * while it was being reviewed (exit evidence: "stock change during checkout").
 */
function cartVersionFor(storeId: string, lines: readonly CartLineDto[]): number {
  const material = [
    storeId,
    ...lines.map(
      (line) =>
        `${line.medicineId}:${line.quantity}:${line.sellingPaise}:${line.stockBucket}:${line.issue}`,
    ),
  ].join("|");

  let hash = 0x811c9dc5;
  for (let index = 0; index < material.length; index += 1) {
    hash ^= material.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export async function validateCart(input: CartValidateRequest): Promise<CartValidateResponseDto> {
  const store = await pharmacyService.getPharmacyById(input.storeId);
  if (!store || store.status !== "active") {
    throw new PortalError("NOT_FOUND", "This store is not available.");
  }

  const medicineIds = input.items.map((item) => item.medicineId);
  // Retired medicines are loaded too, so the line can be named before it is reported unavailable.
  const medicines = await Medicine.find({ _id: { $in: medicineIds } }).lean();
  const medicineById = new Map(medicines.map((medicine) => [medicine._id.toString(), medicine]));

  const inventoryRecords = await Inventory.find({
    pharmacyId: input.storeId,
    medicineId: { $in: medicineIds },
  }).lean();
  const inventoryByMedicine = new Map(
    inventoryRecords.map((record) => [record.medicineId.toString(), record]),
  );

  const lines: CartLineDto[] = input.items.map((item) => {
    const medicine = medicineById.get(item.medicineId);
    const inventory = inventoryByMedicine.get(item.medicineId);

    if (!medicine || medicine.status !== "active") {
      // Either a stale client reference or a withdrawal since the cart was built. The line is
      // reported with an explicit issue so the UI can offer removal (exit evidence:
      // "missing-item choices") instead of silently dropping the item.
      return {
        medicineId: item.medicineId,
        name: medicine?.name ?? "Unavailable medicine",
        mrpPaise: paiseOrNull(medicine?.mrp),
        sellingPaise: 0,
        quantity: item.quantity,
        linePaise: 0,
        stockBucket: "OUT_OF_STOCK",
        issue: "UNAVAILABLE_AT_STORE",
        rxRequired: medicine?.rxRequired ?? false,
        ddiCovered: medicine?.ddiCovered ?? false,
      };
    }

    const available = inventory ? Math.max(0, inventory.stockQuantity - inventory.reservedQuantity) : 0;
    const sellingPaise = inventory ? toPaise(inventory.price) : 0;

    let issue: CartLineDto["issue"] = "NONE";
    if (!inventory) issue = "UNAVAILABLE_AT_STORE";
    else if (available <= 0) issue = "OUT_OF_STOCK";
    else if (available < item.quantity) issue = "INSUFFICIENT_STOCK";

    return {
      medicineId: item.medicineId,
      name: medicine.name,
      packSize: medicine.packSize,
      mrpPaise: paiseOrNull(medicine.mrp),
      sellingPaise,
      quantity: item.quantity,
      linePaise: sellingPaise * item.quantity,
      stockBucket: stockBucket(available),
      issue,
      rxRequired: medicine.rxRequired,
      ddiCovered: medicine.ddiCovered,
    };
  });

  const orderable = lines.every((line) => line.issue === "NONE");
  const requiresPrescription = lines.some((line) => line.rxRequired);

  // Fee policy is Guide-sourced (blocker B1), so fees stay at zero rather than being invented.
  // Totals are still server-computed and are the only ones the client may display.
  const itemsPaise = lines
    .filter((line) => line.issue === "NONE")
    .reduce((total, line) => total + line.linePaise, 0);

  const flags: string[] = [];
  if (!orderable) flags.push("HAS_UNAVAILABLE_ITEMS");
  if (requiresPrescription) flags.push("REQUIRES_PRESCRIPTION");

  // DDI is evaluated on every cart change, over the lines that can actually be ordered, so the
  // severity describes the basket being built rather than an unavailable line. Coverage is part
  // of the answer: with no licensed dataset bound (B2) the severity is `UNKNOWN`, never an
  // all-clear. Only the reduced shape the contract publishes leaves the module — the findings and
  // the dataset version stay server-side.
  const ddi = evaluateDdi(
    lines.filter((line) => line.issue === "NONE").map((line) => line.medicineId),
  );

  return {
    storeId: input.storeId,
    cartVersion: cartVersionFor(input.storeId, lines),
    lines,
    fees: {
      itemsPaise,
      deliveryFeePaise: 0,
      handlingFeePaise: 0,
      discountPaise: 0,
      payablePaise: itemsPaise,
    },
    orderable,
    requiresPrescription,
    ddi: {
      severity: ddi.severity,
      message: ddi.message,
      requiresPharmacistVerification: ddi.requiresPharmacistVerification,
    },
    flags,
  };
}
