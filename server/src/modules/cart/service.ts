import mongoose from "mongoose";
import { DDI_COPY, requiresPharmacistVerification, type DdiSeverity } from "@amicure/shared";
import { Medicine } from "../medicines/model";
import { Inventory } from "../inventory/model";
import { Pharmacy } from "../pharmacies/model";
import { getDdiDataset } from "../v2/customer/ddi.dataset";
import { evaluateDdi } from "../v2/customer/ddi.service";

/**
 * V1 cart validation (Phase 5 / V1-401, documented as `POST /api/v1/cart/validate` in
 * `docs/API.md` §7).
 *
 * The client (`client/src/store/cart.store.ts`) treats this endpoint as the single source of
 * truth before checkout, so the response is assembled from live data only: the active catalogue
 * for Rx/coverage flags, the pharmacy's own inventory row for price and availability, and the
 * bound DDI dataset for interactions. Nothing is trusted from the request except the pharmacy id
 * and the `(medicineId, quantity)` lines.
 *
 * Two deliberate constraints, both inherited rather than invented here:
 *  - Availability is `stockQuantity - reservedQuantity`, the same invariant `InventoryService`
 *    reserves against, so a line that validates here is one `reserveStock` can still take.
 *  - The delivery fee is zero. The fee policy is unresolved (blocker B1); `OrderService
 *    .createOrder` charges zero for the same reason. Keeping both at zero means the cart total a
 *    customer is shown always equals the total the order is created with.
 */

/** Resolves a `DdiSeverity` into the lowercase vocabulary the V1 client renders. */
function toClientSeverity(severity: DdiSeverity): "mild" | "moderate" | "severe" {
  if (severity === "SEVERE") return "severe";
  if (severity === "MODERATE") return "moderate";
  // `MINOR` is the only remaining dataset severity; anything else would be an unlabelled pair.
  return "mild";
}

export interface CartValidateInput {
  pharmacyId: string;
  items: Array<{ medicineId: string; quantity: number }>;
}

export interface CartValidationItem {
  medicineId: string;
  name: string;
  genericName?: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  availableQty: number;
  inStock: boolean;
  rxRequired: boolean;
  ddiCovered: boolean;
}

export interface CartValidationResult {
  valid: boolean;
  pharmacy: { _id: string; name: string; pinCode: string; serviceable: boolean };
  items: CartValidationItem[];
  pricing: { subtotal: number; deliveryFee: number; total: number };
  ddi: {
    hasInteractions: boolean;
    hasSevere: boolean;
    interactions: Array<{
      medicineA: string;
      medicineB: string;
      medicineAName?: string;
      medicineBName?: string;
      severity: "mild" | "moderate" | "severe";
      note?: string;
    }>;
    uncoveredMedicines: Array<{ medicineId: string; name: string }>;
    unknownMedicines: string[];
    requiresPharmacistReview: boolean;
    disclaimer: string;
  };
  stockConflicts: Array<{
    medicineId: string;
    name: string;
    requestedQty: number;
    availableQty: number;
  }>;
  hasRx: boolean;
}

function fail(
  status: number,
  code: string,
  message: string,
  details: unknown = {},
): Error & { status: number; code: string; details: unknown } {
  return Object.assign(new Error(message), { status, code, details });
}

