import { Router, type Request, type Response } from "express";
import { z } from "zod";
import type { ClientSession } from "mongoose";
import {
  HEALTHCARE_V3,
  healthCapabilities,
  type HealthCapability,
  healthFeatures,
  healthId,
  credentialApplication,
  credentialDecision,
  knowledgeImport,
  knowledgeAction,
  opsAction,
  flagChange,
  privacyRequest,
  caseAction,
  PortalError,
} from "@amicure/shared";
import { readIdempotencyKey } from "../../idempotency/service";
import { mutate } from "../../v2/admin/service";
import { audit, type Actor } from "../../v2/admin/auth";
import {
  GovernanceLog,
  HealthMetric,
  CallbackReceipt,
  PrivacyCase,
  ClinicalAccess,
  Credential,
  Knowledge,
  OcrJob,
  Rollout,
} from "./models";
import { operatingMode, dependencies, changed } from "./policy";
import { route, checked } from "./http";
import * as governance from "./governance";
import { metrics } from "./metrics";

export function healthAdminRoutes() {
  const r = Router();
  const caps = (res: Response): HealthCapability[] =>
    res.locals.admin.healthCapabilities ?? [];
  const allow = (res: Response, cap: HealthCapability) => {
    if (!caps(res).includes(cap))
      throw new PortalError(
        "FORBIDDEN",
        "Additional healthcare permission required.",
      );
  };
  const current = (req: Request): Actor => ({
    userId: req.portalIdentity!.userId,
    role: req.portalIdentity!.role,
    correlationId: String(req.headers["x-request-id"] ?? "admin"),
  });
  r.get("/status", (_req, res) =>
    res.json({
      contract: HEALTHCARE_V3,
      mode: operatingMode(),
      capabilities: caps(res).filter((c) => healthCapabilities.includes(c)),
    }),
  );
  r.use((_req, _res, next) =>
    next(
      operatingMode() === "disabled"
        ? new PortalError(
            "FLAG_DISABLED",
            "V3 healthcare operations are disabled.",
          )
        : undefined,
    ),
  );
  function write<T extends z.ZodTypeAny>(
    path: string,
    cap: HealthCapability | ((x: z.infer<T>) => HealthCapability),
    schema: T,
    action: (
      x: z.infer<T>,
      id: string,
      actor: string,
      s: ClientSession,
    ) => Promise<unknown>,
  ) {
    r.post(
      path,
      route(async (req, res) => {
        const x = checked(schema, req.body);
        allow(res, typeof cap === "function" ? cap(x) : cap);
        const id = req.params.id
          ? checked(healthId, req.params.id)
          : req.params.feature
            ? checked(z.enum(healthFeatures), req.params.feature)
            : "";
        const actor = current(req);
        res.json(
          await mutate(
            actor,
            readIdempotencyKey(req),
            "v3:" + path + ":" + id,
            x,
            async (s) => {
              const result = await action(x, id, actor.userId, s);
              // No clinical text, secrets, patient references or free-form reasons in general admin audit.
              await GovernanceLog.create(
                [
                  {
                    actor: actor.userId,
                    operation: path,
                    resource:
                      id || String((result as { id?: unknown })?.id ?? path),
                    reason: x.reason,
                  },
                ],
                { session: s },
              );
              await audit(
                actor,
                "healthcare." + path.split("/")[1] + ".updated",
                id || null,
                undefined,
                s,
              );
              return result;
            },
          ),
        );
      }),
    );
  }
  r.get(
    "/overview",
    route(async (req, res) => {
      allow(res, "operations");
      const x = checked(
        z
          .object({
            days: z.coerce.number().int().min(1).max(90).default(30),
            attribution: z.coerce.number().int().min(1).max(30).default(7),
          })
          .strict(),
        req.query,
      );
      res.json(await metrics(x.days, x.attribution));
    }),
  );
  r.get(
    "/jobs",
    route(async (_req, res) => {
      allow(res, "operations");
      res.json(
        await OcrJob.find()
          .select(
            "_id state disposition extraction attempts failure version updatedAt",
          )
          .sort({ updatedAt: -1 })
          .limit(100)
          .lean(),
      );
    }),
  );
  write("/jobs/:id", "operations", opsAction, (x, id, _a, s) =>
    governance.operateJob(id, x, s),
  );
  r.get(
    "/credentials",
    route(async (_req, res) => {
      allow(res, "verify");
      const rows = await Credential.find()
        .select(
          "kind professionalId name specialty state version checkedAt expiresAt source reviewer",
        )
        .sort({ updatedAt: -1 })
        .limit(100)
        .lean();
      res.json(
        rows.map((x) => ({
          ...x,
          state:
            x.state === "VERIFIED" && x.expiresAt && x.expiresAt <= new Date()
              ? "EXPIRED"
              : x.state,
        })),
      );
    }),
  );
  r.get(
    "/credentials/:id/evidence",
    route(async (req, res) => {
      allow(res, "verify");
      const row = await Credential.findById(
        checked(healthId, req.params.id),
      ).select(
        "+registration +evidenceRef source registration evidenceRef specialty",
      );
      if (!row) throw changed();
      await audit(
        current(req),
        "healthcare.credential_evidence_opened",
        String(row._id),
      );
      res.json(row);
    }),
  );
  write("/credentials", "verify", credentialApplication, (x, _id, a, s) =>
    governance.submitCredential(x, a, s),
  );
  write("/credentials/:id", "verify", credentialDecision, (x, id, a, s) =>
    governance.decideCredential(id, x, a, s),
  );
  r.get(
    "/knowledge",
    route(async (_req, res) => {
      if (!caps(res).some((c) => c.startsWith("knowledge.")))
        throw new PortalError("FORBIDDEN", "Knowledge permission required.");
      res.json(
        await Knowledge.find()
          .select(
            "+answer key title answer edition locale source permission author reviewer reviewedAt state localeValidated freshUntil version",
          )
          .sort({ updatedAt: -1 })
          .limit(100)
          .lean(),
      );
    }),
  );
  write("/knowledge", "knowledge.write", knowledgeImport, (x, _id, a, s) =>
    governance.importVersion(x, a, s),
  );
  write(
    "/knowledge/:id",
    (x) => (x.action === "approve" ? "knowledge.review" : "knowledge.publish"),
    knowledgeAction,
    (x, id, a, s) => governance.transitionKnowledge(id, x, a, s),
  );
  r.get(
    "/evaluation-failures",
    route(async (req, res) => {
      allow(res, "knowledge.review");
      const cases = await HealthMetric.find({
        kind: "ESCALATION_EVAL",
        testSet: process.env.HEALTH_SAFETY_TEST_SET ?? "__unconfigured__",
        outcome: { $in: ["CRITICAL", "FAILED", "UNKNOWN"] },
      })
        .select("_id locale observedAt outcome")
        .sort({ observedAt: -1 })
        .limit(50)
        .lean();
      await audit(current(req), "healthcare.evaluation_failures_viewed", null);
      res.json(cases);
    }),
  );
  r.get(
    "/provider-status",
    route(async (_req, res) => {
      if (!caps(res).some((c) => c === "operations" || c === "rollout"))
        throw new PortalError(
          "FORBIDDEN",
          "Service oversight permission required.",
        );
      const since = new Date(Date.now() - 86400000);
      const [applied, quarantined, last] = await Promise.all([
        CallbackReceipt.countDocuments({
          state: "APPLIED",
          receivedAt: { $gte: since },
        }),
        CallbackReceipt.countDocuments({
          state: "QUARANTINED",
          receivedAt: { $gte: since },
        }),
        CallbackReceipt.findOne()
          .sort({ receivedAt: -1 })
          .select("receivedAt -_id")
          .lean(),
      ]);
      res.json({
        provider: "Unconfigured",
        webhook: "Disabled",
        applied,
        quarantined,
        lastReceivedAt: last?.receivedAt ?? null,
      });
    }),
  );
  r.get(
    "/services",
    route(async (_req, res) => {
      if (!caps(res).some((c) => c === "operations" || c === "rollout"))
        throw new PortalError(
          "FORBIDDEN",
          "Service oversight permission required.",
        );
      const rows = await Rollout.find().lean();
      res.json(
        healthFeatures.map((key) => {
          const row = rows.find((x) => x._id === key);
          return {
            key,
            mode: row?.mode ?? "disabled",
            version: row?.version ?? 0,
            dependency: dependencies[key],
          };
        }),
      );
    }),
  );
  write("/services/:feature", "rollout", flagChange, (x, id, _a, s) =>
    governance.setRollout(checked(z.enum(healthFeatures), id), x, s),
  );
  r.get(
    "/privacy",
    route(async (_req, res) => {
      allow(res, "privacy");
      res.json(
        await PrivacyCase.find()
          .select("requestRef category state version updatedAt")
          .sort({ updatedAt: -1 })
          .limit(100),
      );
    }),
  );
  write("/privacy", "privacy", privacyRequest, async (x, _id, actor, s) => {
    const [c] = await PrivacyCase.create([{ ...x, reviewer: actor }], {
      session: s,
    });
    return { id: c._id, version: c.version };
  });
  write("/privacy/:id", "privacy", caseAction, async (x, id, actor, s) => {
    const c = await PrivacyCase.findOneAndUpdate(
      {
        _id: id,
        version: x.version,
        state: x.state === "IN_REVIEW" ? "OPEN" : "IN_REVIEW",
      },
      {
        $set: { state: x.state, reason: x.reason, reviewer: actor },
        $inc: { version: 1 },
      },
      { new: true, session: s },
    );
    if (!c) throw changed();
    return { id: c._id, state: c.state, version: c.version };
  });
  r.post(
    "/privacy/:id/audit",
    route(async (req, res) => {
      allow(res, "privacy");
      const x = checked(z.object({ export: z.boolean() }).strict(), req.body);
      const c = await PrivacyCase.findById(checked(healthId, req.params.id));
      if (!c) throw changed();
      await audit(
        current(req),
        x.export ? "healthcare.case_exported" : "healthcare.case_accessed",
        String(c._id),
      );
      const rows = await ClinicalAccess.find({ requestRef: c.requestRef })
        .select("at purpose outcome grantee requestRef -_id")
        .sort({ at: -1 })
        .limit(100);
      if (x.export) res.attachment("case-access.json");
      res.json(rows);
    }),
  );
  return r;
}
