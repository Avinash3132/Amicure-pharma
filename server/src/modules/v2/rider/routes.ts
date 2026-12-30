import {COMMUNITY_V4} from "@amicure/shared";
import {isV4CommunityEnabled} from "./v4-tasks.service";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { CUSTOMER_REFRESH_COOKIE_OPTIONS, PortalError } from "@amicure/shared";
import { authenticatePortal } from "../../../middleware/portal-auth";
import {
  getRiderProfile,
  requestRiderOtp,
  revokeRiderRefreshToken,
  rotateRiderRefreshToken,
  submitRiderApplication,
  updateRiderLocationConsent,
  verifyRiderOtp,
} from "./identity.service";
import {
  acceptDeliveryOffer,
  getCurrentOffer,
  rejectDeliveryOffer,
  setRiderAvailability,
} from "./dispatch.service";
import {
  completeDeliveryWithOtp,
  getActiveDelivery,
  transitionDeliveryState,
  verifyPickupCode,
  type DeliveryState,
} from "./delivery.service";
import {
  getRiderCashSummary,
  recordCodCollection,
  reportDeliveryFailure,
  type DeliveryFailureReason,
} from "./ledger.service";
import { estimateDeliveryEta, recordRiderLocation } from "./location.service";
import { getV4TaskById, listV4Tasks, transitionV4Task } from "./v4-tasks.service";
import { RIDER_REFRESH_COOKIE, V2Rider } from "./models";

const PhoneSchema = z.object({
  phone: z.string().regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit Indian mobile number"),
});

const VerifyOtpSchema = z.object({
  phone: z.string().regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit Indian mobile number"),
  otp: z.string().regex(/^\d{6}$/, "OTP must be 6 digits"),
});

const ApplicationSchema = z.object({
  fullName: z.string().min(2).max(100),
  vehicleType: z.enum(["TWO_WHEELER", "BICYCLE"]),
  vehicleNumber: z.string().min(3).max(20),
  zone: z.string().regex(/^\d{6}$/, "Enter a valid 6-digit PIN code").default("211001"),
  documents: z
    .array(
      z.object({
        docType: z.enum(["driving_license", "vehicle_rc", "id_proof"]),
        fileName: z.string().min(1).max(160),
        mimeType: z.enum(["image/jpeg", "image/png", "application/pdf"]),
        sizeBytes: z.number().int().min(1).max(5 * 1024 * 1024),
      })
    )
    .min(1)
    .max(5),
});

const ConsentSchema = z.object({
  consentLocation: z.boolean(),
});

async function requireApprovedRider(req: Request, _res: Response, next: NextFunction) {
  try {
    const actor = req.portalIdentity;
    if (!actor || actor.portal !== "rider") {
      throw new PortalError("PORTAL_MISMATCH", "Rider portal access required.");
    }
    const rider = await V2Rider.findById(actor.userId).select("status");
    if (!rider) {
      throw new PortalError("UNAUTHENTICATED", "Rider account not found.");
    }
    if (rider.status === "suspended") {
      throw new PortalError("FORBIDDEN", "Your Delivery Partner account is currently suspended.");
    }
    if (rider.status !== "approved") {
      throw new PortalError(
        "FORBIDDEN",
        "Your Delivery Partner application is pending approval."
      );
    }
    next();
  } catch (err) {
    next(err);
  }
}

