import { Router, Request, Response } from "express";
import {
  auditRecordsToCsv,
  fetchAuditRecordsForExport,
  queryAuditRecords,
  type AuditQuery,
} from "./service";
import { authenticate, requireRoles } from "../../middleware/auth";

/**
 * V1 audit routes (Phase 9 / V1-802).
 *
 * Admin-only, read-only. There is no write route here: the store is append-only and is written
 * exclusively by `recordAudit` from the service that owns each mutation.
 */

const router = Router();

router.use(authenticate, requireRoles("admin"));

function queryFrom(req: Request): AuditQuery {
  const raw = (name: string): string | undefined =>
    typeof req.query[name] === "string" ? (req.query[name] as string) : undefined;
  return {
    actorId: raw("actorId"),
    actorRole: raw("actorRole"),
    action: raw("action"),
    entityType: raw("entityType"),
    entityId: raw("entityId"),
    fromDate: raw("fromDate"),
    toDate: raw("toDate"),
    page: raw("page") ? Number(raw("page")) : undefined,
    limit: raw("limit") ? Number(raw("limit")) : undefined,
  };
}

/** GET /api/v1/audit — paginated audit viewer query. */
router.get("/", async (req: Request, res: Response, next) => {
  try {
    const page = await queryAuditRecords(queryFrom(req));
    res.status(200).json({ data: page.data, meta: page.meta });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/v1/audit/export
 * RFC-4180 CSV for statutory inspection. Sent as a download, not as JSON.
 */
router.get("/export", async (req: Request, res: Response, next) => {
  try {
    const rows = await fetchAuditRecordsForExport(queryFrom(req));
    const csv = auditRecordsToCsv(rows);
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="amicure-audit-${stamp}.csv"`,
    );
    res.status(200).send(csv);
  } catch (error) {
    next(error);
  }
});

export default router;
