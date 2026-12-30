import { Router, type Request } from "express";
import { z } from "zod";
import { PortalError, clinicalContract, reviewDecision } from "@amicure/shared";
import { readIdempotencyKey } from "../../idempotency/service";
import { clinical } from "../../v2/pharmacist/common";
import { ClinicalDemo } from "./demo";

export function createClinicalRoutes() {
  const router = Router();
  // Capture configuration once at startup. Every request still uses the live V2 session.
  const mode = process.env.PHARMACIST_V3_MODE ?? "disabled";
  const store = process.env.PHARMACIST_V3_DEMO_STORE;
  const demo =
    mode === "development-demo" &&
    ["development", "test"].includes(process.env.NODE_ENV ?? "") &&
    store &&
    /^[a-f\d]{24}$/i.test(store)
      ? new ClinicalDemo(store)
      : null;
  router.use((_req, res, next) => {
    clinical(res.locals.actor);
    next();
  });
  router.get("/status", (_req, res) =>
    res.json({
      contract: clinicalContract,
      mode,
      available: Boolean(demo && store === res.locals.actor.storeId),
    }),
  );
  router.use((_req, res, next) => {
    if (!demo)
      throw new PortalError(
        "PROVIDER_NOT_CONFIGURED",
        "The shared clinical foundation is unavailable.",
      );
    if (res.locals.actor.storeId !== store)
      throw new PortalError(
        "FORBIDDEN",
        "Workspace is outside your assignment.",
      );
    next();
  });
  const version = z.number().int().positive();
  function body<T>(schema: z.ZodType<T>, req: Request) {
    const result = schema.safeParse(req.body);
    if (!result.success)
      throw new PortalError(
        "VALIDATION_ERROR",
        "Check the submitted clinical fields.",
      );
    return result.data;
  }
  router.get("/metrics", (_req, res) =>
    res.json(demo!.metrics(res.locals.actor)),
  );
  router.get("/reviews", (_req, res) =>
    res.json(demo!.queue(res.locals.actor)),
  );
  router.post("/reviews/:id/claim", (req, res) =>
    res.json(
      demo!.claim(
        res.locals.actor,
        req.params.id,
        body(z.object({ version }).strict(), req).version,
      ),
    ),
  );
  router.get("/reviews/:id", (req, res) =>
    res.json(demo!.detail(res.locals.actor, req.params.id)),
  );
  router.get("/reviews/:id/context", (req, res) =>
    res.json(demo!.context(res.locals.actor, req.params.id)),
  );
  router.post("/reviews/:id/decision", (req, res) =>
    res.json(
      demo!.decide(res.locals.actor, req.params.id, body(reviewDecision, req)),
    ),
  );
  router.get("/handoffs", (_req, res) =>
    res.json(demo!.inbox(res.locals.actor)),
  );
  router.post("/handoffs/:id", (req, res) => {
    const input = body(
      z
        .object({
          version,
          action: z.enum(["accept", "requeue", "resolve"]),
          reason: z.string().trim().max(200),
        })
        .strict(),
      req,
    );
    res.json(
      demo!.handoff(
        res.locals.actor,
        req.params.id,
        input.version,
        input.action,
        input.reason,
      ),
    );
  });
  router.get("/threads/:id", (req, res) => {
    const query = z
      .object({ before: z.coerce.number().int().positive().optional() })
      .strict()
      .safeParse(req.query);
    if (!query.success)
      throw new PortalError("VALIDATION_ERROR", "Invalid page cursor.");
    res.json(demo!.thread(res.locals.actor, req.params.id, query.data.before));
  });
  router.post("/threads/:id/messages", (req, res) =>
    res.json(
      demo!.send(
        res.locals.actor,
        req.params.id,
        readIdempotencyKey(req),
        body(
          z.object({ text: z.string().trim().min(1).max(1000) }).strict(),
          req,
        ).text,
      ),
    ),
  );
  router.get("/threads/:id/attachment", (req, res) =>
    res.json(demo!.attachment(res.locals.actor, req.params.id)),
  );
  return router;
}
