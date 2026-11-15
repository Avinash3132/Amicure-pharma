import { Router, Request, Response } from "express";
import { DeliveryService } from "./service";
import { logger } from "../../utils/logger";

const router = Router();

/**
 * GET /api/v1/delivery/slots
 * Fetch available delivery slots for a given date (defaults to today)
 */
router.get("/slots", async (req: Request, res: Response) => {
  try {
    const dateStr = req.query.date as string;
    const date = dateStr ? new Date(dateStr) : new Date();

    // Seed slots for the date if they don't exist (for development convenience)
    if (process.env.NODE_ENV !== "production") {
      await DeliveryService.seedSlots(date);
    }

    const slots = await DeliveryService.getAvailableSlots(date);
    res.json({
      success: true,
      data: slots,
    });
  } catch (error) {
    logger.error("Error fetching delivery slots:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch delivery slots",
    });
  }
});

export default router;
