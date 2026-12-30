import {communityRoutes} from "../../v4/routes";
import {careRoutes} from "../../v3/foundation/care-routes";
import { createClinicalRoutes } from "../../v3/pharmacist/routes";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import {
  PortalError,
  PharmacyInventorySchema,
  PharmacyReviewSchema,
  OrderStateSchema,
} from "@amicure/shared";
import { readIdempotencyKey } from "../../idempotency/service";
import { Medicine } from "../../medicines/model";
import { PharmacySession } from "./models";
import {
  PHARMACY_COOKIE,
  authenticatePharmacy,
  originGuard,
  requestOtp,
  verifyLogin,
  refreshSession,
  setCookie,
  identity,
} from "./auth";
import { rateLimit, digest } from "./common";
import * as service from "./service";
import {
  decidePrescription,
  transitionOrder,
  unavailableItems,
} from "../orders/pharmacist.commands";
const run =
  (f: (req: any, res: any) => Promise<any>): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(f(req, res)).catch(next);
  };
function parse<T>(
  schema: { safeParse: (v: unknown) => any },
  value: unknown,
): T {
  const p = schema.safeParse(value);
  if (!p.success)
    throw new PortalError(
      "VALIDATION_ERROR",
      "Check your input.",
      p.error.issues.map((x: any) => ({
        path: x.path.join("."),
        message: x.message,
      })),
    );
  return p.data;
}
const versionReason = z.object({
  version: z.number().int().min(0),
  reason: z.string().trim().min(8).max(300),
});
export function createPharmacistRoutes() {
  const r = Router();
  r.use(originGuard);
  r.post(
    "/auth/request-otp",
    run(async (req, res) => {
      const x: any = parse(
        z
          .object({
            phone: z.string().regex(/^\+91[6-9]\d{9}$/),
            purpose: z.enum(["login", "application"]),
          })
          .strict(),
        req.body,
      );
      res.json(
        await requestOtp(
          x.phone,
          x.purpose,
          req.socket.remoteAddress ?? "unknown",
        ),
      );
    }),
  );
  r.post(
    "/auth/verify",
    run(async (req, res) => {
      await rateLimit(`verify-ip:${req.socket.remoteAddress}`, 30);
      const x: any = parse(
        z
          .object({
            challengeId: z.string().uuid(),
            code: z.string().regex(/^\d{6}$/),
          })
          .strict(),
        req.body,
      );
      const { refresh, ...data } = await verifyLogin(x.challengeId, x.code);
      setCookie(res, refresh);
      res.json(data);
    }),
  );
  r.post(
    "/auth/refresh",
    run(async (req, res) => {
      await rateLimit(`refresh:${req.socket.remoteAddress}`, 120);
      const { refresh, ...data } = await refreshSession(
        req.cookies?.[PHARMACY_COOKIE],
      );
      setCookie(res, refresh);
      res.json(data);
    }),
  );
  r.post(
    "/auth/logout",
    run(async (req, res) => {
      const v = req.cookies?.[PHARMACY_COOKIE];
      if (typeof v === "string")
        await PharmacySession.updateOne(
          { _id: v.split(".")[0], refreshHash: digest(v) },
          { $set: { revokedAt: new Date() } },
        );
      res.clearCookie(PHARMACY_COOKIE, {
        secure: true,
        httpOnly: true,
        sameSite: "strict",
        path: "/",
      });
      res.status(204).end();
    }),
  );
  r.post(
    "/applications",
    run(async (req, res) => {
      await rateLimit(`apply:${req.socket.remoteAddress}`, 10);
      const x: any = parse(
        z
          .object({
            application: z.unknown(),
            challengeId: z.string().uuid(),
            code: z.string().regex(/^\d{6}$/),
          })
          .strict(),
        req.body,
      );
      await rateLimit(`application-code:${x.challengeId}`, 6);
      res
        .status(201)
        .json(
          await service.apply(
            x.application,
            x.challengeId,
            x.code,
            readIdempotencyKey(req),
          ),
        );
    }),
  );
  r.post(
    "/invitations/accept",
    run(async (req, res) => {
      await rateLimit(`invite:${req.socket.remoteAddress}`, 10);
      const x: any = parse(
        z
          .object({
            token: z.string().min(30).max(100),
            challengeId: z.string().uuid(),
            code: z.string().regex(/^\d{6}$/),
          })
          .strict(),
        req.body,
      );
      res.json(await service.acceptInvite(x.token, x.challengeId, x.code));
    }),
  );
  r.use(authenticatePharmacy);
  r.use((req, res, next) => {
    rateLimit(`api:${res.locals.actor.id}`, 240, 60000)
      .then(() => next())
      .catch(next);
  });
  r.get(
    "/me",
    run(async (_req, res) => res.json(await identity(res.locals.account))),
  );
  r.get(
    "/application",
    run(async (_req, res) =>
      res.json(await service.applicationStatus(res.locals.actor)),
    ),
  );
  r.post(
    "/application/evidence",
    run(async (req, res) =>
      res.json(
        await service.uploadEvidence(
          res.locals.actor,
          parse(
            z
              .object({
                contentBase64: z.string().max(12_000_000),
                mimeType: z.enum([
                  "application/pdf",
                  "image/jpeg",
                  "image/png",
                ]),
              })
              .strict(),
            req.body,
          ),
        ),
      ),
    ),
  );
  r.use((_req, res, next) => {
    if (res.locals.store.status !== "active")
      return next(
        new PortalError(
          "FORBIDDEN",
          "Store approval is pending. Operational access is disabled.",
        ),
      );
    next();
  });
  r.use("/clinical/v3", createClinicalRoutes());
  r.use("/v4",communityRoutes("pharmacist"));
  r.use("/healthcare/v3",careRoutes("pharmacist"));
  r.get(
    "/overview",
    run(async (_req, res) =>
      res.json(await service.overview(res.locals.actor)),
    ),
  );
  r.get(
    "/readiness",
    run(async (_req, res) => res.json(service.readiness())),
  );
  r.get(
    "/inventory",
    run(async (req, res) => {
      const x: any = parse(
        z
          .object({
            q: z.string().trim().max(100).optional(),
            cursor: z
              .string()
              .regex(/^[a-f\d]{24}$/i)
              .optional(),
          })
          .strict(),
        req.query,
      );
      res.json(await service.inventory(res.locals.actor, x.q, x.cursor));
    }),
  );
  r.get(
    "/catalog",
    run(async (req, res) => {
      const x: any = parse(
        z.object({ q: z.string().trim().max(100).default("") }).strict(),
        req.query,
      );
      const escaped = x.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      res.json({
        data: await Medicine.find({
          status: "active",
          isTestData: { $ne: true },
          ...(x.q ? { name: { $regex: escaped, $options: "i" } } : {}),
        })
          .limit(30)
          .select("_id name packSize rxRequired"),
      });
    }),
  );
  r.post(
    "/inventory",
    run(async (req, res) =>
      res.json(
        await service.editInventory(
          res.locals.actor,
          parse(PharmacyInventorySchema, req.body),
          readIdempotencyKey(req),
        ),
      ),
    ),
  );
  r.post(
    "/inventory/:id/confirm",
    run(async (req, res) =>
      res.json(
        await service.confirmStock(
          res.locals.actor,
          req.params.id,
          parse(versionReason.strict(), req.body),
          readIdempotencyKey(req),
        ),
      ),
    ),
  );
  r.get(
    "/orders",
    run(async (req, res) => {
      const x: any = parse(
        z
          .object({
            state: z.enum(OrderStateSchema.options).optional(),
            cursor: z
              .string()
              .regex(/^[a-f\d]{24}$/i)
              .optional(),
          })
          .strict(),
        req.query,
      );
      res.json(await service.orders(res.locals.actor, x.state, x.cursor));
    }),
  );
  r.get(
    "/orders/:id",
    run(async (req, res) =>
      res.json(await service.detail(res.locals.actor, req.params.id)),
    ),
  );
  r.post(
    "/orders/:id/claim",
    run(async (req, res) => {
      const x: any = parse(
        z.object({ version: z.number().int().positive() }).strict(),
        req.body,
      );
      res.json(
        await service.claimReview(res.locals.actor, req.params.id, x.version),
      );
    }),
  );
  r.post(
    "/prescriptions/:id/view",
    run(async (req, res) => {
      const x: any = parse(
        z.object({ leaseToken: z.string().min(30).max(100) }).strict(),
        req.body,
      );
      res.json(
        await service.viewPrescription(
          res.locals.actor,
          req.params.id,
          x.leaseToken,
        ),
      );
    }),
  );
  r.post(
    "/orders/:id/review",
    run(async (req, res) =>
      res.json(
        await decidePrescription(
          res.locals.actor,
          req.params.id,
          parse(PharmacyReviewSchema, req.body),
          readIdempotencyKey(req),
        ),
      ),
    ),
  );
  r.post(
    "/orders/:id/transition",
    run(async (req, res) =>
      res.json(
        await transitionOrder(
          res.locals.actor,
          req.params.id,
          parse(
            versionReason
              .extend({ action: z.enum(["accept", "pack", "reject"]) })
              .strict(),
            req.body,
          ),
          readIdempotencyKey(req),
        ),
      ),
    ),
  );
  r.post(
    "/orders/:id/unavailable",
    run(async (req, res) =>
      res.json(
        await unavailableItems(
          res.locals.actor,
          req.params.id,
          parse(
            versionReason
              .extend({
                medicineIds: z
                  .array(z.string().regex(/^[a-f\d]{24}$/i))
                  .min(1)
                  .max(50),
              })
              .strict(),
            req.body,
          ),
          readIdempotencyKey(req),
        ),
      ),
    ),
  );
  r.get(
    "/staff",
    run(async (_req, res) => res.json(await service.staff(res.locals.actor))),
  );
  r.post(
    "/staff/invite",
    run(async (req, res) =>
      res.status(201).json(
        await service.invite(
          res.locals.actor,
          parse(
            z
              .object({
                name: z.string().trim().min(2).max(80),
                phone: z.string().regex(/^\+91[6-9]\d{9}$/),
              })
              .strict(),
            req.body,
          ),
          readIdempotencyKey(req),
        ),
      ),
    ),
  );
  r.post(
    "/staff/:id/suspend",
    run(async (req, res) =>
      res.json(
        await service.suspendStaff(
          res.locals.actor,
          req.params.id,
          parse(versionReason.strict(), req.body),
          readIdempotencyKey(req),
        ),
      ),
    ),
  );
  r.get(
    "/history",
    run(async (_req, res) => res.json(await service.history(res.locals.actor))),
  );
  r.get(
    "/shortages",
    run(async (_req, res) =>
      res.json(await service.shortages(res.locals.actor)),
    ),
  );
  return r;
}
