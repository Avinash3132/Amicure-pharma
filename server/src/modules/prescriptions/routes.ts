import { Router, type Request, type Response, type NextFunction } from "express";
import multer from "multer";
import { MAX_PRESCRIPTION_BYTES } from "@amicure/shared";
import { PrescriptionService } from "./service";
import { authenticate, requireRoles } from "../../middleware/auth";

/**
 * V1 prescription routes (V1-501 / V1-503 / V1-504).
 *
 * These are the endpoints `client/src/api/prescriptions.ts` already calls. Upload is the
 * customer's; the queue and the review decision are the pharmacist console's. The document
 * bytes never leave the private store: the API returns a short-lived signed URL, not the file.
 */

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PRESCRIPTION_BYTES },
});

function requestId(req: Request): string {
  return String(req.headers["x-request-id"] ?? "unknown");
}

/** Multipart parse that maps a multer failure to the V1 validation error shape. */
function singleDocument(req: Request, res: Response, next: NextFunction): void {
  upload.single("prescription")(req, res, (error: unknown) => {
    if (error) {
      next(
        Object.assign(new Error("The prescription upload was rejected."), {
          status: 400,
          code: "VALIDATION_ERROR",
          details: { path: "prescription" },
        }),
      );
      return;
    }
    next();
  });
}

/** POST /api/v1/prescriptions/upload?orderId= — customer uploads a prescription document. */
router.post(
  "/upload",
  authenticate,
  requireRoles("customer"),
  singleDocument,
  async (req: Request, res: Response, next) => {
    try {
      const file = (req as Request & { file?: Express.Multer.File }).file;
      if (!file) {
        res.status(400).json({
          error: {
            code: "VALIDATION_ERROR",
            message: "A prescription file is required.",
            details: { path: "prescription" },
          },
        });
        return;
      }
      const orderId = typeof req.query.orderId === "string" ? req.query.orderId : undefined;
      const result = await PrescriptionService.upload(
        req.user!.userId,
        {
          ...(orderId ? { orderId } : {}),
          buffer: file.buffer,
          fileName: file.originalname || "prescription",
          declaredMimeType: file.mimetype,
        },
        requestId(req),
      );
      res.status(201).json({ data: result });
    } catch (error) {
      next(error);
    }
  },
);

/** GET /api/v1/prescriptions/queue — active pharmacist review queue. */
router.get(
  "/queue",
  authenticate,
  requireRoles("pharmacist", "pharmacy_staff", "admin"),
  async (req: Request, res: Response, next) => {
    try {
      const limit = req.query.limit ? Number(req.query.limit) : undefined;
      res.status(200).json({ data: await PrescriptionService.queue(limit) });
    } catch (error) {
      next(error);
    }
  },
);

/** GET /api/v1/prescriptions/:id — open one prescription for review (claims it). */
router.get(
  "/:id",
  authenticate,
  requireRoles("customer", "pharmacist", "pharmacy_staff", "admin"),
  async (req: Request, res: Response, next) => {
    try {
      const review = await PrescriptionService.getForReview(req.params.id, {
        userId: req.user!.userId,
        role: req.user!.role,
      });
      res.status(200).json({ data: review });
    } catch (error) {
      next(error);
    }
  },
);

/** PATCH /api/v1/prescriptions/:id/review?action=approve|reject — pharmacist decision. */
router.patch(
  "/:id/review",
  authenticate,
  requireRoles("pharmacist", "pharmacy_staff", "admin"),
  async (req: Request, res: Response, next) => {
    try {
      const action = req.query.action === "reject" ? "reject" : "approve";
      const outcome = await PrescriptionService.review(
        req.params.id,
        { userId: req.user!.userId, role: req.user!.role },
        {
          action,
          ...(typeof req.body?.reasonCode === "string" ? { reasonCode: req.body.reasonCode } : {}),
          ...(typeof req.body?.note === "string" ? { note: req.body.note } : {}),
        },
        requestId(req),
      );
      res.status(200).json({ data: outcome });
    } catch (error) {
      next(error);
    }
  },
);

export default router;
