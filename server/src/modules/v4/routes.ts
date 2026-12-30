import { Router, type Response } from "express";
import type { ClientSession } from "mongoose";
import { z } from "zod";
import {
  COMMUNITY_V4,
  changeV4,
  partnerInput,
  idV4,
  pinV4,
  pilotNames,
  queueKinds,
  reasonV4,
  screenV4,
  PortalError,
} from "@amicure/shared";
import { checked, route } from "../v3/foundation/http";
import { readIdempotencyKey } from "../idempotency/service";
import { mutate } from "../v2/admin/service";
import { AdminAccount } from "../v2/admin/models";
import { PharmacyAccount } from "../v2/pharmacist/models";
import {
  V4Donation,
  V4AyushItem,
  V4SosIncident,
  V4InsuranceClaim,
  V4PassportConsent,
} from "../v2/customer/v4/models";
import { CaseControl, History, Partner, Work, Zone } from "./models";
import {
  claimWork,
  currentStaff,
  decideWork,
  metrics,
  queue,
  screenDonation,
  verifiedPartner,
  type Staff,
} from "./community";
import {
  denied,
  enabled,
  note,
  simulation,
  stale,
  unavailable,
} from "./policy";
const ops = "community.dispatch",
  verify = "community.partners",
  roll = "community.rollout",
  claims = "community.claims",
  privacy = "community.privacy";
const caps = (r: Response): string[] =>
  (r.locals.admin?.healthCapabilities ?? []).filter((c: string) =>
    c.startsWith("community."),
  );
