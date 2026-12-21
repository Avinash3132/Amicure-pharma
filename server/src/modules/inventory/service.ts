import type { ClientSession } from "mongoose";
import { Inventory, type IInventory } from "./model";
import { Medicine, type IMedicine } from "../medicines/model";

export interface InventoryApiItem {
  _id: string;
  pharmacyId: string;
  medicineId: string;
  medicine: {
    _id: string;
    name: string;
    genericName?: string;
    packSize?: string;
    mrp?: number;
    sellingPrice?: number;
    rxRequired: boolean;
    ddiCovered: boolean;
  };
  onHandQty: number;
  reservedQty: number;
  availableQty: number;
  price: number;
  lastVerifiedAt?: string;
  updatedAt: string;
}

export class InventoryService {
  async addOrUpdateInventory(data: Partial<IInventory>): Promise<IInventory> {
    const { pharmacyId, medicineId, ...rest } = data;
    return await Inventory.findOneAndUpdate(
      { pharmacyId, medicineId },
      { $set: rest },
      { upsert: true, new: true },
    );
  }

  async getInventory(pharmacyId: string): Promise<IInventory[]> {
    return await Inventory.find({ pharmacyId }).populate("medicineId");
  }

  async listInventory(options: {
    pharmacyId?: string;
    search?: string;
    status?: "all" | "in_stock" | "low_stock" | "out_of_stock";
  }): Promise<InventoryApiItem[]> {
    const records = await Inventory.find(
      options.pharmacyId ? { pharmacyId: options.pharmacyId } : {},
    )
      .sort({ updatedAt: -1 })
      .populate<{ medicineId: IMedicine | null }>("medicineId");
    const search = options.search?.trim().toLowerCase();

    return records
      .filter(
        (record): record is typeof record & { medicineId: IMedicine } =>
          record.medicineId !== null,
      )
      .map((record): InventoryApiItem => {
        const medicine = record.medicineId;
        const availableQty = record.stockQuantity - record.reservedQuantity;
        return {
          _id: record._id.toString(),
          pharmacyId: record.pharmacyId.toString(),
          medicineId: medicine._id.toString(),
          medicine: {
            _id: medicine._id.toString(),
            name: medicine.name,
            genericName: medicine.genericName,
            packSize: medicine.packSize,
            mrp: medicine.mrp,
            sellingPrice: medicine.sellingPrice,
            rxRequired: medicine.rxRequired,
            ddiCovered: medicine.ddiCovered,
          },
          onHandQty: record.stockQuantity,
          reservedQty: record.reservedQuantity,
          availableQty,
          price: record.price,
          lastVerifiedAt: record.lastVerifiedAt?.toISOString(),
          updatedAt: record.updatedAt.toISOString(),
        };
      })
      .filter((item) => {
        if (search) {
          const searchable =
            `${item.medicine.name} ${item.medicine.genericName ?? ""}`.toLowerCase();
          if (!searchable.includes(search)) return false;
        }
        if (options.status === "in_stock" && item.availableQty <= 5)
          return false;
        if (
          options.status === "low_stock" &&
          (item.availableQty === 0 || item.availableQty > 5)
        ) {
          return false;
        }
        if (options.status === "out_of_stock" && item.availableQty !== 0) {
          return false;
        }
        return true;
      });
  }

