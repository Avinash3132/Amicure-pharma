import { audit, clinical, digest } from "../../v2/pharmacist/common";
import { ReviewLease } from "../../v2/pharmacist/models";
import { V2Prescription, V2Order } from "../../v2/orders/models";
import { getStorageProvider } from "../../../providers";
import { OcrJob } from "./models";
import { clinicalTransaction } from "./transaction";
import { PharmacyAccount } from "../../v2/pharmacist/models";
import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import {
  HEALTHCARE_V3,
  healthId,
  healthLocales,
  PortalError,
} from "@amicure/shared";
import { authenticatePortal } from "../../../middleware/portal-auth";
import { V2CustomerSession, V2Customer } from "../../v2/customer/models";
import { readIdempotencyKey } from "../../idempotency/service";
import { HealthRecord, ConsentGrant, Handoff } from "./models";
import {
  assign,
  grantRecord,
  groundedAnswer,
  messages,
  newRequestRef,
  openHandoff,
  readRecord,
  sendMessage,
  startExtraction,
} from "./clinical";
import { denied, operatingMode, requireFeature } from "./policy";
import { checked, route } from "./http";
export function careRoutes(role: "patient" | "pharmacist") {
  const r = Router();
  r.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (
      operatingMode() === "disabled" &&
      !(
        role === "patient" &&
        _req.method === "POST" &&
        /^\/consents\/[a-f0-9]{24}\/revoke$/.test(_req.path)
      )
    )
      return next(
        new PortalError("FLAG_DISABLED", "Healthcare workflows are disabled."),
      );
    next();
  });
  if (role === "patient") {
    r.use(authenticatePortal);
    r.use((req, _res, next) => {
      const p = req.portalIdentity!;
      if (
        p.portal !== "customer" ||
        !mongoose.isValidObjectId(p.userId) ||
        !mongoose.isValidObjectId(p.sessionId)
      )
        return next(denied());
      Promise.all([
        V2Customer.exists({ _id: p.userId, status: "active" }),
        V2CustomerSession.exists({
          _id: p.sessionId,
          customerId: p.userId,
          revokedAt: null,
          usedAt: null,
          expiresAt: { $gt: new Date() },
        }),
      ])
        .then(([account, session]) =>
          next(account && session ? undefined : denied()),
        )
        .catch(next);
    });
  } else
    r.use((_req, res, next) => {
      const actor = res.locals.actor;
      if (actor?.role !== "pharmacist") return next(denied());
      PharmacyAccount.exists({
        _id: actor.id,
        storeId: actor.storeId,
        status: "active",
        credentialGoverned: true,
        clinicalApproved: true,
        credentialValidUntil: { $gt: new Date() },
      })
        .then((active) => next(active ? undefined : denied()))
        .catch(next);
    });
  r.get("/contract", (_req, res) =>
    res.json({ version: HEALTHCARE_V3, mode: operatingMode() }),
  );
  if (role === "patient") {
    r.post(
      "/ocr",
      route(async (req, res) => {
        await requireFeature("ocr");
        const input = checked(
          z.object({ prescription: healthId }).strict(),
          req.body,
        );
        res
          .status(202)
          .json(
            await clinicalTransaction((s) =>
              startExtraction(
                input.prescription,
                req.portalIdentity!.userId,
                s,
              ),
            ),
          );
      }),
    );
    r.post(
      "/handoffs",
      route(async (req, res) => {
        await requireFeature("handoffs");
        const input = checked(
          z.object({ order: healthId, locale: z.enum(healthLocales) }).strict(),
          req.body,
        );
        res.json(
          await openHandoff(
            req.portalIdentity!.userId,
            input.order,
            readIdempotencyKey(req),
            input.locale,
          ),
        );
      }),
    );
    r.post(
      "/assistant",
      route(async (req, res) => {
        await requireFeature("assistant");
        const x = checked(
          z
            .object({
              order: healthId,
              locale: z.enum(healthLocales),
              question: z.string().trim().min(1).max(1000),
            })
            .strict(),
          req.body,
        );
        res.json(
          await groundedAnswer(
            req.portalIdentity!.userId,
            x.order,
            x.locale,
            x.question,
            readIdempotencyKey(req),
          ),
        );
      }),
    );
    r.post(
      "/records",
      route(async (req, res) => {
        await requireFeature("records");
        const { text } = checked(
          z.object({ text: z.string().trim().min(1).max(2000) }).strict(),
          req.body,
        );
        const row = await HealthRecord.findOneAndUpdate(
          {
            patient: req.portalIdentity!.userId,
            sourceRef: readIdempotencyKey(req),
            revision: 1,
          },
          { $setOnInsert: { text, provenance: "PATIENT_REPORTED" } },
          { new: true, upsert: true },
        ).select("+text");
        if (row.text !== text)
          throw new PortalError(
            "IDEMPOTENCY_CONFLICT",
            "Record already exists.",
          );
        res.json({ id: row._id, revision: row.revision });
      }),
    );
    r.post(
      "/consents",
      route(async (req, res) => {
        await requireFeature("records");
        const x = checked(
          z
            .object({
              thread: healthId,
              record: healthId,
              expiresAt: z.string().datetime(),
            })
            .strict(),
          req.body,
        );
        const g = await grantRecord(
          req.portalIdentity!.userId,
          x.thread,
          x.record,
          new Date(x.expiresAt),
          readIdempotencyKey(req),
        );
        res.json({
          id: g._id,
          expiresAt: g.expiresAt,
          revokedAt: g.revokedAt ?? null,
        });
      }),
    );
    r.post(
      "/consents/:id/revoke",
      route(async (req, res) => {
        const id = checked(healthId, req.params.id);
        const own = { _id: id, patient: req.portalIdentity!.userId };
        if (!(await ConsentGrant.exists(own))) throw denied();
        await ConsentGrant.updateOne(
          { ...own, revokedAt: null },
          { $set: { revokedAt: new Date() }, $inc: { version: 1 } },
        );
        res.json({ state: "REVOKED" });
      }),
    );
  } else {
    r.post(
      "/ocr/:id/result",
      route(async (req, res) => {
        await requireFeature("ocr");
        const id = checked(healthId, req.params.id),
          { leaseToken } = checked(
            z.object({ leaseToken: z.string().min(16).max(200) }).strict(),
            req.body,
          );
        const actor = res.locals.actor;
        clinical(actor);
        const now = new Date(),
          lease = await ReviewLease.findOne({
            _id: id,
            actorId: actor.id,
            storeId: actor.storeId,
            tokenHash: digest(leaseToken),
            viewedAt: { $ne: null },
            expiresAt: { $gt: now },
          });
        const rx =
          lease &&
          (await V2Prescription.findOne({ _id: id, status: "PENDING_REVIEW" }));
        if (
          !lease?.expiresAt ||
          !rx?.clinicalRevisionId ||
          !(await V2Order.exists({
            _id: rx.orderId,
            prescriptionId: id,
            customerId: rx.customerId,
            storeId: actor.storeId,
            version: lease.orderVersion,
            state: "PENDING_PRESCRIPTION",
            holdExpiresAt: { $gt: now },
          }))
        )
          throw denied();
        const job = await OcrJob.findOne({
          rxRevision: rx.clinicalRevisionId,
          disposition: "NORMAL",
          state: "SUCCEEDED",
        })
          .sort({ extraction: -1 })
          .select("+resultRef");
        if (!job?.resultRef)
          throw new PortalError(
            "NOT_FOUND",
            "No reviewed-source extraction is available. Continue manual review.",
          );
        await audit(actor, "pharmacy.extraction_viewed", "prescription", id);
        const ttl = Math.max(
          1,
          Math.min(60, Math.floor((+lease.expiresAt - Date.now()) / 1000)),
        );
        res.json({
          url: await getStorageProvider().createSignedDownloadUrl({
            key: job.resultRef,
            expiresInSeconds: ttl,
          }),
          extraction: job.extraction,
          expiresInSeconds: ttl,
          requiresManualReview: true,
        });
      }),
    );
    r.post(
      "/availability",
      route(async (req, res) => {
        await requireFeature("handoffs");
        const x = checked(
          z.object({ available: z.boolean() }).strict(),
          req.body,
        );
        const until = x.available
          ? new Date(Date.now() + 5 * 60000)
          : new Date(0);
        await PharmacyAccount.updateOne(
          { _id: res.locals.actor.id, storeId: res.locals.actor.storeId },
          { $set: { availableUntil: until } },
        );
        res.json({ until });
      }),
    );
    r.post(
      "/handoffs/:id/assignment",
      route(async (req, res) => {
        await requireFeature("handoffs");
        const x = checked(
          z
            .object({
              action: z.enum(["accept", "requeue", "resolve"]),
              version: z.number().int().positive(),
            })
            .strict(),
          req.body,
        );
        res.json(
          await assign(
            { id: res.locals.actor.id, role, store: res.locals.actor.storeId },
            checked(healthId, req.params.id),
            x.version,
            x.action,
          ),
        );
      }),
    );
    r.get(
      "/threads/:id/records/:record",
      route(async (req, res) => {
        await requireFeature("records");
        res.setHeader(
          "X-Clinical-Request",
          (res.locals.clinicalRef = newRequestRef()),
        );
        res.json(
          await readRecord(
            { id: res.locals.actor.id, role, store: res.locals.actor.storeId },
            checked(healthId, req.params.id),
            checked(healthId, req.params.record),
            res.locals.clinicalRef,
          ),
        );
      }),
    );
  }
  r.get(
    "/handoffs",
    route(async (req, res) => {
      await requireFeature("handoffs");
      const scope =
        role === "patient"
          ? { patient: req.portalIdentity!.userId }
          : {
              store: res.locals.actor.storeId,
              $or: [{ state: "QUEUED" }, { owner: res.locals.actor.id }],
            };
      res.json(
        await Handoff.find(scope)
          .select("_id locale state createdAt priority version")
          .sort({ createdAt: 1 })
          .limit(100),
      );
    }),
  );
  r.get(
    "/threads/:id/messages",
    route(async (req, res) => {
      await requireFeature("handoffs");
      const x = checked(
        z.object({ before: healthId.optional() }).strict(),
        req.query,
      );
      res.json(
        await messages(
          {
            id: req.portalIdentity!.userId,
            role,
            store: res.locals.actor?.storeId,
          },
          checked(healthId, req.params.id),
          x.before,
        ),
      );
    }),
  );
  r.post(
    "/threads/:id/messages",
    route(async (req, res) => {
      await requireFeature("handoffs");
      const x = checked(
        z.object({ text: z.string().trim().min(1).max(2000) }).strict(),
        req.body,
      );
      res.json(
        await sendMessage(
          {
            id: req.portalIdentity!.userId,
            role,
            store: res.locals.actor?.storeId,
          },
          checked(healthId, req.params.id),
          readIdempotencyKey(req),
          x.text,
        ),
      );
    }),
  );
  return r;
}
