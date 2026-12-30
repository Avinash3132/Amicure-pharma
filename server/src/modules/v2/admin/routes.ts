import {communityRoutes} from "../../v4/routes";
import {healthAdminRoutes} from "../../v3/foundation/admin-routes";
import { pharmacyAdminHandoff } from "../pharmacist/admin-handoff";
import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import {
  AdminInviteSchema,
  AdminLoginSchema,
  AdminMedicineSchema,
  AdminReasonSchema,
  PortalError,
  ZONE_FLAGS,
} from "@amicure/shared";
import { Medicine } from "../../medicines/model";
import { Pharmacy } from "../../pharmacies/model";
import { V2Order, V2Payment } from "../orders/models";
import { AuditRecord } from "../../audit/model";
import {
  AdminAccount,
  AdminSession,
  AdminRecoveryRequest,
  AdminCommand,
} from "./models";
import {
  ADMIN_COOKIE,
  authenticateAdmin,
  loginAdmin,
  refreshAdmin,
  setAdminCookie,
  inviteAdmin,
  beginEnrollment,
  finishEnrollment,
  requestRecovery,
  approveRecovery,
  accountDto,
  audit,
  type Actor,
} from "./auth";
import { adminIngress, rateLimit, digest } from "./security";
import * as service from "./service";
import { readIdempotencyKey } from "../../idempotency/service";

const run =
  (handler: (req: Request, res: any) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(handler(req, res)).catch(next);
  };
function parse<T>(
  schema: { safeParse(value: unknown): any },
  value: unknown,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new PortalError(
      "VALIDATION_ERROR",
      "Check the highlighted fields.",
      parsed.error.issues.map((x: any) => ({
        path: x.path.join("."),
        message: x.message,
      })),
    );
  return parsed.data;
}
const actor = (req: Request): Actor => ({
  userId: req.portalIdentity!.userId,
  role: req.portalIdentity!.role,
  correlationId: String(req.headers["x-request-id"] ?? "admin-request"),
});
const paging = z.object({
  cursor: z
    .string()
    .regex(/^[a-f\d]{24}$/i)
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(150).optional(),
  status: z.string().max(40).optional(),
  exception: z.enum(["stuck", "refund_due"]).optional(),
  action: z.string().max(100).optional(),
  portal: z.enum(["customer", "pharmacist", "rider", "admin"]).optional(),
  actorId: z.string().max(80).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});
function query(req: Request): z.infer<typeof paging> {
  return parse(paging, req.query);
}
function auditFilter(req: Request) {
  const q = query(req);
  return {
    ...(q.action ? { action: q.action } : {}),
    ...(q.portal ? { portal: q.portal } : {}),
    ...(q.actorId ? { actorId: q.actorId } : {}),
    ...(q.from || q.to
      ? {
          at: {
            ...(q.from ? { $gte: new Date(q.from) } : {}),
            ...(q.to ? { $lte: new Date(q.to) } : {}),
          },
        }
      : {}),
  };
}
const tokenSchema = z.object({ token: z.string().min(30).max(100) }).strict();
const reasonVersion = z.object({
  version: z.number().int().min(0),
  reason: AdminReasonSchema,
});

