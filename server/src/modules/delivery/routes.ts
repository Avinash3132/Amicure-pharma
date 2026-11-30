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
    const dateStr = (req.query.date as string) || new Date().toISOString().slice(0, 10);
    const pharmacyId = (req.query.pharmacyId as string) || "";
    const date = new Date(dateStr);

    // Seed slots for the date if they don't exist (for development convenience)
    if (process.env.NODE_ENV !== "production") {
      await DeliveryService.seedSlots(date);
    }

    const slots = await DeliveryService.getAvailableSlots(date);
    const todayStr = new Date().toISOString().slice(0, 10);
    const expressSlot =
      dateStr === todayStr
        ? {
            id: `express-${dateStr}`,
            type: "2-hour" as const,
            date: dateStr,
            label: "2-Hour Express",
            windowStart: `${dateStr}T00:00:00`,
            windowEnd: `${dateStr}T02:00:00`,
            displayTime: "Within 2 hours",
            capacity: 10,
            booked: 0,
            available: true,
            fee: 50,
          }
        : null;

    const scheduledSlots = slots.map((slot) => ({
      id: slot._id.toString(),
      type: "scheduled" as const,
      date: dateStr,
      label: `${slot.startTime} - ${slot.endTime}`,
      windowStart: `${dateStr}T${slot.startTime}:00`,
      windowEnd: `${dateStr}T${slot.endTime}:00`,
      displayTime: `${slot.startTime} - ${slot.endTime}`,
      capacity: slot.capacity,
      booked: slot.currentLoad,
      available: slot.isActive && slot.currentLoad < slot.capacity,
      reason: slot.currentLoad >= slot.capacity ? "Slot fully booked" : undefined,
      fee: 30,
    }));

    res.json({
      success: true,
      data: {
        pharmacyId,
        date: dateStr,
        expressSlot,
        scheduledSlots,
      },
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