  async addInventoryItem(data: {
    pharmacyId: string;
    medicineId: string;
    onHandQty: number;
    price: number;
  }): Promise<IInventory> {
    this.validateInventoryInput(data.onHandQty, data.price);
    if (!(await Medicine.exists({ _id: data.medicineId, status: "active" }))) {
      throw Object.assign(new Error("Active medicine not found"), {
        status: 404,
        code: "MEDICINE_NOT_FOUND",
      });
    }

    const filter = {
      pharmacyId: data.pharmacyId,
      medicineId: data.medicineId,
      $expr: { $gte: [data.onHandQty, "$reservedQuantity"] },
    };
    const update = {
      $set: { stockQuantity: data.onHandQty, price: data.price },
    };
    const existing = await Inventory.findOne({
      pharmacyId: data.pharmacyId,
      medicineId: data.medicineId,
    });

    if (existing) {
      const updated = await Inventory.findOneAndUpdate(
        { _id: existing._id, $expr: filter.$expr },
        update,
        { new: true, runValidators: true },
      );
      if (!updated) {
        throw Object.assign(
          new Error("On-hand quantity cannot be lower than reserved stock"),
          { status: 409, code: "STOCK_BELOW_RESERVED" },
        );
      }
      return updated;
    }

    try {
      return await Inventory.create({
        pharmacyId: data.pharmacyId,
        medicineId: data.medicineId,
        stockQuantity: data.onHandQty,
        reservedQuantity: 0,
        price: data.price,
      });
    } catch (error) {
      if (
        typeof error !== "object" ||
        error === null ||
        !("code" in error) ||
        error.code !== 11000
      ) {
        throw error;
      }

      const updated = await Inventory.findOneAndUpdate(filter, update, {
        new: true,
        runValidators: true,
      });
      if (!updated) {
        throw Object.assign(
          new Error("On-hand quantity cannot be lower than reserved stock"),
          { status: 409, code: "STOCK_BELOW_RESERVED" },
        );
      }
      return updated;
    }
  }

  async updateInventoryItem(
    medicineId: string,
    data: { pharmacyId: string; onHandQty?: number; price?: number },
  ): Promise<IInventory | null> {
    if (data.onHandQty === undefined && data.price === undefined) {
      throw Object.assign(
        new Error("At least one inventory field is required"),
        {
          status: 400,
          code: "EMPTY_UPDATE",
        },
      );
    }
    if (
      data.onHandQty !== undefined &&
      (!Number.isSafeInteger(data.onHandQty) || data.onHandQty < 0)
    ) {
      throw Object.assign(new Error("Quantity must be a whole number"), {
        status: 400,
        code: "INVALID_QUANTITY",
      });
    }
    if (
      data.price !== undefined &&
      (!Number.isFinite(data.price) || data.price <= 0)
    ) {
      throw Object.assign(new Error("Price must be greater than zero"), {
        status: 400,
        code: "INVALID_PRICE",
      });
    }

    const $set: Record<string, number> = {};
    if (data.onHandQty !== undefined) $set.stockQuantity = data.onHandQty;
    if (data.price !== undefined) $set.price = data.price;

    const existing = await Inventory.findOne({
      medicineId,
      pharmacyId: data.pharmacyId,
    });
    if (!existing) return null;
    if (
      data.onHandQty !== undefined &&
      data.onHandQty < existing.reservedQuantity
    ) {
      throw Object.assign(
        new Error("On-hand quantity cannot be lower than reserved stock"),
        { status: 409, code: "STOCK_BELOW_RESERVED" },
      );
    }

    const updated = await Inventory.findOneAndUpdate(
      {
        medicineId,
        pharmacyId: data.pharmacyId,
        ...(data.onHandQty === undefined
          ? {}
          : { $expr: { $gte: [data.onHandQty, "$reservedQuantity"] } }),
      },
      { $set },
      { new: true, runValidators: true },
    );
    if (!updated && data.onHandQty !== undefined) {
      const stillExists = await Inventory.exists({
        medicineId,
        pharmacyId: data.pharmacyId,
      });
      if (stillExists) {
        throw Object.assign(
          new Error("On-hand quantity cannot be lower than reserved stock"),
          { status: 409, code: "STOCK_BELOW_RESERVED" },
        );
      }
    }
    return updated;
  }

  async verifyInventoryItem(
    medicineId: string,
    pharmacyId: string,
  ): Promise<IInventory | null> {
    return Inventory.findOneAndUpdate(
      { medicineId, pharmacyId },
      { $set: { lastVerifiedAt: new Date() } },
      { new: true },
    );
  }

  async updateStock(
    id: string,
    quantityChange: number,
    pharmacyId?: string,
  ): Promise<IInventory | null> {
    if (!Number.isSafeInteger(quantityChange)) {
      throw Object.assign(new Error("Quantity change must be a whole number"), {
        status: 400,
        code: "INVALID_QUANTITY",
      });
    }

    return await Inventory.findOneAndUpdate(
      {
        _id: id,
        ...(pharmacyId ? { pharmacyId } : {}),
        $expr: {
          $gte: [
            { $add: ["$stockQuantity", quantityChange] },
            "$reservedQuantity",
          ],
        },
      },
      { $inc: { stockQuantity: quantityChange } },
      { new: true },
    );
  }