type CommandContext = {
  id: string;
  actor: string;
  staff: Staff;
  s: ClientSession;
};
export function communityRoutes(role: "admin" | "pharmacist") {
  const r = Router();
  r.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  r.get(
    "/status",
    route(async (_req, res) => {
      let permissions = role === "admin" ? caps(res) : [];
      if (
        role === "pharmacist" &&
        simulation() &&
        res.locals.actor?.role === "pharmacist"
      ) {
        try {
          await currentStaff(res.locals.actor);
          permissions = ["community.review"];
        } catch (e) {
          if (!(e instanceof PortalError)) throw e;
        }
      }
      res.json({
        contract: COMMUNITY_V4,
        mode: simulation() ? "local_simulation" : "disabled",
        permissions,
      });
    }),
  );
  r.use((req, res, next) => {
    if (!simulation()) return next(unavailable());
    if (role === "admin" && !caps(res).length) return next(denied());
    if (role === "pharmacist") {
      if (res.locals.actor?.role !== "pharmacist") return next(denied());
      currentStaff(res.locals.actor).then(() => next(), next);
    } else next();
  });
  function read(path: string, permission: string, fn: () => Promise<unknown>) {
    r.get(
      path,
      route(async (_req, res) => {
        if (!caps(res).includes(permission)) throw denied();
        res.json(await fn());
      }),
    );
  }
  function write<T extends z.ZodTypeAny>(
    path: string,
    permission: string,
    schema: T,
    fn: (
      x: z.infer<T>,
      ctx: CommandContext,
    ) => Promise<{ id: string; state: string; revision: number }>,
  ) {
    r.post(
      path,
      route(async (req, res) => {
        const actor = req.portalIdentity!.userId,
          id = req.params.id ? checked(idV4, req.params.id) : "",
          x = checked(schema, req.body);
        const staff = res.locals.actor as Staff;
        if (role === "admin" && !caps(res).includes(permission)) throw denied();
        const scope = "community:" + role + ":" + path + ":" + id;
        const result = await mutate(
          {
            userId: role + ":" + actor,
            role,
            correlationId: String(req.headers["x-request-id"] ?? "local"),
          },
          readIdempotencyKey(req),
          scope,
          x,
          async (s) => {
            if (
              role === "admin" &&
              !(await AdminAccount.exists({
                _id: actor,
                status: "active",
                healthCapabilities: permission,
              }).session(s))
            )
              throw denied();
            const result = await fn(x, { actor, id, s, staff });
            if (role === "admin")
              await note(
                s,
                actor,
                result.id,
                result.revision,
                scope,
                x.reason,
                "admin:" + permission,
              );
            return result;
          },
        );
        res.json(result);
      }),
    );
  }
  if (role === "pharmacist") {
    write(
      "/ayush",
      "",
      z
        .object({
          zone: pinV4,
          code: z.string().regex(/^[A-Z0-9-]{3,36}$/),
          name: z.string().min(3).max(90),
          manufacturer: z.string().min(3).max(90),
          pack: z.string().min(2).max(50),
          batch: z.string().min(2).max(50),
          expiry: z.string().datetime(),
          pricePaise: z.number().int().nonnegative(),
          evidence: z.string().min(4).max(120),
          reason: reasonV4,
        })
        .strict(),
      async (x, { staff, s }) => {
        await currentStaff(staff, s);
        await enabled(x.zone, "ayush", s);
        if (new Date(x.expiry) <= new Date()) throw stale();
        const [a] = await V4AyushItem.create(
          [
            {
              code: x.code,
              name: x.name,
              classicalReference: x.evidence,
              packSize: x.pack,
              pricePaise: x.pricePaise,
              approvalStatus: "SUSPENDED",
            },
          ],
          { session: s },
        );
        const [w] = await Work.create(
          [
            {
              kind: "ayush",
              source: a.id,
              store: staff.storeId,
              zone: x.zone,
              title: x.name,
              manufacturer: x.manufacturer,
              batch: x.batch,
              expiry: new Date(x.expiry),
              evidence: x.evidence,
            },
          ],
          { session: s },
        );
        await note(
          s,
          staff.id,
          w.id,
          w.revision,
          "ayush.proposed",
          x.reason,
          staff.storeId,
        );
        return { id: w.id, state: w.state, revision: w.revision };
      },
    );
    for (const kind of queueKinds) {
      r.get(
        "/" + kind,
        route(async (_req, res) =>
          res.json(await queue(res.locals.actor, kind)),
        ),
      );
      if (kind === "work-items") continue;
      write("/" + kind + "/:id/claim", "", changeV4, (x, { staff, id, s }) =>
        claimWork(staff, id, kind, x.expectedRevision, x.reason, s),
      );
      if (kind === "donation-reviews")
        write(
          "/" + kind + "/:id/decision",
          "",
          screenV4,
          (x, { staff, id, s }) => screenDonation(staff, id, x, s),
        );
      else
        write(
          "/" + kind + "/:id/decision",
          "",
          changeV4
            .extend({ decision: z.enum(["review", "release", "hold"]) })
            .strict(),
          (x, { staff, id, s }) =>
            decideWork(
              staff,
              id,
              kind,
              x.expectedRevision,
              x.decision,
              x.reason,
              s,
            ),
        );
    }
    return r;
  }
  read("/partners", verify, async () =>
    (await Partner.find().sort({ updatedAt: -1 }).limit(100)).map((p) => ({
      id: String(p._id),
      title: p.name,
      state: p.expiresAt <= new Date() ? "EXPIRED" : p.state,
      zone: p.zone,
      revision: p.revision,
      detail: [
        p.kind,
        p.hours,
        "Capacity " + p.capacity,
        "Expires " + p.expiresAt.toISOString().slice(0, 10),
      ].join(" · "),
      actions: p.state === "VERIFIED" ? ["suspend"] : ["verify"],
    })),
  );
  r.get(
    "/partners/:id/evidence",
    route(async (req, res) => {
      if (!caps(res).includes(verify)) throw denied();
      const id = checked(idV4, req.params.id);
      const p = await Partner.findById(id).select("+evidence");
      if (!p) throw stale();
      await History.create({
        actor: req.portalIdentity!.userId,
        entityId: id,
        action: "partner.evidence.read",
        reason: "Verification reference viewed",
        revision: p.revision,
      });
      res.json({ evidence: p.evidence });
    }),
  );
  write("/partners", verify, partnerInput, async (x, { actor, s }) => {
    if (
      !(await Zone.exists({ _id: x.zone }).session(s)) ||
      new Date(x.expiresAt) <= new Date()
    )
      throw stale();
    const { reason: _reason, ...data } = x;
    const [p] = await Partner.create([{ ...data, applicant: actor }], {
      session: s,
    });
    return { id: String(p._id), state: p.state, revision: p.revision };
  });
  write(
    "/partners/:id/decision",
    verify,
    changeV4.extend({ decision: z.enum(["verify", "suspend"]) }).strict(),
    async (x, { id, actor, s }) => {
      const p = await Partner.findOne({
        _id: id,
        revision: x.expectedRevision,
      }).session(s);
      if (!p) throw stale();
      if (x.decision === "verify") {
        if (
          p.applicant === actor ||
          p.expiresAt <= new Date() ||
          p.state === "VERIFIED"
        )
          throw denied();
        if (p.kind === "DOCTOR") {
          const { Credential } = await import("../v3/foundation/models.js");
          if (
            !p.doctorCredential ||
            !(await Credential.exists({
              _id: p.doctorCredential,
              kind: "doctor",
              state: "VERIFIED",
              expiresAt: { $gt: new Date() },
            }).session(s))
          )
            throw denied();
        }
        p.state = "VERIFIED";
      } else {
        if (p.state !== "VERIFIED") throw stale();
        p.state = "SUSPENDED";
      }
      p.reviewer = actor;
      p.revision++;
      await p.save({ session: s });
      return { id, state: p.state, revision: p.revision };
    },
  );
  read("/zones", roll, async () =>
    (await Zone.find().sort({ _id: 1 }).limit(100)).map((v) => ({
      id: v._id,
      title: v.name,
      zone: v._id,
      state: v.pilots.length ? "ENABLED" : "DISABLED",
      detail: v.pilots.join(", "),
      revision: v.revision,
    })),
  );
  write(
    "/zones",
    roll,
    z
      .object({
        zone: pinV4,
        name: z.string().trim().min(3).max(80),
        reason: reasonV4,
      })
      .strict(),
    async (x, { s }) => {
      const [v] = await Zone.create(
        [{ _id: x.zone, name: x.name, pilots: [] }],
        { session: s },
      );
      return { id: v._id, state: "DISABLED", revision: v.revision };
    },
  );
  write(
    "/rollouts",
    roll,
    changeV4
      .extend({ zone: pinV4, pilot: z.enum(pilotNames), active: z.boolean() })
      .strict(),
    async (x, { s }) => {
      const v = await Zone.findOne({
        _id: x.zone,
        revision: x.expectedRevision,
      }).session(s);
      if (!v) throw stale();
      v.pilots = x.active
        ? [...new Set([...v.pilots, x.pilot])]
        : v.pilots.filter((p) => p !== x.pilot);
      v.revision++;
      await v.save({ session: s });
      return {
        id: v._id,
        state: x.active ? "ENABLED" : "DISABLED",
        revision: v.revision,
      };
    },
  );
  read("/metrics", ops, metrics);
  read("/incidents", ops, async () => {
    const rows = await V4SosIncident.find()
      .select(
        "zonePinCode ambulanceStatus doctorStatus cancelRequested createdAt revision",
      )
      .sort({ createdAt: -1 })
      .limit(100);
    return Promise.all(
      rows.map(async (i) => {
        const c = await CaseControl.findById(i._id);
        return {
          id: String(i._id),
          title: "SOS " + String(i._id).slice(-8),
          zone: i.zonePinCode,
          state:
            c?.state ??
            (i.cancelRequested ? "CANCEL_REQUESTED" : i.ambulanceStatus),
          revision: i.revision,
          owner: c?.owner ?? "Unassigned",
          createdAt: i.createdAt.toISOString(),
          detail:
            "Ambulance " +
            i.ambulanceStatus +
            " · Doctor " +
            i.doctorStatus +
            " · Ack due " +
            new Date(+i.createdAt + 120000).toISOString(),
        };
      }),
    );
  });
  write(
    "/incidents/:id/assign",
    ops,
    changeV4
      .extend({ partner: idV4, kind: z.enum(["AMBULANCE", "DOCTOR"]) })
      .strict(),
    async (x, { id, actor, s }) => {
      const i = await V4SosIncident.findOne({
        _id: id,
        revision: x.expectedRevision,
        cancelRequested: false,
      }).session(s);
      if (!i) throw stale();
      await enabled(i.zonePinCode, "sos", s);
      const p = await verifiedPartner(x.partner, i.zonePinCode, x.kind, s),
        field = x.kind === "DOCTOR" ? "doctor" : "partner";
      const c = await CaseControl.findById(id).session(s);
      if (
        c?.[field] ||
        ["FAILED", "CLOSED", "CANCELLED"].includes(c?.state ?? "")
      )
        throw stale();
      const capacity = await CaseControl.countDocuments({
        [field]: x.partner,
        state: { $nin: ["FAILED", "CANCELLED", "CLOSED"] },
      }).session(s);
      if (capacity >= (p.capacity ?? 1)) throw stale();
      await Partner.updateOne(
        { _id: p._id },
        { $inc: { __v: 1 } },
        { session: s },
      );
      await CaseControl.updateOne(
        { _id: id },
        {
          $set: {
            [field]: x.partner,
            owner: actor,
            zone: i.zonePinCode,
            origin: "SIMULATED",
            deadline: new Date(+i.createdAt + 120000),
            revision: i.revision + 1,
          },
          $setOnInsert: { createdAt: i.createdAt, state: "REQUESTED" },
        },
        { upsert: true, session: s },
      );
      if (x.kind === "DOCTOR" && i.passportConsentId)
        await V4PassportConsent.updateOne(
          {
            _id: i.passportConsentId,
            patientId: i.patientId,
            sosIncidentId: id,
            state: "ACTIVE",
            responderId: "pending-assigned-responder",
            expiresAt: { $gt: new Date() },
          },
          { $set: { responderId: x.partner, responderLabel: p.name } },
          { session: s },
        );
      i.revision++;
      await i.save({ session: s });
      return { id, state: "REQUESTED", revision: i.revision };
    },
  );
  read("/exceptions", ops, async () =>
    (
      await Work.find({
        state: { $in: ["QUARANTINED", "CLARIFICATION", "CUSTODY_EXCEPTION"] },
      })
        .sort({ updatedAt: -1 })
        .limit(100)
    ).map((r) => ({
      id: String(r._id),
      title: r.title,
      state: r.state,
      revision: r.revision,
      zone: r.zone,
    })),
  );
  read("/donations", ops, async () =>
    (
      await V4Donation.find({ status: "SCREENING" })
        .select("_id revision createdAt")
        .limit(100)
    ).map((d) => ({
      id: String(d._id),
      title: "Donation " + String(d._id).slice(-8),
      state: "SCREENING",
      revision: d.revision,
    })),
  );
  write(
    "/donations/:id/assign",
    ops,
    changeV4.extend({ store: idV4, zone: pinV4, partner: idV4 }).strict(),
    async (x, { id, s }) => {
      const d = await V4Donation.findOne({
        _id: id,
        revision: x.expectedRevision,
        status: "SCREENING",
      }).session(s);
      if (!d) throw stale();
      await enabled(x.zone, "donations", s);
      await verifiedPartner(x.partner, x.zone, "NGO", s);
      if (
        !(await PharmacyAccount.exists({
          storeId: x.store,
          status: "active",
          credentialGoverned: true,
          clinicalApproved: true,
          credentialValidUntil: { $gt: new Date() },
        }).session(s))
      )
        throw denied();
      const [w] = await Work.create(
        [
          {
            kind: "donation-reviews",
            source: id,
            patient: d.patientId,
            store: x.store,
            zone: x.zone,
            partner: x.partner,
            title: "Pack " + id.slice(-8),
          },
        ],
        { session: s },
      );
      d.revision++;
      await d.save({ session: s });
      return { id: String(w._id), state: w.state, revision: w.revision };
    },
  );
  read("/ayush", verify, async () =>
    (
      await Work.find({
        kind: "ayush",
        state: { $in: ["REVIEWED", "PUBLISHED"] },
      }).limit(100)
    ).map((w) => ({
      id: String(w._id),
      title: w.title,
      state: w.state,
      zone: w.zone,
      revision: w.revision,
      actions: [w.state === "REVIEWED" ? "publish" : "suspend"],
    })),
  );
  write(
    "/ayush/:id/decision",
    verify,
    changeV4.extend({ decision: z.enum(["publish", "suspend"]) }).strict(),
    async (x, { id, actor, s }) => {
      const w = await Work.findOne({
        _id: id,
        kind: "ayush",
        state: x.decision === "publish" ? "REVIEWED" : "PUBLISHED",
        revision: x.expectedRevision,
      }).session(s);
      if (!w) throw stale();
      if (x.decision === "publish") {
        await enabled(w.zone, "ayush", s);
        if (
          !w.owner ||
          w.owner === actor ||
          !w.expiry ||
          w.expiry <= new Date()
        )
          throw denied();
      }
      const state = x.decision === "publish" ? "APPROVED" : "SUSPENDED";
      const updated = await V4AyushItem.updateOne(
        { _id: w.source },
        {
          $set: {
            approvalStatus: state,
            suspensionReason: state === "SUSPENDED" ? x.reason : null,
          },
        },
        { session: s },
      );
      if (!updated.matchedCount) throw stale();
      w.state = x.decision === "publish" ? "PUBLISHED" : "SUSPENDED";
      w.revision++;
      await w.save({ session: s });
      return { id, state: w.state, revision: w.revision };
    },
  );
  read("/claims", claims, async () =>
    (
      await V4InsuranceClaim.find()
        .select("status amountPaise revision")
        .limit(100)
    ).map((c) => ({
      id: String(c._id),
      title: "Claim " + String(c._id).slice(-8),
      state: c.status,
      revision: c.revision,
      detail: "Requested " + c.amountPaise + " paise",
    })),
  );
  r.get(
    "/history/:id",
    route(async (req, res) => {
      if (!caps(res).includes(privacy)) throw denied();
      const id = checked(idV4, req.params.id);
      res.json(
        await History.find({ entityId: id })
          .select("action revision at -_id")
          .sort({ at: -1 })
          .limit(100),
      );
    }),
  );
  return r;
}