export function createRiderRoutes(): Router {
  const router = Router();

  router.post("/auth/request-otp", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { phone } = PhoneSchema.parse(req.body);
      const data = await requestRiderOtp(phone, req.ip || "unknown");
      res.json({ ok: true, data });
    } catch (err) {
      next(err);
    }
  });

  router.post("/auth/verify-otp", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { phone, otp } = VerifyOtpSchema.parse(req.body);
      const result = await verifyRiderOtp(phone, otp, req.ip || "unknown");
      res.cookie(RIDER_REFRESH_COOKIE, result.refreshToken, CUSTOMER_REFRESH_COOKIE_OPTIONS);
      res.json({
        ok: true,
        data: {
          accessToken: result.accessToken,
          expiresInSeconds: result.expiresInSeconds,
          rider: result.rider,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post("/auth/refresh", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rawToken = req.cookies?.[RIDER_REFRESH_COOKIE] as string | undefined;
      const result = await rotateRiderRefreshToken(rawToken ?? "");
      res.cookie(RIDER_REFRESH_COOKIE, result.refreshToken, CUSTOMER_REFRESH_COOKIE_OPTIONS);
      res.json({
        ok: true,
        data: {
          accessToken: result.accessToken,
          expiresInSeconds: result.expiresInSeconds,
          rider: result.rider,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post("/auth/logout", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rawToken = req.cookies?.[RIDER_REFRESH_COOKIE] as string | undefined;
      await revokeRiderRefreshToken(rawToken);
      res.clearCookie(RIDER_REFRESH_COOKIE, CUSTOMER_REFRESH_COOKIE_OPTIONS);
      res.json({ ok: true, data: { loggedOut: true } });
    } catch (err) {
      next(err);
    }
  });

  router.use(authenticatePortal);

  router.get("/me", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const profile = await getRiderProfile(req.portalIdentity!.userId);
      res.json({ ok: true, data: profile });
    } catch (err) {
      next(err);
    }
  });

  router.post("/application", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const input = ApplicationSchema.parse(req.body);
      const profile = await submitRiderApplication(req.portalIdentity!.userId, input);
      res.status(201).json({ ok: true, data: profile });
    } catch (err) {
      next(err);
    }
  });

  router.get("/application/status", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const profile = await getRiderProfile(req.portalIdentity!.userId);
      res.json({
        ok: true,
        data: {
          status: profile.status,
          suspensionReason: profile.suspensionReason,
          applicationSubmittedAt: profile.applicationSubmittedAt,
          documentsCount: profile.documentsCount,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch("/consent/location", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { consentLocation } = ConsentSchema.parse(req.body);
      const profile = await updateRiderLocationConsent(req.portalIdentity!.userId, consentLocation);
      res.json({ ok: true, data: profile });
    } catch (err) {
      next(err);
    }
  });

  // Phase 2: Availability & Atomic Delivery Offers (requires approved rider)
  router.patch(
    "/availability",
    requireApprovedRider,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const body = z
          .object({
            online: z.boolean(),
            coords: z
              .object({
                lat: z.number().min(-90).max(90),
                lng: z.number().min(-180).max(180),
              })
              .optional(),
          })
          .parse(req.body);
        const data = await setRiderAvailability(req.portalIdentity!.userId, body.online, body.coords);
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/offers/current",
    requireApprovedRider,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const offer = await getCurrentOffer(req.portalIdentity!.userId);
        res.json({ ok: true, data: offer });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/offers/:offerId/accept",
    requireApprovedRider,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const data = await acceptDeliveryOffer(req.portalIdentity!.userId, req.params.offerId);
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/offers/:offerId/reject",
    requireApprovedRider,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const data = await rejectDeliveryOffer(req.portalIdentity!.userId, req.params.offerId);
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // Phase 1/3 operational routes — gated on approved rider status
  router.get(
    "/deliveries",
    requireApprovedRider,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const active = await getActiveDelivery(req.portalIdentity!.userId);
        res.json({ ok: true, data: { active, queue: [] } });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/deliveries/:deliveryId/transition",
    requireApprovedRider,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const body = z
          .object({
            state: z.enum([
              "TRAVELLING_TO_PHARMACY",
              "AT_PHARMACY",
              "OUT_FOR_DELIVERY",
              "AT_CUSTOMER",
            ]),
            version: z.number().int().min(1),
          })
          .parse(req.body);
        const data = await transitionDeliveryState(
          req.portalIdentity!.userId,
          req.params.deliveryId,
          body.state as DeliveryState,
          body.version
        );
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/deliveries/:deliveryId/pickup-verify",
    requireApprovedRider,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const body = z
          .object({
            stopIndex: z.number().int().min(0).default(0),
            code: z.string().min(4).max(12),
          })
          .parse(req.body);
        const data = await verifyPickupCode(
          req.portalIdentity!.userId,
          req.params.deliveryId,
          body.stopIndex,
          body.code
        );
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/deliveries/:deliveryId/deliver",
    requireApprovedRider,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const body = z.object({ otp: z.string().regex(/^\d{6}$/) }).parse(req.body);
        const data = await completeDeliveryWithOtp(
          req.portalIdentity!.userId,
          req.params.deliveryId,
          body.otp
        );
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/deliveries/:deliveryId/cod-collect",
    requireApprovedRider,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const body = z.object({ collectedPaise: z.number().int().min(1) }).parse(req.body);
        const data = await recordCodCollection(
          req.portalIdentity!.userId,
          req.params.deliveryId,
          body.collectedPaise
        );
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/deliveries/:deliveryId/fail",
    requireApprovedRider,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const body = z
          .object({
            reason: z.enum([
              "CUSTOMER_UNAVAILABLE",
              "PHARMACY_PICKUP_FAILED",
              "DELIVERY_FAILED_AFTER_PICKUP",
            ]),
            notes: z.string().max(300).optional(),
          })
          .parse(req.body);
        const data = await reportDeliveryFailure(
          req.portalIdentity!.userId,
          req.params.deliveryId,
          body.reason as DeliveryFailureReason,
          body.notes
        );
        res.status(201).json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/history",
    requireApprovedRider,
    async (_req: Request, res: Response) => {
      res.json({ ok: true, data: { items: [], total: 0 } });
    }
  );

  router.get(
    "/cash/summary",
    requireApprovedRider,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const data = await getRiderCashSummary(req.portalIdentity!.userId);
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  // Phase 5: Location Tracking & ETA
  router.post(
    "/location",
    requireApprovedRider,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const body = z
          .object({
            lat: z.number().min(-90).max(90),
            lng: z.number().min(-180).max(180),
            accuracyMeters: z.number().min(0).max(5000),
            recordedAt: z.string(),
            deliveryId: z.string().optional(),
          })
          .parse(req.body);
        const data = await recordRiderLocation(req.portalIdentity!.userId, body);
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/deliveries/:deliveryId/eta",
    requireApprovedRider,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const query = z
          .object({
            fromLat: z.coerce.number().min(-90).max(90),
            fromLng: z.coerce.number().min(-180).max(180),
            toLat: z.coerce.number().min(-90).max(90),
            toLng: z.coerce.number().min(-180).max(180),
          })
          .parse(req.query);
        const data = estimateDeliveryEta(
          { lat: query.fromLat, lng: query.fromLng },
          { lat: query.toLat, lng: query.toLng }
        );
        res.json({ ok: true, data });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get("/v4/status",requireApprovedRider,(_req,res)=>res.json({contract:COMMUNITY_V4,mode:isV4CommunityEnabled()?"local_simulation":"disabled",permissions:["assigned-logistics"]}));
  // V4 Delegated Community & Lab Logistics Tasks (disabled by default via FLAG_V4_COMMUNITY_TASKS)
  router.get(
    "/v4/tasks",
    requireApprovedRider,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const labQualified = false /* Lab certification must come from a verified partner registry. */;
        const tasks = await listV4Tasks(req.portalIdentity!.userId, labQualified);
        res.json({ ok: true, data: { tasks } });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/v4/tasks/:id",
    requireApprovedRider,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const labQualified = false /* Lab certification must come from a verified partner registry. */;
        const task = await getV4TaskById(req.portalIdentity!.userId, req.params.id, labQualified);
        res.json({ ok: true, data: task });
      } catch (err) {
        next(err);
      }
    }
  );

  for (const action of [
    "accept",
    "decline",
    "arrive",
    "pickup",
    "handover",
    "exception",
    "return",
  ] as const) {
    router.post(
      `/v4/tasks/:id/${action}`,
      requireApprovedRider,
      async (req: Request, res: Response, next: NextFunction) => {
        try {
          const idempotencyKey = String(req.headers["idempotency-key"] || "");
          if (!idempotencyKey) {
            throw new PortalError("VALIDATION_ERROR", "Idempotency-Key header is required.");
          }
          const body = z
            .object({
              expectedRevision: z.number().int().min(1),
              proofCode: z.string().max(32).optional(),
              packageCount: z.number().int().min(1).optional(),
              sealIntact: z.boolean().optional(),
              reason: z.string().max(200).optional(),
            })
            .parse(req.body);
          const task = await transitionV4Task(req.portalIdentity!.userId, req.params.id, action, {
            ...body,
            idempotencyKey,
          });
          res.json({ ok: true, data: task });
        } catch (err) {
          next(err);
        }
      }
    );
  }

  return router;
}
