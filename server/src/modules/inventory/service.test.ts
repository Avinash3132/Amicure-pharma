import { beforeEach, describe, expect, it, vi } from "vitest";
import { Inventory } from "./model";
import { InventoryService } from "./service";

vi.mock("./model", () => ({
  Inventory: {
    exists: vi.fn(),
    findOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
    findOneAndDelete: vi.fn(),
  },
}));

describe("InventoryService.updateInventoryItem", () => {
  const service = new InventoryService();

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("rejects on-hand quantities below existing reservations", async () => {
    vi.mocked(Inventory.findOne).mockReturnValue(
      Promise.resolve({ reservedQuantity: 4 }) as never,
    );

    await expect(
      service.updateInventoryItem("medicine-id", {
        pharmacyId: "pharmacy-id",
        onHandQty: 3,
      }),
    ).rejects.toMatchObject({ status: 409, code: "STOCK_BELOW_RESERVED" });
    expect(Inventory.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("keeps the reservation invariant in the atomic update filter", async () => {
    const updatedRecord = { stockQuantity: 5, reservedQuantity: 3 };
    vi.mocked(Inventory.findOne).mockReturnValue(
      Promise.resolve({ reservedQuantity: 3 }) as never,
    );
    vi.mocked(Inventory.findOneAndUpdate).mockReturnValue(
      Promise.resolve(updatedRecord) as never,
    );

    await expect(
      service.updateInventoryItem("medicine-id", {
        pharmacyId: "pharmacy-id",
        onHandQty: 5,
      }),
    ).resolves.toBe(updatedRecord);
    expect(Inventory.findOneAndUpdate).toHaveBeenCalledWith(
      {
        medicineId: "medicine-id",
        pharmacyId: "pharmacy-id",
        $expr: { $gte: [5, "$reservedQuantity"] },
      },
      { $set: { stockQuantity: 5 } },
      { new: true, runValidators: true },
    );
  });

  it("rejects negative on-hand quantities before querying inventory", async () => {
    await expect(
      service.updateInventoryItem("medicine-id", {
        pharmacyId: "pharmacy-id",
        onHandQty: -1,
      }),
    ).rejects.toMatchObject({ status: 400, code: "INVALID_QUANTITY" });
    expect(Inventory.findOne).not.toHaveBeenCalled();
  });

  it("releases a reservation with a guard that makes a double release a no-op", async () => {
    vi.mocked(Inventory.findOneAndUpdate).mockResolvedValue({ reservedQuantity: 2 } as never);

    await service.releaseStock("pharmacy-id", "medicine-id", 3);

    expect(Inventory.findOneAndUpdate).toHaveBeenCalledWith(
      { pharmacyId: "pharmacy-id", medicineId: "medicine-id", reservedQuantity: { $gte: 3 } },
      { $inc: { reservedQuantity: -3 } },
      { new: true },
    );
  });

  it("reports nothing released when the guard finds no matching reservation", async () => {
    vi.mocked(Inventory.findOneAndUpdate).mockResolvedValue(null);

    expect(await service.releaseStock("pharmacy-id", "medicine-id", 1)).toBeNull();
  });

  it("rejects a non-positive release before touching the database", async () => {
    await expect(
      service.releaseStock("pharmacy-id", "medicine-id", 0),
    ).rejects.toMatchObject({ status: 400, code: "INVALID_QUANTITY" });
    expect(Inventory.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("does not delete inventory while any stock is reserved", async () => {
    vi.mocked(Inventory.findOneAndDelete).mockReturnValue(
      Promise.resolve(null) as never,
    );
    vi.mocked(Inventory.exists).mockReturnValue(
      Promise.resolve({ _id: "inventory-id" }) as never,
    );

    await expect(
      service.deleteInventory("inventory-id", "pharmacy-id"),
    ).rejects.toMatchObject({ status: 409, code: "STOCK_RESERVED" });
    expect(Inventory.findOneAndDelete).toHaveBeenCalledWith({
      _id: "inventory-id",
      pharmacyId: "pharmacy-id",
      reservedQuantity: 0,
    });
  });
});
