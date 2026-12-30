import { Consultation } from "../v3/foundation/models";
import { basketHash } from "../v2/pharmacist/service";
import { collectionProof } from "./proofs";
import { Router } from "express";
import { createHash } from "node:crypto";
import { z } from "zod";
import { COMMUNITY_V4, idV4, revisionV4, pinV4 } from "@amicure/shared";
import { route, checked } from "../v3/foundation/http";
import { readIdempotencyKey } from "../idempotency/service";
import { mutate } from "../v2/admin/service";
import { V2Customer, V2CustomerSession } from "../v2/customer/models";
import { V2Order } from "../v2/orders/models";
import {
  V4InsuranceClaim,
  V4Donation,
  V4RefillDraft,
  V4VisitBooking,
} from "../v2/customer/v4/models";
import { V4LogisticsTask } from "../v2/rider/v4-tasks.service";
import { Work, EvidenceGrant } from "./models";
import { denied, enabled, note, simulation, stale } from "./policy";
import { verifiedPartner } from "./community";
import type { ClientSession } from "mongoose";
export function patientGovernance() {
  const r = Router();
  r.get("/status", (_req, res) =>
    res.json({
      contract: COMMUNITY_V4,
      mode: simulation() ? "local_simulation" : "disabled",
      permissions: ["self"],
    }),
  );
  r.use((req, _res, next) => {
    if (
      ![
        "/evidence-grants",
        "/evidence-revocations",
        "/community-pickups",
        "/refill-reviews",
        "/visit-referrals",
      ].includes(req.path)
    )
      return next();
    const p = req.portalIdentity;
    if (!p || !idV4.safeParse(p.sessionId).success) return next(denied());
    Promise.all([
      V2Customer.exists({ _id: p.userId, status: "active" }),
      V2CustomerSession.exists({
        _id: p.sessionId,
        customerId: p.userId,
        expiresAt: { $gt: new Date() },
        usedAt: null,
        revokedAt: null,
      }),
    ]).then((v) => next(v.every(Boolean) ? undefined : denied()), next);
  });
  function command<T extends z.ZodTypeAny>(
    path: string,
    schema: T,
    action: (
      patient: string,
      x: z.infer<T>,
      s: ClientSession,
    ) => Promise<unknown>,
  ) {
    r.post(
      path,
      route(async (req, res) => {
        const x = checked(schema, req.body),
          patient = req.portalIdentity!.userId;
        res.json(
          await mutate(
            {
              userId: "patient:" + patient,
              role: "customer",
              correlationId: "community",
            },
            readIdempotencyKey(req),
            "community:" + path,
            x,
            (s) => action(patient, x, s),
          ),
        );
      }),
    );
  }
  command(
    "/visit-referrals",
    z
      .object({
        visit: idV4,
        order: idV4,
        partner: idV4,
        expectedRevision: revisionV4,
      })
      .strict(),
    async (patient, x, s) => {
      const v = await V4VisitBooking.findOne({
        _id: x.visit,
        patientId: patient,
        status: { $in: ["REQUESTED", "CONFIRMED"] },
        revision: x.expectedRevision,
      }).session(s);
      const o = await V2Order.findOne({
        _id: x.order,
        customerId: patient,
        state: "PENDING_PRESCRIPTION",
        holdExpiresAt: { $gt: new Date() },
      }).session(s);
      if (!v || !o?.prescriptionId) throw denied();
      await enabled(v.zonePinCode, "visits", s);
      const p = await verifiedPartner(x.partner, v.zonePinCode, "DOCTOR", s);
      if (v.doctorId !== p.doctorCredential) throw denied();
      const [c] = await Consultation.create(
        [
          {
            patient,
            doctor: p.doctorCredential,
            providerName: "community/" + p.id,
            providerRef: v.id,
            state: "CONFIRMED",
            boundPrescription: o.prescriptionId,
          },
        ],
        { session: s },
      );
      v.revision++;
      await v.save({ session: s });
      await note(
        s,
        patient,
        v.id,
        v.revision,
        "visit.referral_bound",
        "Patient assigned the visit to their existing order",
        String(o.storeId),
      );
      return { id: v.id, consultation: c.id, revision: v.revision };
    },
  );
  command(
    "/refill-reviews",
    z
      .object({
        draft: idV4,
        order: idV4,
        expectedRevision: revisionV4,
        payablePaise: z.number().int().nonnegative(),
      })
      .strict(),
    async (patient, x, s) => {
      const d = await V4RefillDraft.findOne({
        _id: x.draft,
        patientId: patient,
        status: "CONFIRMED",
        revision: x.expectedRevision,
      }).session(s);
      const o = await V2Order.findOne({
        _id: x.order,
        customerId: patient,
        state: "PENDING_PRESCRIPTION",
        holdExpiresAt: { $gt: new Date() },
      }).session(s);
      if (
        !d ||
        !o?.prescriptionId ||
        o.items.length !== 1 ||
        String(o.items[0].medicineId) !== d.selectedMedicineId ||
        o.items[0].quantity !== d.selectedQuantity ||
        x.payablePaise !== o.totals.payablePaise
      )
        throw stale();
      await enabled(o.address.zipCode, "voice", s);
      const w = await Work.findOneAndUpdate(
        { kind: "work-items", source: d.id, orderId: o.id },
        {
          $set: {
            patient,
            store: String(o.storeId),
            zone: o.address.zipCode,
            title: "Confirmed refill " + d.id.slice(-8),
            basket: basketHash(o.items),
            payablePaise: x.payablePaise,
            state: "PENDING_REVIEW",
          },
          $inc: { revision: 1 },
        },
        { session: s, upsert: true, new: true },
      );
      d.revision++;
      await d.save({ session: s });
      await note(
        s,
        patient,
        w.id,
        w.revision,
        "refill.confirmed",
        "Patient confirmed current basket and payable",
        String(o.storeId),
      );
      return { id: w.id, state: w.state, revision: w.revision };
    },
  );
  command(
    "/evidence-grants",
    z
      .object({
        claim: idV4,
        order: idV4,
        partner: idV4,
        zone: pinV4,
        fields: z
          .array(z.enum(["payablePaise", "orderState"]))
          .min(1)
          .max(2),
        expiresAt: z.string().datetime(),
        expectedRevision: revisionV4,
      })
      .strict(),
    async (patient, x, s) => {
      await enabled(x.zone, "insurance", s);
      await verifiedPartner(x.partner, x.zone, "INSURER", s);
      const c = await V4InsuranceClaim.findOne({
          _id: x.claim,
          patientId: patient,
          revision: x.expectedRevision,
          status: { $in: ["SUBMITTED", "NEEDS_INFO"] },
        }).session(s),
        o = await V2Order.findOne({
          _id: x.order,
          customerId: patient,
        }).session(s);
      if (!c || !o || (c.partnerId && c.partnerId !== x.partner))
        throw denied();
      const expiry = new Date(x.expiresAt);
      if (+expiry <= Date.now() || +expiry > Date.now() + 86400000)
        throw stale();
      c.partnerId = x.partner;
      c.revision++;
      await c.save({ session: s });
      const [g] = await EvidenceGrant.create(
        [
          {
            patient,
            claim: x.claim,
            order: x.order,
            partner: x.partner,
            store: String(o.storeId),
            fields: x.fields,
            expiresAt: expiry,
          },
        ],
        { session: s },
      );
      await Work.findOneAndUpdate(
        { kind: "evidence-requests", source: x.claim },
        {
          $set: {
            orderId: x.order,
            partner: x.partner,
            zone: x.zone,
            patient,
            store: String(o.storeId),
            grantId: String(g._id),
            requestedFields: x.fields,
            title: "Claim evidence " + x.claim.slice(-8),
            state: "OPEN",
          },
          $unset: { owner: 1, leaseUntil: 1 },
          $inc: { revision: 1 },
        },
        { session: s, upsert: true },
      );
      await note(
        s,
        patient,
        String(g._id),
        1,
        "consent.granted",
        "Patient selected order fields",
        patient,
      );
      return { grant: String(g._id), revision: c.revision };
    },
  );
  command(
    "/evidence-revocations",
    z.object({ grant: idV4 }).strict(),
    async (patient, x, s) => {
      const g = await EvidenceGrant.findOne({ _id: x.grant, patient }).session(
        s,
      );
      if (!g) throw denied();
      if (!g.revokedAt) {
        g.revokedAt = new Date();
        await g.save({ session: s });
        await note(
          s,
          patient,
          x.grant,
          2,
          "consent.revoked",
          "Patient withdrew consent",
          patient,
        );
      }
      return { state: "REVOKED" };
    },
  );
  command(
    "/community-pickups",
    z
      .object({
        donation: idV4,
        expectedRevision: revisionV4,
        window: z.string().min(5).max(100),
      })
      .strict(),
    async (patient, x, s) => {
      const d = await V4Donation.findOne({
        _id: x.donation,
        patientId: patient,
        revision: x.expectedRevision,
        status: "APPROVED",
      }).session(s);
      const w = await Work.findOne({
        kind: "donation-reviews",
        source: x.donation,
        state: "APPROVED",
      }).session(s);
      if (!d || !w?.partner || !d.sealIntact || d.expiryDate <= new Date())
        throw stale();
      await enabled(w.zone, "donations", s);
      const partner = await verifiedPartner(w.partner, w.zone, "NGO", s);
      const digest = (v: string) =>
        createHash("sha256").update(v).digest("hex");
      const [t] = await V4LogisticsTask.create(
        [
          {
            taskType: "NGO_PICKUP",
            opaqueRef: "DON-" + d.id,
            state: "OFFERED",
            partnerId: w.partner,
            zone: w.zone,
            windowLabel: x.window,
            packageCount: 1,
            sealedPackageId: "PACK-" + d.id,
            handlingCode: "SEALED_DONATION_PACK",
            pickupLabel: "Assigned donor pickup",
            destinationLabel: partner.name,
            pickupProofHash: digest(collectionProof(d.id, "pickup")),
            handoverProofHash: digest(collectionProof(d.id, "handover")),
            proofExpiresAt: new Date(Date.now() + 86400000),
          },
        ],
        { session: s },
      );
      d.status = "PICKUP_SCHEDULED";
      d.logisticsTaskId = t.id;
      d.ngoPartnerName = partner.name;
      d.pickupWindow = x.window;
      d.revision++;
      await d.save({ session: s });
      await note(
        s,
        patient,
        d.id,
        d.revision,
        "donation.scheduled",
        "Patient selected collection window",
        w.partner,
      );
      return {
        id: d.id,
        task: t.id,
        state: d.status,
        revision: d.revision,
        pickupProof: collectionProof(d.id, "pickup"),
      };
    },
  );
  return r;
}
