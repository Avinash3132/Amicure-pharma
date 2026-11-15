import { Router } from "express";
import mongoose from "mongoose";
import { inventoryService } from "./service";
import {
  authenticate,
  requirePharmacyScope,
  requireRoles,
} from "../../middleware/auth";

const router = Router();

router.get(
  "/",
  authenticate,
  requireRoles("pharmacy_staff", "pharmacist", "admin"),
  requirePharmacyScope((req) =>
    req.user?.role === "admin"
      ? (req.query.pharmacyId as string | undefined)
      : req.user?.pharmacyId,
  ),
  async (req, res, next) => {
    try {
      const pharmacyId =
        req.user?.role === "admin"
          ? (req.query.pharmacyId as string | undefined)
          : req.user?.pharmacyId;
      const status = req.query.status;
      if (
        status !== undefined &&
        !["all", "in_stock", "low_stock", "out_of_stock"].includes(
          status as string,
        )
      ) {
        return res.status(400).json({ message: "Invalid inventory status" });
      }
      if (pharmacyId && !mongoose.isValidObjectId(pharmacyId)) {
        return res.status(400).json({ message: "Invalid pharmacy ID" });
      }

      const data = await inventoryService.listInventory({
        pharmacyId,
        search:
          typeof req.query.search === "string" ? req.query.search : undefined,
        status: status as
          "all" | "in_stock" | "low_stock" | "out_of_stock" | undefined,
      });
      res.json({
        data,
        meta: { total: data.length, pharmacyId: pharmacyId ?? null },
      });
    } catch (error) {
      next(error);
    }
  },
);

// CRUD: Add or update inventory
router.post(
  "/",
  authenticate,
  requireRoles("pharmacy_staff", "pharmacist", "admin"),
  requirePharmacyScope((req) =>
    req.user?.role === "admin" ? req.body?.pharmacyId : req.user?.pharmacyId,
  ),
  async (req, res, next) => {
    try {
      const { medicineId, onHandQty, price } = req.body ?? {};
      const pharmacyId =
        req.user?.role === "admin"
          ? req.body?.pharmacyId
          : req.user?.pharmacyId;
      if (
        !mongoose.isValidObjectId(pharmacyId) ||
        !mongoose.isValidObjectId(medicineId)
      ) {
        return res
          .status(400)
          .json({ message: "Valid pharmacy and medicine IDs are required" });
      }
      const inventory = await inventoryService.addInventoryItem({
        pharmacyId,
        medicineId,
        onHandQty,
        price,
      });
      res
        .status(201)
        .json({ data: inventory, message: "Inventory item saved" });
    } catch (error) {
      next(error);
    }
  },
);

router.patch(
  "/:medicineId",
  authenticate,
  requireRoles("pharmacy_staff", "pharmacist", "admin"),
  async (req, res, next) => {
    try {
      const pharmacyId =
        req.user?.role === "admin"
          ? (req.query.pharmacyId as string | undefined)
          : req.user?.pharmacyId;
      if (!mongoose.isValidObjectId(req.params.medicineId)) {
        return res.status(400).json({ message: "Invalid medicine ID" });
      }
      if (
        typeof pharmacyId !== "string" ||
        !mongoose.isValidObjectId(pharmacyId)
      ) {
        return res
          .status(400)
          .json({ message: "A valid pharmacy ID is required" });
      }
      const { onHandQty, price } = req.body ?? {};
      const inventory = await inventoryService.updateInventoryItem(
        req.params.medicineId,
        { pharmacyId, onHandQty, price },
      );
      if (!inventory) {
        return res.status(404).json({
          message:
            "Inventory item not found or stock cannot fall below reservations",
        });
      }
      res.json({ data: inventory, message: "Inventory item updated" });
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  "/:medicineId/verify",
  authenticate,
  requireRoles("pharmacy_staff", "pharmacist", "admin"),
  async (req, res, next) => {
    try {
      const pharmacyId =
        req.user?.role === "admin"
          ? (req.query.pharmacyId as string | undefined)
          : req.user?.pharmacyId;
      if (!mongoose.isValidObjectId(req.params.medicineId)) {
        return res.status(400).json({ message: "Invalid medicine ID" });
      }
      if (
        typeof pharmacyId !== "string" ||
        !mongoose.isValidObjectId(pharmacyId)
      ) {
        return res
          .status(400)
          .json({ message: "A valid pharmacy ID is required" });
      }
      const inventory = await inventoryService.verifyInventoryItem(
        req.params.medicineId,
        pharmacyId,
      );
      if (!inventory) {
        return res.status(404).json({ message: "Inventory item not found" });
      }
      res.json({ data: inventory, message: "Inventory verified" });
    } catch (error) {
      next(error);
    }
  },
);

// CRUD: Get pharmacy inventory
router.get(
  "/pharmacy/:pharmacyId",
  authenticate,
  requireRoles("pharmacy_staff", "admin"),
  requirePharmacyScope((req) => req.params.pharmacyId),
  async (req, res, next) => {
    try {
      const inventory = await inventoryService.getInventory(
        req.params.pharmacyId,
      );
      res.json(inventory);
    } catch (error) {
      next(error);
    }
  },
);

// CRUD: Update stock
router.patch(
  "/:id/stock",
  authenticate,
  requireRoles("pharmacy_staff", "admin"),
  requirePharmacyScope((req) => req.user?.pharmacyId),
  async (req, res, next) => {
    try {
      const { quantityChange } = req.body;
      const inventory = await inventoryService.updateStock(
        req.params.id,
        quantityChange,
        req.user?.role === "admin" ? undefined : req.user?.pharmacyId,
      );
      if (!inventory) {
        return res
          .status(404)
          .json({ message: "Inventory item not found or unavailable" });
      }
      res.json(inventory);
    } catch (error) {
      next(error);
    }
  },
);

// Atomic reserve
router.post(
  "/reserve",
  authenticate,
  requireRoles("admin"),
  async (req, res, next) => {
    try {
      const { pharmacyId, medicineId, quantity } = req.body;
      const inventory = await inventoryService.reserveStock(
        pharmacyId,
        medicineId,
        quantity,
      );
      if (!inventory) {
        return res
          .status(400)
          .json({ message: "Insufficient stock or inventory not found" });
      }
      res.json(inventory);
    } catch (error) {
      next(error);
    }
  },
);

// CRUD: Delete
router.delete(
  "/:id",
  authenticate,
  requireRoles("pharmacy_staff", "admin"),
  requirePharmacyScope((req) => req.user?.pharmacyId),
  async (req, res, next) => {
    try {
      await inventoryService.deleteInventory(
        req.params.id,
        req.user?.role === "admin" ? undefined : req.user?.pharmacyId,
      );
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  },
);

export default router;
