import { Router, Request, Response } from "express";
import { AdminService } from "./service";
import { authenticate, requireRoles } from "../../middleware/auth";

/**
 * V1 admin console routes (Phase 9 / V1-801).
 *
 * Admin-only. Responses use the client's `{ data, meta }` envelope
 * (`client/src/api/admin.ts`); errors fall through to the V1 error terminal.
 */

const router = Router();

router.use(authenticate, requireRoles("admin"));

/** GET /api/v1/admin/kpis — platform health metrics. */
router.get("/kpis", async (_req: Request, res: Response, next) => {
  try {
    res.status(200).json({ data: await AdminService.getKpis() });
  } catch (error) {
    next(error);
  }
});

/** GET /api/v1/admin/orders — paginated order list with exception filters. */
router.get("/orders", async (req: Request, res: Response, next) => {
  try {
    const page = await AdminService.listOrders({
      exceptionType: typeof req.query.exceptionType === "string" ? req.query.exceptionType : undefined,
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      pharmacyId: typeof req.query.pharmacyId === "string" ? req.query.pharmacyId : undefined,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      page: req.query.page ? Number(req.query.page) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    });
    res.status(200).json({ data: page.data, meta: page.meta });
  } catch (error) {
    next(error);
  }
});

/** GET /api/v1/admin/orders/:id — full inspection detail. */
router.get("/orders/:id", async (req: Request, res: Response, next) => {
  try {
    const detail = await AdminService.getOrderDetail(req.params.id);
    if (!detail) {
      res
        .status(404)
        .json({ error: { code: "ORDER_NOT_FOUND", message: "Order not found.", details: {} } });
      return;
    }
    res.status(200).json({ data: detail });
  } catch (error) {
    next(error);
  }
});

/** POST /api/v1/admin/orders/:id/resolve — administrative remediation. */
router.post("/orders/:id/resolve", async (req: Request, res: Response, next) => {
  try {
    const outcome = await AdminService.resolveException(req.params.id, req.user!, {
      action: req.body?.action,
      notes: req.body?.notes,
    });
    res.status(200).json({ data: outcome, message: `Exception resolved: ${outcome.result}.` });
  } catch (error) {
    next(error);
  }
});

export default router;
