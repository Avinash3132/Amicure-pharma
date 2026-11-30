import { Router, Request, Response } from "express";
import {
  OrderService,
  type OrderActor,
} from "./service";
import { recordAudit } from "../audit/service";
import { hashRequest, readIdempotencyKey, withIdempotency } from "../idempotency/service";
import { authenticate, requireRoles } from "../../middleware/auth";

/**
 * V1 order routes (Phase 8/9).
 *
 * These are the endpoints `client/src/pages/{CheckoutPage,OrdersPage,ConsoleOrdersPage}.tsx`
 * and `client/src/components/RerouteSheetModal.tsx` already call. Responses use the client's
 * `{ data }` envelope; errors fall through to the V1 `{ error: { code, message, details } }`
 * terminal in `middleware/error-handler.ts`.
 */

const router = Router();

function actor(req: Request): OrderActor {
  return {
    userId: req.user!.userId,
    role: req.user!.role,
    ...(req.user!.pharmacyId ? { pharmacyId: req.user!.pharmacyId } : {}),
  };
}

function requestId(req: Request): string {
  return String(req.headers["x-request-id"] ?? "unknown");
}

/**
 * POST /api/v1/orders
 * Create an order: validates lines, reserves stock atomically, then persists.
 */
router.post(
  "/",
  authenticate,
  requireRoles("customer"),
  async (req: Request, res: Response, next) => {
    try {
      const key = readIdempotencyKey(req);
      const outcome = await withIdempotency(
        {
          actorId: req.user!.userId,
          resource: "order",
          key,
          requestHash: hashRequest(req.body),
        },
        async () => {
          const order = await OrderService.createOrder({
            ...req.body,
            userId: req.user!.userId,
          });
          await recordAudit({
            portal: "customer",
            actorId: req.user!.userId,
            actorRole: "customer",
            action: "order.created",
            resource: "order",
            resourceId: order._id.toString(),
            correlationId: requestId(req),
            meta: { pharmacyId: String(order.pharmacyId), total: order.total },
          });
          return {
            statusCode: 201,
            body: { data: { order: await OrderService.toOrderDto(order) } },
          };
        },
      );

      res.status(outcome.statusCode).json(outcome.body);
    } catch (error) {
      next(error);
    }
  },
);

/**
 * GET /api/v1/orders
 * Role-scoped order list: customer owns, staff see their pharmacy, admin sees all.
 */
router.get(
  "/",
  authenticate,
  requireRoles("customer", "pharmacy_staff", "pharmacist", "admin"),
  async (req: Request, res: Response, next) => {
    try {
      const orders = await OrderService.listOrders(actor(req), {
        status: typeof req.query.status === "string" ? req.query.status : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      const data = await Promise.all(orders.map((order) => OrderService.toOrderDto(order)));
      res.status(200).json({ data });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * GET /api/v1/orders/:id
 * Owner-scoped order detail.
 */
router.get(
  "/:id",
  authenticate,
  requireRoles("customer", "pharmacy_staff", "pharmacist", "admin"),
  async (req: Request, res: Response, next) => {
    try {
      const order = await OrderService.getOrderForActor(req.params.id, actor(req));
      if (!order) {
        res.status(404).json({ error: { code: "ORDER_NOT_FOUND", message: "Order not found.", details: {} } });
        return;
      }
      res.status(200).json({ data: await OrderService.toOrderDto(order) });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * POST /api/v1/orders/:id/cancel
 * Cancel an order (customer or admin) and release/refund.
 */
router.post(
  "/:id/cancel",
  authenticate,
  requireRoles("customer", "admin"),
  async (req: Request, res: Response, next) => {
    try {
      const order = await OrderService.cancelOrder(
        req.params.id,
        actor(req),
        typeof req.body?.reason === "string" ? req.body.reason : undefined,
      );
      res.status(200).json({ data: { order: await OrderService.toOrderDto(order) } });
    } catch (error) {
      next(error);
    }
  },
);

/** Pharmacy console lifecycle transitions with optimistic locking. */
for (const action of ["accept", "reject", "pack", "dispatch", "deliver"] as const) {
  router.post(
    `/:id/${action}`,
    authenticate,
    requireRoles("pharmacy_staff", "pharmacist", "admin"),
    async (req: Request, res: Response, next) => {
      try {
        const order = await OrderService.applyConsoleTransition(req.params.id, actor(req), action, {
          version: typeof req.body?.version === "number" ? req.body.version : undefined,
          reason: typeof req.body?.reason === "string" ? req.body.reason : undefined,
          codCollected: req.body?.codCollected === true,
        });
        res.status(200).json({ data: { order: await OrderService.toOrderDto(order) } });
      } catch (error) {
        next(error);
      }
    },
  );
}

/**
 * GET /api/v1/orders/:id/reroute-options
 * Candidate alternate pharmacies ranked by full stock match then lowest total.
 */
router.get(
  "/:id/reroute-options",
  authenticate,
  requireRoles("customer", "admin"),
  async (req: Request, res: Response, next) => {
    try {
      const result = await OrderService.rerouteOptions(req.params.id, actor(req));
      res.status(200).json({
        data: {
          order: await OrderService.toOrderDto(result.order),
          currentPharmacy: result.currentPharmacy,
          options: result.options,
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * POST /api/v1/orders/:id/reroute
 * Confirm a re-route under an optimistic lock; transfers the stock reservation.
 */
router.post(
  "/:id/reroute",
  authenticate,
  requireRoles("customer", "admin"),
  async (req: Request, res: Response, next) => {
    try {
      const order = await OrderService.reroute(req.params.id, actor(req), {
        targetPharmacyId: req.body?.targetPharmacyId,
        version: req.body?.version,
      });
      await recordAudit({
        portal: "customer",
        actorId: req.user!.userId,
        actorRole: req.user!.role,
        action: "order.reroute_confirmed",
        resource: "order",
        resourceId: order._id.toString(),
        correlationId: requestId(req),
        meta: { targetPharmacyId: req.body?.targetPharmacyId },
      });
      res
        .status(200)
        .json({ data: { order: await OrderService.toOrderDto(order) }, message: "Order re-routed." });
    } catch (error) {
      next(error);
    }
  },
);

export default router;