  /**
   * Atomically reserve stock for an order.
   * Ensures that (stockQuantity - reservedQuantity) >= quantity.
   */
  async reserveStock(
    pharmacyId: string,
    medicineId: string,
    quantity: number,
  ): Promise<IInventory | null> {
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      throw Object.assign(
        new Error("Reservation quantity must be a positive whole number"),
        { status: 400, code: "INVALID_QUANTITY" },
      );
    }

    return await Inventory.findOneAndUpdate(
      {
        pharmacyId,
        medicineId,
        $expr: {
          $gte: [
            { $subtract: ["$stockQuantity", "$reservedQuantity"] },
            quantity,
          ],
        },
      },
      { $inc: { reservedQuantity: quantity } },
      { new: true },
    );
  }

  /**
   * Atomically release a reservation taken by `reserveStock`.
   *
   * The `reservedQuantity >= quantity` guard makes a double release impossible: the second
   * attempt matches no document instead of driving the counter negative. Returns null when
   * there was nothing to release, so the caller can tell "already released" from "released".
   */
  async releaseStock(
    pharmacyId: string,
    medicineId: string,
    quantity: number,
    session?: ClientSession,
  ): Promise<IInventory | null> {
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      throw Object.assign(
        new Error("Release quantity must be a positive whole number"),
        { status: 400, code: "INVALID_QUANTITY" },
      );
    }

    return await Inventory.findOneAndUpdate(
      { pharmacyId, medicineId, reservedQuantity: { $gte: quantity } },
      { $inc: { reservedQuantity: -quantity } },
      { new: true, session },
    );
  }

  /**
   * Atomically commit a reservation taken by `reserveStock` — the units leave the shelf.
   *
   * On packing, the pharmacy has physically dispensed the medicine, so it stops being stock and
   * stops being a promise: both counters move down by the same amount, keeping the invariant
   * `stockQuantity >= reservedQuantity` (FR-INV-04, "commit at PACKED").
   *
   * The `reservedQuantity >= quantity` guard makes a double commit impossible: a second attempt
   * matches no document instead of driving either counter negative, so a racing pack cannot take
   * the same units off the shelf twice.
   */
  async commitStock(
    pharmacyId: string,
    medicineId: string,
    quantity: number,
    session?: ClientSession,
  ): Promise<IInventory | null> {
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      throw Object.assign(
        new Error("Commit quantity must be a positive whole number"),
        { status: 400, code: "INVALID_QUANTITY" },
      );
    }

    return await Inventory.findOneAndUpdate(
      { pharmacyId, medicineId, reservedQuantity: { $gte: quantity } },
      { $inc: { stockQuantity: -quantity, reservedQuantity: -quantity } },
      { new: true, session },
    );
  }

  async deleteInventory(id: string, pharmacyId?: string): Promise<void> {
    const deleted = await Inventory.findOneAndDelete({
      _id: id,
      ...(pharmacyId ? { pharmacyId } : {}),
      reservedQuantity: 0,
    });
    if (deleted) return;

    if (
      await Inventory.exists({
        _id: id,
        ...(pharmacyId ? { pharmacyId } : {}),
      })
    ) {
      throw Object.assign(
        new Error("Inventory with reserved stock cannot be deleted"),
        { status: 409, code: "STOCK_RESERVED" },
      );
    }
  }

  private validateInventoryInput(onHandQty: number, price: number): void {
    if (!Number.isSafeInteger(onHandQty) || onHandQty < 0) {
      throw Object.assign(
        new Error("Quantity must be a non-negative whole number"),
        {
          status: 400,
          code: "INVALID_QUANTITY",
        },
      );
    }
    if (!Number.isFinite(price) || price <= 0) {
      throw Object.assign(new Error("Price must be greater than zero"), {
        status: 400,
        code: "INVALID_PRICE",
      });
    }
  }
}

export const inventoryService = new InventoryService();
