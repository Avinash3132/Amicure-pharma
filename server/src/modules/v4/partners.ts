import { detectPrescriptionMime } from "@amicure/shared";
import { Credential, Consultation } from "../v3/foundation/models";
import { ingestVerifiedAmendment } from "../v3/foundation/provider-intake";
import { getStorageProvider } from "../../providers";
import { collectionProof } from "./proofs";
import { createHmac, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { idV4, revisionV4 } from "@amicure/shared";
import { checked, route } from "../v3/foundation/http";
import {
  V4Donation,
  V4InsuranceClaim,
  V4SosIncident,
  V4PassportConsent,
  V4EmergencyPassport,
  V4VisitBooking,
} from "../v2/customer/v4/models";
import { V4LogisticsTask } from "../v2/rider/v4-tasks.service";
import { mutate } from "../v2/admin/service";
import { Partner, CaseControl, Work, History, EvidenceGrant } from "./models";
import { verifiedPartner } from "./community";
import { denied, stale, note, simulation, unavailable } from "./policy";
import { V2Order } from "../v2/orders/models";
const eventInput = z
  .object({
    id: z.string().uuid(),
    entity: idV4,
    revision: revisionV4,
    type: z.enum([
      "ACKNOWLEDGED",
      "EN_ROUTE",
      "ARRIVED",
      "CLOSED",
      "FAILED",
      "COLLECTED",
      "RECEIVED",
      "ACCEPTED",
      "QUARANTINED",
      "NEEDS_INFO",
      "APPROVED",
      "REJECTED",
      "SETTLED",
    ]),
    evidence: z.string().trim().min(4).max(100),
  })
  .strict();
export function validSignature(
  key: string,
  ts: string,
  raw: Buffer,
  signature: string,
  now = Date.now(),
) {
  if (
    key.length < 32 ||
    !/^\d{13}$/.test(ts) ||
    Math.abs(now - Number(ts)) > 120000 ||
    !/^[a-f0-9]{64}$/.test(signature)
  )
    return false;
  return timingSafeEqual(
    createHmac("sha256", key)
      .update(ts + ".")
      .update(raw)
      .digest(),
    Buffer.from(signature, "hex"),
  );
}
export function partnerRoutes() {
  const r = Router();
  r.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  r.use((req, res, next) => {
    if (!simulation()) return next(unavailable());
    const principal = req.get("X-Community-Partner") ?? "",
      ts = req.get("X-Community-Time") ?? "",
      sig = req.get("X-Community-Signature") ?? "";
    let keys: Record<string, string>;
    try {
      keys = JSON.parse(process.env.COMMUNITY_SIMULATOR_KEYS ?? "{}");
    } catch {
      return next(unavailable());
    }
    const key = Object.hasOwn(keys, principal) ? keys[principal] : undefined;
    const body = (req as typeof req & { rawBody?: Buffer }).rawBody;
    if (
      !idV4.safeParse(principal).success ||
      typeof key !== "string" ||
      !body ||
      !validSignature(
        key,
        ts,
        Buffer.concat([Buffer.from(req.path + "\n"), body]),
        sig,
      )
    )
      return next(denied());
    res.locals.partnerId = principal;
    next();
  });
  r.post(
    "/visit-prescription",
    route(async (req, res) => {
      const x = checked(
        z
          .object({
            eventId: z.string().uuid(),
            visit: idV4,
            documentRevision: revisionV4,
            issuedAt: z.string().datetime(),
            document: z.string().max(250),
          })
          .strict(),
        req.body,
      );
      const principal = res.locals.partnerId;
      const v = await V4VisitBooking.findOne({
        _id: x.visit,
        status: { $in: ["CONFIRMED", "REQUESTED", "COMPLETED"] },
      });
      const p = await Partner.findOne({
        _id: principal,
        kind: "DOCTOR",
        state: "VERIFIED",
        expiresAt: { $gt: new Date() },
      });
      if (
        !v ||
        !p ||
        p.zone !== v.zonePinCode ||
        p.doctorCredential !== v.doctorId ||
        !(await Credential.exists({
          _id: p.doctorCredential,
          state: "VERIFIED",
          kind: "doctor",
          expiresAt: { $gt: new Date() },
        }))
      )
        throw denied();
      const c = await Consultation.findOne({
        patient: v.patientId,
        doctor: p.doctorCredential,
        providerName: "community/" + p.id,
        providerRef: v.id,
      });
      if (
        !c?.boundPrescription ||
        !x.document.startsWith("prescriptions/" + v.patientId + "/") ||
        x.document.includes("..") ||
        Math.abs(Date.now() - Date.parse(x.issuedAt)) > 120000
      )
        throw denied();
      // A signed doctor event certifies the consultation. The original is independently reviewed by pharmacy.
      const raw = await getStorageProvider().getObject(x.document);
      if (
        !raw.length ||
        raw.length > 8 * 1024 * 1024 ||
        !detectPrescriptionMime(raw)
      )
        throw stale();
      await Consultation.updateOne(
        { _id: c.id, state: "CONFIRMED" },
        { $set: { state: "COMPLETED", completedAt: new Date(x.issuedAt) } },
      );
      const state = await ingestVerifiedAmendment(
        {
          verifiedEvent: async () => ({
            eventId: x.eventId,
            appointmentRef: v.id,
            patient: v.patientId,
            doctor: v.doctorId,
            revision: x.documentRevision,
            issuedAt: new Date(x.issuedAt),
            privateDocumentRef: x.document,
          }),
        },
        c.providerName,
        Buffer.alloc(0),
        {},
        String(c.boundPrescription),
      );
      if (state === "APPLIED")
        await V4VisitBooking.updateOne(
          { _id: v.id, status: { $in: ["REQUESTED", "CONFIRMED"] } },
          {
            $set: {
              status: "COMPLETED",
              linkedV3PrescriptionId: String(c.boundPrescription),
            },
            $inc: { revision: 1 },
          },
        );
      res.json({ state, documentRevision: x.documentRevision });
    }),
  );
  r.post(
    "/events",
    route(async (req, res) => {
      const x = checked(eventInput, req.body),
        principal = res.locals.partnerId;
      const p = await Partner.findOne({
        _id: principal,
        state: "VERIFIED",
        expiresAt: { $gt: new Date() },
      });
      if (!p) throw denied();
      const result = await mutate(
        {
          userId: "partner:" + principal,
          role: "partner",
          correlationId: x.id,
        },
        x.id,
        "community.callback",
        x,
        async (s) => {
          await verifiedPartner(principal, p.zone, p.kind, s);
          let revision = 0;
          if (p.kind === "DOCTOR" || p.kind === "AMBULANCE") {
            const field = p.kind === "DOCTOR" ? "doctor" : "partner",
              leg = p.kind === "DOCTOR" ? "doctorStatus" : "ambulanceStatus";
            const c = await CaseControl.findOne({
              _id: x.entity,
              [field]: principal,
              zone: p.zone,
            }).session(s);
            const i = await V4SosIncident.findOne({
              _id: x.entity,
              zonePinCode: p.zone,
              revision: x.revision,
              cancelRequested: false,
            }).session(s);
            if (!c || !i) throw denied();
            const next: Record<string, string[]> = {
              REQUESTED: ["ACKNOWLEDGED", "FAILED"],
              ACKNOWLEDGED: ["EN_ROUTE", "FAILED"],
              EN_ROUTE: ["ARRIVED", "FAILED"],
              ARRIVED: ["CLOSED"],
            };
            if (!next[i[leg]]?.includes(x.type)) throw stale();
            i[leg] = x.type as typeof i.ambulanceStatus;
            i.partnerConfirmed = true;
            i.lastVerifiedAt = new Date();
            i.revision++;
            if (x.type === "ARRIVED" && !c.firstArrival)
              c.firstArrival = new Date();
            const legs = [
              ...(c.partner ? [i.ambulanceStatus] : []),
              ...(c.doctor ? [i.doctorStatus] : []),
            ];
            c.state = legs.every((l) => ["CLOSED", "FAILED"].includes(l))
              ? legs.includes("CLOSED")
                ? "CLOSED"
                : "FAILED"
              : legs.includes("ARRIVED")
                ? "ARRIVED"
                : x.type === "CLOSED"
                  ? "ACKNOWLEDGED"
                  : x.type;
            c.revision = i.revision;
            await c.save({ session: s });
            await i.save({ session: s });
            revision = i.revision;
            if (["CLOSED", "FAILED"].includes(c.state))
              await V4PassportConsent.updateMany(
                { sosIncidentId: x.entity, state: "ACTIVE" },
                { $set: { state: "REVOKED", revokedAt: new Date() } },
                { session: s },
              );
          } else if (p.kind === "NGO") {
            const w = await Work.findOne({
              kind: "donation-reviews",
              source: x.entity,
              partner: principal,
              zone: p.zone,
              state: "APPROVED",
            }).session(s);
            const d = await V4Donation.findOne({
              _id: x.entity,
              revision: x.revision,
            }).session(s);
            if (!w || !d) throw denied();
            const task =
              d.logisticsTaskId &&
              (await V4LogisticsTask.findOne({
                _id: d.logisticsTaskId,
                partnerId: principal,
              }).session(s));
            if (!task || (!task.sealIntact && x.type !== "QUARANTINED"))
              throw stale();
            if (
              x.type === "COLLECTED" &&
              d.status === "PICKUP_SCHEDULED" &&
              ["IN_CUSTODY", "AT_DESTINATION", "HANDED_OVER"].includes(
                task.state,
              )
            )
              d.status = "PICKED_UP";
            else if (
              x.type === "RECEIVED" &&
              d.status === "PICKED_UP" &&
              task.state === "HANDED_OVER"
            )
              d.status = "RECEIVED";
            else if (
              x.type === "ACCEPTED" &&
              d.status === "RECEIVED" &&
              task.state === "HANDED_OVER"
            ) {
              d.status = "ACCEPTED";
              d.acknowledgementId = "ACK-" + d.id;
              d.acknowledgementText =
                "Non-tax acknowledgement of partner receipt.";
            } else if (
              x.type === "QUARANTINED" &&
              ["PICKUP_SCHEDULED", "PICKED_UP", "RECEIVED"].includes(d.status)
            )
              d.status = "QUARANTINE_CHECK";
            else throw stale();
            d.revision++;
            await d.save({ session: s });
            revision = d.revision;
          } else if (p.kind === "INSURER") {
            const c = await V4InsuranceClaim.findOne({
              _id: x.entity,
              revision: x.revision,
              partnerId: principal,
            }).session(s);
            if (!c) throw denied();
            const next: Record<string, string[]> = {
              SUBMITTED: ["NEEDS_INFO", "REJECTED", "APPROVED"],
              NEEDS_INFO: ["REJECTED", "APPROVED"],
              APPROVED: ["SETTLED"],
            };
            if (!next[c.status]?.includes(x.type)) throw stale();
            if (
              c.status === "NEEDS_INFO" &&
              x.type === "APPROVED" &&
              !(await Work.exists({
                kind: "evidence-requests",
                source: x.entity,
                partner: principal,
                state: "RELEASED",
              }).session(s))
            )
              throw stale();
            c.status = x.type as typeof c.status;
            if (c.status === "SETTLED") c.settledPaise = c.amountPaise;
            c.revision++;
            await c.save({ session: s });
            revision = c.revision;
          } else throw denied();
          await note(
            s,
            principal,
            x.entity,
            revision,
            "partner." + x.type.toLowerCase(),
            x.evidence,
            "admin:community.dispatch",
          );
          return { id: x.entity, revision, state: x.type };
        },
      );
      res.json(result);
    }),
  );
  r.post(
    "/passport",
    route(async (req, res) => {
      const { incident } = checked(
        z.object({ incident: idV4 }).strict(),
        req.body,
      );
      const principal = res.locals.partnerId;
      try {
        const c = await CaseControl.findOne({
          _id: incident,
          doctor: principal,
          state: { $nin: ["CLOSED", "CANCELLED", "FAILED"] },
        });
        const i = await V4SosIncident.findOne({
          _id: incident,
          cancelRequested: false,
          doctorStatus: { $in: ["ACKNOWLEDGED", "EN_ROUTE", "ARRIVED"] },
        });
        const p = await Partner.findOne({
          _id: principal,
          kind: "DOCTOR",
          state: "VERIFIED",
          expiresAt: { $gt: new Date() },
        });
        if (!c || !i || !p) throw denied();
        const { Credential } = await import("../v3/foundation/models.js");
        if (
          !(await Credential.exists({
            _id: p.doctorCredential,
            kind: "doctor",
            state: "VERIFIED",
            expiresAt: { $gt: new Date() },
          }))
        )
          throw denied();
        const g = await V4PassportConsent.findOne({
          _id: i.passportConsentId,
          patientId: i.patientId,
          sosIncidentId: incident,
          responderId: principal,
          state: "ACTIVE",
          expiresAt: { $gt: new Date() },
        });
        if (!g) throw denied();
        const record = await V4EmergencyPassport.findOne({
          patientId: i.patientId,
        });
        if (!record) throw denied();
        const fields = g.sharedFields.filter((f) =>
          ["bloodGroup", "allergies", "currentMedicines"].includes(f),
        );
        await History.create({
          actor: principal,
          entityId: incident,
          revision: i.revision,
          action: "passport.allowed",
          reason: "Assigned responder access",
        });
        res.json(Object.fromEntries(fields.map((f) => [f, record[f]])));
      } catch (error) {
        await History.create({
          actor: principal,
          entityId: incident,
          action: "passport.denied",
          reason: "Responder access denied",
        });
        throw error;
      }
    }),
  );
  r.post(
    "/handover-proof",
    route(async (req, res) => {
      const { donation } = checked(
          z.object({ donation: idV4 }).strict(),
          req.body,
        ),
        principal = res.locals.partnerId;
      if (
        !(await Partner.exists({
          _id: principal,
          kind: "NGO",
          state: "VERIFIED",
          expiresAt: { $gt: new Date() },
        })) ||
        !(await Work.exists({
          kind: "donation-reviews",
          source: donation,
          partner: principal,
          state: "APPROVED",
        }))
      )
        throw denied();
      const d = await V4Donation.findById(donation);
      if (
        !d?.logisticsTaskId ||
        !(await V4LogisticsTask.exists({
          _id: d.logisticsTaskId,
          partnerId: principal,
          state: "AT_DESTINATION",
          sealIntact: true,
          proofExpiresAt: { $gt: new Date() },
        }))
      )
        throw denied();
      await History.create({
        actor: principal,
        entityId: donation,
        action: "custody.receipt_challenge",
        reason: "Assigned NGO handover",
        revision: d.revision,
      });
      res.json({ proof: collectionProof(donation, "handover") });
    }),
  );
  r.post(
    "/evidence",
    route(async (req, res) => {
      const { work } = checked(z.object({ work: idV4 }).strict(), req.body),
        partner = res.locals.partnerId;
      const w = await Work.findOne({
        _id: work,
        partner,
        kind: "evidence-requests",
        state: "RELEASED",
      }).select("+patient");
      if (!w) throw denied();
      const p = await Partner.exists({
        _id: partner,
        state: "VERIFIED",
        kind: "INSURER",
        expiresAt: { $gt: new Date() },
      });
      const grant = await EvidenceGrant.findOne({
        _id: w.grantId,
        patient: w.patient,
        claim: w.source,
        store: w.store,
        order: w.orderId,
        partner,
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      });
      if (
        !p ||
        !grant ||
        w.requestedFields.some((f) => !grant.fields.includes(f))
      )
        throw denied();
      const order = await V2Order.findOne({
        _id: w.orderId,
        storeId: w.store,
        customerId: w.patient,
      });
      if (!order) throw denied();
      await History.create({
        actor: partner,
        entityId: work,
        revision: w.revision,
        action: "evidence.read",
        reason: "Scoped insurer evidence",
      });
      res.json(
        Object.fromEntries(
          w.requestedFields
            .filter((f) => ["payablePaise", "orderState"].includes(f))
            .map((f) => [
              f,
              f === "payablePaise" ? order.totals.payablePaise : order.state,
            ]),
        ),
      );
    }),
  );
  return r;
}
