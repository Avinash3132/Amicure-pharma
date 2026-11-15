import { Router } from "express";
import { MedicineService } from "./service";
import {
  MedicineSchema,
  MedicineSearchSchema,
  MedicineImportSchema,
  MongoIdSchema,
} from "@amicure/shared";
import { authenticate, requireRoles } from "../../middleware/auth";

const router = Router();

/**
 * GET /api/v1/medicines
 * Search medicines with cursor pagination
 */
router.get("/", async (req, res, next) => {
  try {
    const params = MedicineSearchSchema.parse(req.query);
    const result = await MedicineService.search({
      query: params.q,
      cursor: params.cursor,
      limit: params.limit,
      rxRequired: params.rxRequired,
      status: params.status,
    });
    res.status(200).json({
      data: result.items,
      meta: {
        nextCursor: result.nextCursor,
        hasMore: result.hasMore,
        total: result.total,
      },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/v1/medicines/:id
 * Get medicine detail
 */
router.get("/:id", async (req, res, next) => {
  try {
    const id = MongoIdSchema.parse(req.params.id);
    const medicine = await MedicineService.getById(id);
    if (!medicine) {
      return res.status(404).json({
        code: "NOT_FOUND",
        message: "Medicine not found",
      });
    }
    res.status(200).json({ data: medicine });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/v1/medicines
 * Create a new medicine
 */
router.post(
  "/",
  authenticate,
  requireRoles("admin"),
  async (req, res, next) => {
    try {
      const data = MedicineSchema.parse(req.body);
      const medicine = await MedicineService.create(data);
      res.status(201).json(medicine);
    } catch (error) {
      next(error);
    }
  },
);

/**
 * POST /api/v1/medicines/import
 * Bulk import medicines
 */
router.post(
  "/import",
  authenticate,
  requireRoles("admin"),
  async (req, res, next) => {
    try {
      const items = MedicineImportSchema.parse(req.body);
      const result = await MedicineService.import(items);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  },
);

export default router;
