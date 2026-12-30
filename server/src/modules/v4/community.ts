import { basketHash } from "../v2/pharmacist/service";
import type { ClientSession } from "mongoose";
import { type z } from "zod";
import {
  PortalError,
  type QueueKind,
  type CommunityRow,
  type screenV4,
} from "@amicure/shared";
import { CaseControl, EvidenceGrant, Partner, Work } from "./models";
import {
  V4InsuranceClaim,
  V4Donation,
  V4AyushItem,
  V4SosIncident,
} from "../v2/customer/v4/models";
import { V2Order, V2Prescription } from "../v2/orders/models";
import { PharmacyAccount } from "../v2/pharmacist/models";
import { Credential, RxRevision } from "../v3/foundation/models";
import { denied, enabled, note, stale } from "./policy";
type Session = ClientSession;
export type Staff = { id: string; storeId: string };
export async function currentStaff(a: Staff, s?: Session) {
  if (
    !(await PharmacyAccount.exists({
      _id: a.id,
      storeId: a.storeId,
      role: "pharmacist",
      status: "active",
      clinicalApproved: true,
      credentialGoverned: true,
      credentialValidUntil: { $gt: new Date() },
    }).session(s ?? null))
  )
    throw denied();
}
export async function verifiedPartner(
  id: string,
  zone: string,
  kind: string,
  s: Session,
) {
  const p = await Partner.findOne({
    _id: id,
    zone,
    kind,
    state: "VERIFIED",
    expiresAt: { $gt: new Date() },
  }).session(s);
  if (!p) throw denied();
  if (
    kind === "DOCTOR" &&
    !(await Credential.exists({
      _id: p.doctorCredential,
      kind: "doctor",
      state: "VERIFIED",
      expiresAt: { $gt: new Date() },
    }).session(s))
  )
    throw denied();
  return p;
}
const pilotFor: Record<QueueKind, string> = {
  "donation-reviews": "donations",
  ayush: "ayush",
  "evidence-requests": "insurance",
  "work-items": "visits",
};
const terminal = [
  "APPROVED",
  "QUARANTINED",
  "REJECTED",
  "RELEASED",
  "PUBLISHED",
  "SUSPENDED",
];
export async function loadWork(
  a: Staff,
  id: string,
  kind: QueueKind,
  revision: number,
  s: Session,
) {
  await currentStaff(a, s);
  const row = await Work.findOne({ _id: id, store: a.storeId, kind, revision })
    .select("+patient +evidence")
    .session(s);
  if (!row) throw stale();
  return row;
}
export async function claimWork(
  a: Staff,
  id: string,
  kind: QueueKind,
  revision: number,
  reason: string,
  s: Session,
) {
  const row = await loadWork(a, id, kind, revision, s);
  await enabled(row.zone, pilotFor[kind], s);
  if (
    terminal.includes(row.state) ||
    row.state === "REVIEWED" ||
    (row.leaseUntil && row.leaseUntil > new Date() && row.owner !== a.id)
  )
    throw stale();
  row.owner = a.id;
  row.leaseUntil = new Date(Date.now() + 300000);
  row.state = "CLAIMED";
  row.revision++;
  await row.save({ session: s });
  await note(s, a.id, id, row.revision, "work.claimed", reason, a.storeId);
  return { id, revision: row.revision, state: row.state };
}
function owned(
  row: { state: string; owner?: string | null; leaseUntil?: Date | null },
  actor: string,
) {
  if (
    row.state !== "CLAIMED" ||
    row.owner !== actor ||
    !row.leaseUntil ||
    row.leaseUntil <= new Date()
  )
    throw denied();
}
export async function screenDonation(
  a: Staff,
  id: string,
  x: z.infer<typeof screenV4>,
  s: Session,
) {
  const row = await loadWork(a, id, "donation-reviews", x.expectedRevision, s);
  owned(row, a.id);
  const d = await V4Donation.findOne({
    _id: row.source,
    status: "SCREENING",
  }).session(s);
  if (!d) throw stale();
  if (x.decision === "APPROVE") {
    await enabled(row.zone, "donations", s);
    if (
      !row.partner ||
      !d.piiRemovedConfirmed ||
      !d.sealIntact ||
      d.expiryDate <= new Date() ||
      !d.batchNumber ||
      !d.storageDeclaration.trim() ||
      !x.provenanceChecked ||
      !x.recallChecked ||
      !x.storageChecked ||
      !x.permittedPack
    )
      throw new PortalError(
        "VALIDATION_ERROR",
        "Approval requires a verified eligible pack, policy checks and current partner.",
      );
    await verifiedPartner(row.partner, row.zone, "NGO", s);
  }
  const states = {
    APPROVE: "APPROVED",
    REJECT: "REJECTED",
    QUARANTINE: "QUARANTINED",
    CLARIFY: "CLARIFICATION",
  } as const;
  row.state = states[x.decision];
  row.policy = x.policy;
  row.leaseUntil = undefined;
  row.revision++;
  d.status =
    x.decision === "APPROVE"
      ? "APPROVED"
      : x.decision === "QUARANTINE"
        ? "QUARANTINE_CHECK"
        : x.decision === "REJECT"
          ? "REJECTED"
          : "SCREENING";
  if (x.decision === "REJECT" || x.decision === "QUARANTINE")
    d.rejectionReason = x.reason;
  d.revision++;
  await d.save({ session: s });
  await row.save({ session: s });
  await note(
    s,
    a.id,
    id,
    row.revision,
    "donation." + row.state.toLowerCase(),
    x.reason,
    a.storeId,
  );
  return { id, revision: row.revision, state: row.state };
}
export async function decideWork(
  a: Staff,
  id: string,
  kind: QueueKind,
  rev: number,
  decision: "review" | "release" | "hold",
  reason: string,
  s: Session,
) {
  const row = await loadWork(a, id, kind, rev, s);
  owned(row, a.id);

  if (decision === "hold") row.state = "CLARIFICATION";
  else if (kind === "ayush" && decision === "review") {
    await enabled(row.zone, "ayush", s);
    if (
      !row.evidence ||
      !row.batch ||
      !row.manufacturer ||
      !row.expiry ||
      row.expiry <= new Date() ||
      !(await V4AyushItem.exists({
        _id: row.source,
        approvalStatus: "SUSPENDED",
      }).session(s))
    )
      throw stale();
    row.state = "REVIEWED";
  } else if (kind === "evidence-requests" && decision === "release") {
    await enabled(row.zone, "insurance", s);
    const grant = await EvidenceGrant.findOne({
      _id: row.grantId,
      patient: row.patient,
      claim: row.source,
      order: row.orderId,
      store: a.storeId,
      partner: row.partner,
      expiresAt: { $gt: new Date() },
      revokedAt: null,
    }).session(s);
    if (
      !grant ||
      !row.partner ||
      !row.requestedFields.length ||
      row.requestedFields.some(
        (f) =>
          !grant.fields.includes(f) ||
          !["payablePaise", "orderState"].includes(f),
      )
    )
      throw denied();
    await verifiedPartner(row.partner, row.zone, "INSURER", s);
    const order = await V2Order.findOne({
      _id: row.orderId,
      storeId: a.storeId,
      customerId: row.patient,
    }).session(s);
    if (
      !order ||
      !(await V4InsuranceClaim.exists({
        _id: row.source,
        patientId: row.patient,
        status: "NEEDS_INFO",
      }).session(s))
    )
      throw denied();

    row.state = "RELEASED";
  } else throw stale();
  row.revision++;
  row.leaseUntil = undefined;
  await row.save({ session: s });
  await note(
    s,
    a.id,
    id,
    row.revision,
    "work." + row.state.toLowerCase(),
    reason,
    a.storeId,
  );
  // A local release produces only the approved field set. No insurer transport is configured.
  return { id, revision: row.revision, state: row.state };
}
export async function queue(
  a: Staff,
  kind: QueueKind,
): Promise<CommunityRow[]> {
  await currentStaff(a);
  if (kind === "work-items") {
    const active = await V2Order.find({
      storeId: a.storeId,
      state: "PENDING_PRESCRIPTION",
      holdExpiresAt: { $gt: new Date() },
    })
      .select("prescriptionId version customerId createdAt items")
      .sort({ createdAt: 1 })
      .limit(100);
    const result: CommunityRow[] = [];
    for (const o of active) {
      const rx = await V2Prescription.findOne({
        _id: o.prescriptionId,
        orderId: o._id,
        customerId: o.customerId,
        status: "PENDING_REVIEW",
      });
      if (!rx?.clinicalRevisionId) continue;
      const v = await RxRevision.findOne({
        _id: rx.clinicalRevisionId,
        prescription: rx._id,
        order: o._id,
        store: a.storeId,
        patient: o.customerId,
      });
      if (v)
        result.push({
          id: String(o._id),
          orderId: String(o._id),
          title: "Prescription " + String(o._id).slice(-8),
          state: "PENDING_REVIEW",
          revision: o.version,
          store: a.storeId,
          origin: v.source,
          createdAt: o.createdAt?.toISOString(),
          detail:
            "Open the original in prescription review. Existing stock and review checks apply.",
        });
    }
    const drafts = await Work.find({
      store: a.storeId,
      kind: "work-items",
      state: "PENDING_REVIEW",
    }).limit(100);
    for (const w of drafts) {
      const o = await V2Order.findOne({
        _id: w.orderId,
        storeId: a.storeId,
        state: "PENDING_PRESCRIPTION",
        holdExpiresAt: { $gt: new Date() },
      });
      if (!o) continue;
      const same =
        w.payablePaise === o.totals.payablePaise &&
        w.basket === basketHash(o.items);
      result.push({
        id: w.id,
        orderId: same ? String(o._id) : undefined,
        title: w.title,
        state: same ? "PENDING_REVIEW" : "PATIENT_RECONFIRMATION",
        revision: w.revision,
        store: a.storeId,
        origin: "CONFIRMED_REFILL",
        detail: same
          ? "Confirmed payable " +
            o.totals.payablePaise +
            " paise. Recheck stock, prescription and interactions before approval."
          : "Basket or quote changed. New patient confirmation required.",
      });
    }
    return result;
  }
  const rows = await Work.find({
    store: a.storeId,
    kind,
    $or: [
      { owner: a.id },
      { owner: null },
      { leaseUntil: { $lte: new Date() } },
      { leaseUntil: null },
    ],
  })
    .sort({ updatedAt: -1 })
    .limit(100);
  return Promise.all(
    rows.map(async (r) => {
      const d =
        kind === "donation-reviews"
          ? await V4Donation.findById(r.source).select(
              "medicineName packDescription batchNumber expiryDate quantity sealIntact storageDeclaration status",
            )
          : null;
      const detail = d
        ? [
            d.medicineName,
            d.packDescription,
            "Batch " + d.batchNumber,
            "Qty " + d.quantity,
            "Expiry " + d.expiryDate.toISOString().slice(0, 10),
            d.sealIntact ? "Seal intact" : "Seal broken",
            d.storageDeclaration,
            "Custody: " + d.status,
          ].join(" · ")
        : kind === "ayush"
          ? [r.manufacturer, r.batch, r.expiry?.toISOString().slice(0, 10)]
              .filter(Boolean)
              .join(" · ")
          : r.requestedFields.join(", ");
      const mine =
        r.owner === a.id && r.leaseUntil && r.leaseUntil > new Date();
      return {
        id: String(r._id),
        title: r.title,
        state: r.state,
        store: r.store,
        zone: r.zone,
        revision: r.revision,
        createdAt: r.createdAt.toISOString(),
        owner:
          r.owner === a.id
            ? "You"
            : r.leaseUntil && r.leaseUntil > new Date()
              ? "Assigned"
              : "Unassigned",
        detail,
        actions:
          terminal.includes(r.state) || r.state === "REVIEWED"
            ? []
            : mine
              ? kind === "donation-reviews"
                ? ["approve", "clarify", "quarantine", "reject"]
                : kind === "ayush"
                  ? ["review", "hold"]
                  : ["release", "hold"]
              : ["claim"],
      };
    }),
  );
}
export function responseStats(minutes: number[]) {
  const sorted = [...minutes].sort((a, b) => a - b),
    n = sorted.length;
  const median = n
    ? (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2
    : null;
  return {
    count: n,
    median,
    p90: n ? sorted[Math.ceil(0.9 * n) - 1] : null,
    underTarget: median === null ? null : median < 60,
  };
}
export async function metrics() {
  const cases = await CaseControl.find().lean();
  const unassigned = await V4SosIncident.countDocuments({
    _id: { $nin: cases.map((c) => c._id) },
    cancelRequested: false,
  });
  const summarize = (origin: string) => {
    const rows = cases.filter((c) => c.origin === origin);
    return {
      ...responseStats(
        rows
          .filter((c) => c.firstArrival)
          .map((c) => (Number(c.firstArrival) - Number(c.createdAt)) / 60000),
      ),
      unresolved:
        (origin === "SIMULATED" ? unassigned : 0) +
        rows.filter(
          (c) =>
            !c.firstArrival &&
            !["CANCELLED", "FAILED", "CLOSED"].includes(c.state!),
        ).length,
      cancelled: rows.filter((c) => c.state === "CANCELLED").length,
      failed: rows.filter((c) => c.state === "FAILED").length,
    };
  };
  return {
    live: summarize("LIVE"),
    simulation: summarize("SIMULATED"),
    quarantines: await Work.countDocuments({ state: "QUARANTINED" }),
    acceptedDonations: await V4Donation.countDocuments({
      status: "ACCEPTED",
      acknowledgementId: { $ne: null },
    }),
    decidedClaims: await V4InsuranceClaim.countDocuments({
      status: { $in: ["APPROVED", "SETTLED", "REJECTED"] },
    }),
  };
}
