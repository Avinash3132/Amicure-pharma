import { Router, Request, Response } from "express";
import { OrderService } from "./service";
import { logger } from "../../utils/logger";
import { authenticate, requireRoles } from "../../middleware/auth";

const router = Router();

/**
 * POST /api/v1/orders
 * Create a new order
 */
router.post(
  "/",
  authenticate,
  requireRoles("customer"),
  async (req: Request, res: Response) => {
    try {
      const order = await OrderService.createOrder({
        ...req.body,
        userId: req.user!.userId,
      });

      res.status(201).json({
        success: true,
        data: order,
      });
    } catch (error: any) {
      logger.error("Error creating order:", error);
      res.status(400).json({
        success: false,
        message: error.message || "Failed to create order",
      });
    }
  },
);

router.get(
  "/mine",
  authenticate,
  requireRoles("customer"),
  async (req: Request, res: Response) => {
    try {
      const orders = await OrderService.getUserOrders(req.user!.userId);
      res.status(200).json({ success: true, data: orders });
    } catch (error) {
      logger.error("Error fetching customer orders:", error);
      res.status(500).json({
        success: false,
        message: "Failed to fetch orders",
      });
    }
  },
);

/**
 * GET /api/v1/orders/:id
 * Fetch order details
 */
router.get(
  "/:id",
  authenticate,
  requireRoles("customer", "admin"),
  async (req: Request, res: Response) => {
    try {
      const order = await OrderService.getOrderById(req.params.id);
      if (
        !order ||
        (req.user!.role !== "admin" &&
          order.userId.toString() !== req.user!.userId)
      ) {
        return res.status(404).json({
          success: false,
          message: "Order not found",
        });
      }

      res.json({
        success: true,
        data: order,
      });
    } catch (error) {
      logger.error("Error fetching order:", error);
      res.status(500).json({
        success: false,
        message: "Failed to fetch order",
      });
    }
  },
);

export default router;