export function createAdminRoutes(): Router {
  const router = Router();
  router.use(adminIngress);
  router.post(
    "/auth/login",
    run(async (req, res) => {
      const input: z.infer<typeof AdminLoginSchema> = parse(
        AdminLoginSchema,
        req.body,
      );
      const result = await loginAdmin(
        input.email,
        input.password,
        input.code,
        req.socket.remoteAddress ?? "unknown",
      );
      setAdminCookie(res, result.refresh);
      const { refresh: _refresh, ...dto } = result;
      res.json(dto);
    }),
  );
  router.post(
    "/auth/enrollment",
    run(async (req, res) => {
      await rateLimit(`enrollment-ip:${req.socket.remoteAddress}`, 30);
      const input: { token: string } = parse(tokenSchema, req.body);
      res.json(await beginEnrollment(input.token));
    }),
  );
  router.post(
    "/auth/enrollment/complete",
    run(async (req, res) => {
      await rateLimit(`enrollment-ip:${req.socket.remoteAddress}`, 30);
      const input: { token: string; password: string; code: string } = parse(
        tokenSchema.extend({
          password: z.string().min(15).max(128),
          code: z.string().regex(/^\d{6}$/),
        }),
        req.body,
      );
      res.json(await finishEnrollment(input.token, input.password, input.code));
    }),
  );
  router.post(
    "/auth/refresh",
    run(async (req, res) => {
      await rateLimit(`refresh-ip:${req.socket.remoteAddress}`, 120);
      const result = await refreshAdmin(req.cookies?.[ADMIN_COOKIE]);
      setAdminCookie(res, result.refresh);
      const { refresh: _refresh, ...dto } = result;
      res.json(dto);
    }),
  );
  router.post(
    "/auth/logout",
    run(async (req, res) => {
      const token = req.cookies?.[ADMIN_COOKIE];
      // A logout token is validated by its hash so guessing a session id cannot revoke someone else.
      if (typeof token === "string") {
        await AdminSession.updateOne(
          { _id: token.split(".")[0], refreshHash: digest(token) },
          { $set: { revokedAt: new Date() } },
        );
      }
      res.clearCookie(ADMIN_COOKIE, {
        httpOnly: true,
        secure: true,
        sameSite: "strict",
        path: "/",
      });
      res.status(204).end();
    }),
  );

  router.use(authenticateAdmin);
  router.use((req, _res, next) => {
    rateLimit(`api:${req.portalIdentity!.userId}`, 240, 60_000)
      .then(() => next())
      .catch(next);
  });
  router.use(pharmacyAdminHandoff());
  router.use("/v4",communityRoutes("admin"));
  router.use("/healthcare/v3",healthAdminRoutes());
  router.get(
    "/me",
    run(async (_req, res) => res.json(res.locals.admin)),
  );
  router.get(
    "/overview",
    run(async (_req, res) => res.json(await service.overview())),
  );
  router.get(
    "/readiness",
    run(async (_req, res) => res.json(service.readiness())),
  );
  router.get(
    "/medicines",
    run(async (req, res) => {
      const q = query(req);
      res.json(
        await service.page(
          Medicine,
          {
            ...service.searchFilter(q.q),
            ...(q.status ? { status: q.status } : {}),
          },
          q,
          "_id name genericName manufacturer composition packSize mrp status rxRequired ddiCovered isTestData adminProvenance __v",
        ),
      );
    }),
  );
  router.post(
    "/medicines",
    run(async (req, res) => {
      const input: z.infer<typeof AdminMedicineSchema> = parse(
        AdminMedicineSchema,
        req.body,
      );
      res
        .status(201)
        .json(
          await service.mutate(
            actor(req),
            readIdempotencyKey(req),
            "medicine:create",
            input,
            (session) =>
              service.saveMedicine(
                undefined,
                input,
                undefined,
                actor(req),
                session,
              ),
          ),
        );
    }),
  );
  router.patch(
    "/medicines/:id",
    run(async (req, res) => {
      const input: {
        medicine: z.infer<typeof AdminMedicineSchema>;
        version: number;
      } = parse(
        z
          .object({
            medicine: AdminMedicineSchema,
            version: z.number().int().min(0),
          })
          .strict(),
        req.body,
      );
      res.json(
        await service.mutate(
          actor(req),
          readIdempotencyKey(req),
          `medicine:${req.params.id}`,
          input,
          (session) =>
            service.saveMedicine(
              req.params.id,
              input.medicine,
              input.version,
              actor(req),
              session,
            ),
        ),
      );
    }),
  );
  router.post(
    "/medicines/import/preview",
    run(async (req, res) => {
      const input: { rows: unknown[] } = parse(
        z.object({ rows: z.array(z.unknown()).min(1).max(500) }).strict(),
        req.body,
      );
      res.json({ rows: service.validateImport(input.rows) });
    }),
  );
  router.post(
    "/medicines/import",
    run(async (req, res) => {
      const input: { rows: unknown[] } = parse(
        z.object({ rows: z.array(z.unknown()).min(1).max(500) }).strict(),
        req.body,
      );
      const checks = service.validateImport(input.rows);
      if (checks.some((x) => !x.valid))
        throw new PortalError(
          "VALIDATION_ERROR",
          "Resolve all row errors before importing.",
        );
      res.json(
        await service.mutate(
          actor(req),
          readIdempotencyKey(req),
          "medicine:import",
          input,
          async (session) => {
            const ids = [];
            for (const row of input.rows)
              ids.push(
                await service.saveMedicine(
                  undefined,
                  parse(AdminMedicineSchema, row),
                  undefined,
                  actor(req),
                  session,
                ),
              );
            return { imported: ids.length, ids };
          },
        ),
      );
    }),
  );
  router.get(
    "/pharmacies",
    run(async (req, res) => {
      const q = query(req);
      res.json(
        await service.page(
          Pharmacy,
          {
            ...service.searchFilter(q.q),
            ...(q.status ? { status: q.status } : {}),
          },
          q,
          "_id name licenseNumber status address.city address.zipCode onboardingStep __v createdAt",
        ),
      );
    }),
  );
  router.patch(
    "/pharmacies/:id/status",
    run(async (req, res) => {
      const input: any = parse(
        reasonVersion
          .extend({
            status: z.enum(["active", "suspended"]),
            licenceVerified: z.boolean().optional(),
          })
          .strict(),
        req.body,
      );
      res.json(
        await service.mutate(
          actor(req),
          readIdempotencyKey(req),
          `pharmacy:${req.params.id}`,
          input,
          (session) =>
            service.changePharmacy(req.params.id, input, actor(req), session),
        ),
      );
    }),
  );
  router.get(
    "/orders",
    run(async (req, res) => {
      const q = query(req);
      res.json(
        await service.page(
          V2Order,
          service.orderFilter(q.status, q.exception, q.q),
          q,
          service.ORDER_PROJECTION,
        ),
      );
    }),
  );
  router.get(
    "/orders/:id",
    run(async (req, res) =>
      res.json(await service.orderDetail(req.params.id, actor(req))),
    ),
  );
  router.post(
    "/orders/:id/requests",
    run(async (req, res) => {
      const input: any = parse(
        reasonVersion
          .extend({
            kind: z.enum(["REFUND", "CANCEL", "ESCALATE"]),
            amountPaise: z.number().int().positive().optional(),
          })
          .strict(),
        req.body,
      );
      const key = readIdempotencyKey(req);
      res
        .status(201)
        .json(
          await service.mutate(
            actor(req),
            key,
            `order-request:${req.params.id}`,
            input,
            (session) =>
              service.createRequest(
                req.params.id,
                input,
                actor(req),
                key,
                session,
              ),
          ),
        );
    }),
  );
  router.get(
    "/requests",
    run(async (req, res) =>
      res.json(
        await service.page(
          AdminCommand,
          {},
          query(req),
          "_id orderId kind reason amountPaise status createdAt version",
        ),
      ),
    ),
  );
  router.get(
    "/payments",
    run(async (req, res) => {
      const q = query(req);
      res.json(
        await service.page(
          V2Payment,
          q.status ? { state: q.status } : {},
          q,
          service.PAYMENT_PROJECTION,
        ),
      );
    }),
  );
  router.post(
    "/payments/:id/reconcile",
    run(async (req, res) =>
      res.json(await service.reconcile(req.params.id, actor(req))),
    ),
  );
  router.get(
    "/zones",
    run(async (_req, res) => res.json({ data: await service.zones() })),
  );
  router.patch(
    "/zones/:id/flags",
    run(async (req, res) => {
      const input: any = parse(
        reasonVersion
          .extend({ flags: z.record(z.enum(ZONE_FLAGS), z.boolean()) })
          .strict(),
        req.body,
      );
      res.json(
        await service.mutate(
          actor(req),
          readIdempotencyKey(req),
          `flags:${req.params.id}`,
          input,
          (session) =>
            service.setFlags(req.params.id, input, actor(req), session),
        ),
      );
    }),
  );
  router.get(
    "/audit",
    run(async (req, res) =>
      res.json(
        await service.page(
          AuditRecord,
          auditFilter(req),
          query(req),
          "_id portal actorId actorRole action resource resourceId reason at correlationId",
        ),
      ),
    ),
  );
  router.get(
    "/audit/export",
    run(async (req, res) => {
      await rateLimit(`audit-export:${req.portalIdentity!.userId}`, 5, 60_000);
      const rows = await AuditRecord.find(auditFilter(req))
        .select("portal actorRole action resource resourceId reason at")
        .sort({ _id: -1 })
        .limit(5000)
        .lean();
      await audit(
        actor(req),
        "admin.audit_exported",
        null,
        "Bounded CSV export: maximum 5000 rows",
      );
      const cells = [
        ["Time", "Portal", "Role", "Action", "Resource", "Record", "Reason"],
        ...rows.map((x) => [
          x.at.toISOString(),
          x.portal,
          x.actorRole,
          x.action,
          x.resource,
          x.resourceId,
          x.reason,
        ]),
      ];
      res
        .type("text/csv")
        .attachment("amicure-audit.csv")
        .send(cells.map((x) => x.map(service.csvCell).join(",")).join("\r\n"));
    }),
  );
  router.get(
    "/sessions",
    run(async (req, res) => {
      const rows = await AdminSession.find({
        accountId: req.portalIdentity!.userId,
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      })
        .select("_id createdAt lastSeenAt expiresAt")
        .lean();
      res.json({
        data: rows.map((row) => ({
          ...row,
          current: row._id === req.portalIdentity!.sessionId,
        })),
      });
    }),
  );
  router.delete(
    "/sessions/:id",
    run(async (req, res) => {
      await AdminSession.updateOne(
        { _id: req.params.id, accountId: req.portalIdentity!.userId },
        { $set: { revokedAt: new Date() } },
      );
      await audit(actor(req), "admin.session_revoked", req.params.id);
      res.status(204).end();
    }),
  );
  router.get(
    "/accounts",
    run(async (req, res) => {
      if (req.portalIdentity!.role !== "super_admin")
        throw new PortalError("FORBIDDEN", "Super admin required.");
      res.json({
        data: (await AdminAccount.find().limit(100)).map(accountDto),
      });
    }),
  );
  router.post(
    "/accounts/invite",
    run(async (req, res) => {
      res
        .status(201)
        .json(
          await inviteAdmin(parse(AdminInviteSchema, req.body), actor(req)),
        );
    }),
  );
  router.patch(
    "/accounts/:id/status",
    run(async (req, res) => {
      const input: any = parse(
        reasonVersion
          .extend({ status: z.enum(["active", "suspended"]) })
          .strict(),
        req.body,
      );
      res.json(
        await service.mutate(
          actor(req),
          readIdempotencyKey(req),
          `account:${req.params.id}`,
          input,
          (session) =>
            service.setAccountStatus(req.params.id, input, actor(req), session),
        ),
      );
    }),
  );
  router.get(
    "/recovery-requests",
    run(async (req, res) => {
      if (req.portalIdentity!.role !== "super_admin")
        throw new PortalError("FORBIDDEN", "Super admin required.");
      res.json({
        data: await AdminRecoveryRequest.find({
          status: "pending",
          expiresAt: { $gt: new Date() },
        })
          .select("_id accountId requestedBy reason expiresAt")
          .lean(),
      });
    }),
  );
  router.post(
    "/accounts/:id/recovery",
    run(async (req, res) => {
      service.objectId(req.params.id);
      const input: { reason: string } = parse(
        z.object({ reason: AdminReasonSchema }).strict(),
        req.body,
      );
      res.json(await requestRecovery(req.params.id, input.reason, actor(req)));
    }),
  );
  router.post(
    "/recovery-requests/:id/approve",
    run(async (req, res) => {
      service.objectId(req.params.id);
      res.json(await approveRecovery(req.params.id, actor(req)));
    }),
  );
  return router;
}
