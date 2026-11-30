import { Router, Request, Response } from "express";
import { notificationTemplates } from "./templates";
import { queryNotificationLogs } from "./service";
import { authenticate, requireRoles } from "../../middleware/auth";

/**
 * V1 notification routes (Phase 9 / V1-804).
 *
 * Admin-only and read-only: this exposes the statutory template catalog and the delivery ledger.
 * Sending is a backend concern (`sendNotification`), never an HTTP surface.
 */

const router = Router();

router.use(authenticate, requireRoles("admin"));

/** GET /api/v1/notifications/templates — DLT and WhatsApp template catalog. */
router.get("/templates", (_req: Request, res: Response) => {
  res.status(200).json({ data: notificationTemplates() });
});

/** GET /api/v1/notifications/logs — paginated delivery ledger. */
router.get("/logs", async (req: Request, res: Response, next) => {
  try {
    const page = await queryNotificationLogs({
      channel: typeof req.query.channel === "string" ? req.query.channel : undefined,
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      page: req.query.page ? Number(req.query.page) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    });
    res.status(200).json({ data: page.data, meta: page.meta });
  } catch (error) {
    next(error);
  }
});

export default router;