export class CartService {
  async validate(input: CartValidateInput): Promise<CartValidationResult> {
    if (typeof input?.pharmacyId !== "string" || !mongoose.isValidObjectId(input.pharmacyId)) {
      throw fail(400, "VALIDATION_ERROR", "A valid pharmacyId is required.");
    }
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw fail(400, "VALIDATION_ERROR", "Cart cannot be empty.");
    }
    for (const line of input.items) {
      if (typeof line?.medicineId !== "string" || !mongoose.isValidObjectId(line.medicineId)) {
        throw fail(400, "VALIDATION_ERROR", "Every cart line needs a valid medicineId.");
      }
      if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) {
        throw fail(400, "VALIDATION_ERROR", "Every cart line needs a positive whole quantity.");
      }
    }

    const pharmacy = await Pharmacy.findById(input.pharmacyId).select(
      "_id name address.zipCode status",
    );
    if (!pharmacy) {
      throw fail(404, "PHARMACY_NOT_FOUND", "The selected pharmacy was not found.");
    }

    const medicineIds = input.items.map((line) => line.medicineId);
    const [medicines, inventoryRows] = await Promise.all([
      Medicine.find({ _id: { $in: medicineIds }, status: "active" }),
      Inventory.find({ pharmacyId: pharmacy._id, medicineId: { $in: medicineIds } }),
    ]);

    const medicineById = new Map(medicines.map((medicine) => [medicine._id.toString(), medicine]));
    const inventoryByMedicineId = new Map(
      inventoryRows.map((row) => [row.medicineId.toString(), row]),
    );

    const items: CartValidationItem[] = [];
    const stockConflicts: CartValidationResult["stockConflicts"] = [];
    const unknownMedicines: string[] = [];
    let subtotal = 0;
    let hasRx = false;

    for (const line of input.items) {
      const medicine = medicineById.get(line.medicineId);
      const inventory = inventoryByMedicineId.get(line.medicineId);

      // A medicine that is absent or retired is not part of the active catalogue; a line for it
      // can never be fulfilled, so it is reported as unknown rather than priced at zero.
      if (!medicine) {
        unknownMedicines.push(line.medicineId);
        continue;
      }

      const availableQty = inventory
        ? Math.max(0, inventory.stockQuantity - inventory.reservedQuantity)
        : 0;
      const unitPrice = inventory ? inventory.price : 0;
      const totalPrice = Math.round(unitPrice * line.quantity * 100) / 100;
      const inStock = availableQty >= line.quantity;

      if (!inStock) {
        stockConflicts.push({
          medicineId: line.medicineId,
          name: medicine.name,
          requestedQty: line.quantity,
          availableQty,
        });
      }

      if (medicine.rxRequired) hasRx = true;
      subtotal += totalPrice;

      items.push({
        medicineId: line.medicineId,
        name: medicine.name,
        ...(medicine.genericName ? { genericName: medicine.genericName } : {}),
        quantity: line.quantity,
        unitPrice,
        totalPrice,
        availableQty,
        inStock,
        rxRequired: Boolean(medicine.rxRequired),
        // Filled in below from the dataset actually used for evaluation, so "covered" is never
        // read off a stale catalogue flag.
        ddiCovered: false,
      });
    }

    subtotal = Math.round(subtotal * 100) / 100;
    const deliveryFee = 0;
    const total = Math.round((subtotal + deliveryFee) * 100) / 100;

    // DDI is evaluated over the medicines that actually exist in the catalogue. `evaluateDdi`
    // returns both the findings and the coverage verdict, and its cache key includes the dataset
    // version, so a dataset change cannot leave a stale verdict behind. Coverage is read off the
    // same bound dataset the evaluation used, never off the catalogue's own `ddiCovered` flag.
    const resolvedIds = items.map((item) => item.medicineId);
    // Coverage matters even for a single line (a lone medicine can sit outside the dataset), so
    // evaluation runs whenever at least one catalogue medicine resolved.
    const ddiResult = resolvedIds.length > 0 ? evaluateDdi(resolvedIds) : null;
    const coveredIds = getDdiDataset().coveredMedicineIds;

    const uncoveredMedicines = items
      .filter((item) => !coveredIds.has(item.medicineId))
      .map((item) => ({ medicineId: item.medicineId, name: item.name }));

    for (const item of items) {
      item.ddiCovered = coveredIds.has(item.medicineId);
    }

    const severity = ddiResult?.severity ?? "NONE";
    const disclaimer = DDI_COPY[severity];

    return {
      valid: unknownMedicines.length === 0 && stockConflicts.length === 0,
      pharmacy: {
        _id: pharmacy._id.toString(),
        name: pharmacy.name,
        pinCode: pharmacy.address?.zipCode ?? "",
        serviceable: pharmacy.status === "active",
      },
      items,
      pricing: { subtotal, deliveryFee, total },
      ddi: {
        hasInteractions: (ddiResult?.findings.length ?? 0) > 0,
        hasSevere: (ddiResult?.findings ?? []).some((finding) => finding.severity === "SEVERE"),
        interactions: (ddiResult?.findings ?? []).map((finding) => ({
          medicineA: finding.medicineAId,
          medicineB: finding.medicineBId,
          medicineAName: medicineById.get(finding.medicineAId)?.name,
          medicineBName: medicineById.get(finding.medicineBId)?.name,
          severity: toClientSeverity(finding.severity),
          note: finding.summary,
        })),
        uncoveredMedicines,
        unknownMedicines,
        requiresPharmacistReview: requiresPharmacistVerification(severity),
        disclaimer,
      },
      stockConflicts,
      hasRx,
    };
  }
}

export const cartService = new CartService();
