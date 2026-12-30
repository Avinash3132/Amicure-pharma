// Single-process synthetic adapter. No database writes, order commands, provider callbacks or patient uploads.
import { randomUUID } from "node:crypto";
import {
  PortalError,
  medicineFields,
  type ClinicalMetrics,
  type Candidate,
  type Fields,
  type ReviewDecision,
  type ReviewDetail,
  type ReviewRow,
  type ThreadMessage,
  type TicketRow,
} from "@amicure/shared";
import { evaluateDdi } from "../../v2/customer/ddi.service";
import { clinical, type PharmacyActor } from "../../v2/pharmacist/common";

const sourceFields: Fields = {
  name: "Sample A",
  composition: "Training compound",
  strength: "10",
  unit: "mg",
  form: "tablet",
  directions: "Training directions A",
};
const { directions: _directions, ...identity } = sourceFields;
const candidates: Candidate[] = [
  { id: "training-a10", label: "Sample A · 10 mg tablet", fields: identity },
  {
    id: "training-a20",
    label: "Sample A · 20 mg tablet",
    fields: { ...identity, strength: "20" },
  },
  {
    id: "training-c10",
    label: "Sample A · 10 mg capsule",
    fields: { ...identity, form: "capsule" },
  },
];
type RecordRow = Omit<ReviewRow, "unread" | "owner"> & {
  owner: string | null;
  leaseUntil: number;
  seen: Set<string>;
  raw: Fields;
  patient: string;
};
type Ticket = Omit<TicketRow, "mine" | "unread"> & {
  owner: string | null;
  messages: ThreadMessage[];
  read: number;
  consentUntil: number;
  receipts: Map<string, { text: string; id: string }>;
};
const conflict = () =>
  new PortalError(
    "VERSION_CONFLICT",
    "This task changed. Refresh and check the current assignment.",
  );
const forbidden = () =>
  new PortalError(
    "FORBIDDEN",
    "Current assignment does not permit this action.",
  );
const invalid = (message: string) =>
  new PortalError("VALIDATION_ERROR", message);
const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
export class ClinicalDemo {
  private reviews = new Map<string, RecordRow>();
  private originals = new Map<string, Readonly<Fields>[]>();
  private providerEvents = new Map<
    string,
    { revision: number; fields: Fields }
  >();

  private tickets = new Map<string, Ticket>();
  private pickupTimes: number[] = [];
  private revokedContexts = new Set<string>();
  private decisions: {
    id: string;
    revision: number;
    reviewer: string;
    raw: Fields;
    decision: ReviewDecision;
    at: number;
  }[] = [];
  private audit: {
    action: string;
    id: string;
    actor: string;
    at: number;
    reason?: string;
  }[] = [];
  constructor(
    private store: string,
    private now = Date.now,
  ) {
    const start = now();
    for (const [index, ocr] of (
      ["SUCCEEDED", "FAILED", "PROCESSING", "SUCCEEDED"] as const
    ).entries()) {
      const id = "RX-" + (201 + index);
      this.originals.set(id, [
        Object.freeze({
          ...sourceFields,
          directions: index === 2 ? "" : sourceFields.directions,
        }),
      ]);
      this.reviews.set(id, {
        id,
        leg: "F-" + (701 + index),
        patient: "Training patient " + (index + 1),
        created: start - (34 - index * 7) * 60000,
        sourceRevision: 1,
        version: 1,
        status: "PENDING_REVIEW",
        ocr,
        source: index === 3 ? "Provider fixture" : "Upload",
        owner: null,
        leaseUntil: 0,
        seen: new Set(),
        raw:
          ocr === "SUCCEEDED"
            ? { ...sourceFields, strength: "1O" }
            : (Object.fromEntries(
                medicineFields.map((k) => [k, ""]),
              ) as Fields),
      });
    }
    for (const [index, language] of ["English", "Hindi"].entries()) {
      const id = "H-" + (101 + index);
      this.tickets.set(id, {
        id,
        language,
        priority: index ? "Standard" : "Follow-up",
        queued: start - (22 - index * 10) * 60000,
        version: 1,
        state: "QUEUED",
        owner: null,
        read: 0,
        consentUntil: start + 3600000,
        receipts: new Map(),
        messages: [
          {
            id: randomUUID(),
            author: "Patient",
            at: start - 60000,
            text: index
              ? "क्या फ़ार्मासिस्ट मेरा अपलोड किया हुआ दस्तावेज़ देख सकते हैं?"
              : "Can a pharmacist check my uploaded document?",
          },
        ],
      });
    }
  }
  private scope(a: PharmacyActor) {
    clinical(a);
    if (a.storeId !== this.store) throw forbidden();
  }
  private review(a: PharmacyActor, id: string) {
    this.scope(a);
    const r = this.reviews.get(id);
    if (!r) throw forbidden();
    return r;
  }
  private row(a: PharmacyActor, r: RecordRow): ReviewRow {
    const { id, leg, version, sourceRevision, created, status, ocr, source } =
      r;
    return {
      id,
      leg,
      version,
      sourceRevision,
      created,
      status,
      ocr,
      source,
      unread: !r.seen.has(a.id),
      owner:
        r.leaseUntil <= this.now()
          ? null
          : r.owner === a.id
            ? "You"
            : "Another reviewer",
    };
  }
  queue(a: PharmacyActor) {
    this.scope(a);
    return [...this.reviews.values()].map((r) => this.row(a, r));
  }
  claim(a: PharmacyActor, id: string, version: number) {
    const r = this.review(a, id);
    if (
      r.version !== version ||
      r.status !== "PENDING_REVIEW" ||
      (r.leaseUntil > this.now() && r.owner !== a.id)
    )
      throw conflict();
    r.owner = a.id;
    r.leaseUntil = this.now() + 300000;
    r.version++;
    return this.detail(a, id);
  }
  private owned(a: PharmacyActor, id: string) {
    const r = this.review(a, id);
    if (r.owner !== a.id || r.leaseUntil <= this.now()) throw forbidden();
    return r;
  }
  detail(a: PharmacyActor, id: string): ReviewDetail {
    const r = this.owned(a, id);
    r.seen.add(a.id);
    const original = this.originals.get(id)![r.sourceRevision - 1];
    const ddi = evaluateDdi([candidates[0].id]);
    return {
      ...this.row(a, r),
      patient: r.patient,
      raw: { ...r.raw },
      original: medicineFields
        .map((k) => k + " • " + (original[k] || "[illegible]"))
        .join("\n"),
      confidence: r.ocr === "SUCCEEDED" ? 0.78 : null,
      candidates,
      ddi: ddi.severity,
      dataset: ddi.datasetVersion,
      leaseUntil: r.leaseUntil,
      provider:
        r.source === "Upload"
          ? null
          : {
              consultation: "CONS-404",
              issuer: "Training issuer",
              issued: r.created,
              verification: "Synthetic fixture",
            },
    };
  }
  context(a: PharmacyActor, id: string) {
    const r = this.owned(a, id);
    if (
      this.revokedContexts.has(id) ||
      id !== "RX-201" ||
      this.now() >= r.created + 94 * 60000
    )
      throw forbidden();
    this.audit.push({
      action: "context.read",
      id,
      actor: a.id,
      at: this.now(),
    });
    return {
      purpose: "Dispensing review",
      scope: "Patient-reported medication note",
      provenance: "Training patient · self-reported",
      note: "The patient requested a review of the package label.",
      expiresAt: Math.min(r.created + 94 * 60000, r.leaseUntil),
    };
  }
  decide(a: PharmacyActor, id: string, input: ReviewDecision) {
    const r = this.owned(a, id);
    if (r.status !== "PENDING_REVIEW" || r.version !== input.version)
      throw conflict();
    const corrected = medicineFields.some((k) => input.fields[k] !== r.raw[k]);
    if ((corrected || input.decision !== "APPROVED") && input.reason.length < 8)
      throw invalid("Give a specific reason for the correction or decision.");
    if (input.decision === "APPROVED") {
      if (evaluateDdi([candidates[0].id]).datasetVersion !== input.dataset)
        throw conflict();
      const c = candidates.find((x) => x.id === input.candidate);
      if (
        !c ||
        c.id !== candidates[0].id ||
        medicineFields.some(
          (k) =>
            !input.fields[k] ||
            (k !== "directions" &&
              normalize(c.fields[k]) !== normalize(input.fields[k])),
        )
      )
        throw invalid(
          "Resolve the catalog identity, strength, unit and formulation for the assigned item.",
        );
      if (!this.originals.get(id)![r.sourceRevision - 1].directions)
        throw invalid(
          "Original directions are illegible. Request clarification.",
        );
      if (!input.confirmed || !input.ddiChecked)
        throw invalid(
          "Confirm the original directions and independent interaction review.",
        );
    }
    this.decisions.push({
      id,
      revision: r.sourceRevision,
      reviewer: a.id,
      raw: { ...r.raw },
      decision: structuredClone(input),
      at: this.now(),
    });
    r.status = input.decision;
    r.version++;
    r.owner = null;
    r.leaseUntil = 0;
    return this.row(a, r);
  }
  // Fixture controls model changes made by the upstream services. No browser route can call these.
  amendProviderFixture(eventId: string, revision: number, fields: Fields) {
    const r = this.reviews.get("RX-204")!;
    const prior = this.providerEvents.get(eventId);
    if (prior) {
      if (
        prior.revision !== revision ||
        medicineFields.some((k) => prior.fields[k] !== fields[k])
      )
        throw conflict();
      return prior.revision;
    }
    if (revision !== r.sourceRevision + 1) throw conflict();
    const snapshot = Object.freeze({ ...fields });
    this.providerEvents.set(eventId, { revision, fields: snapshot });
    this.originals.get(r.id)!.push(snapshot);
    r.sourceRevision = revision;
    r.version++;
    r.status = "PENDING_REVIEW";
    r.ocr = "SUCCEEDED";
    r.owner = null;
    r.leaseUntil = 0;
    r.raw = { ...snapshot };
    r.seen.clear();
    return revision;
  }
  revokeFixtureConsent(id: string) {
    this.revokedContexts.add(id);
  }
  metrics(a: PharmacyActor): ClinicalMetrics {
    this.scope(a);
    const meanMinutes = (times: number[]) =>
      times.length
        ? Math.round(
            times.reduce((sum, v) => sum + v, 0) / times.length / 60000,
          )
        : null;
    const extracted = this.decisions.flatMap((d) =>
      medicineFields
        .filter((k) => Boolean(d.raw[k]))
        .map((k) => d.raw[k] !== d.decision.fields[k]),
    );
    return {
      reviewed: this.decisions.length,
      meanReviewMinutes: meanMinutes(
        this.decisions.map((d) => d.at - this.reviews.get(d.id)!.created),
      ),
      correctedFields: extracted.filter(Boolean).length,
      extractedFields: extracted.length,
      unresolvedReviewedItems: this.decisions.filter(
        (d) => !d.decision.candidate,
      ).length,
      meanPickupMinutes: meanMinutes(this.pickupTimes),
      dispatchAttempts: null,
    };
  }
  private ticket(a: PharmacyActor, id: string) {
    this.scope(a);
    const t = this.tickets.get(id);
    if (!t) throw forbidden();
    return t;
  }
  private assigned(a: PharmacyActor, id: string) {
    const t = this.ticket(a, id);
    if (t.state !== "ASSIGNED" || t.owner !== a.id) throw forbidden();
    return t;
  }
  inbox(a: PharmacyActor): TicketRow[] {
    this.scope(a);
    return [...this.tickets.values()]
      .filter((t) => t.state === "QUEUED" || t.owner === a.id)
      .map((t) => ({
        id: t.id,
        language: t.language,
        priority: t.priority,
        queued: t.queued,
        version: t.version,
        state: t.state,
        mine: t.owner === a.id,
        unread: t.owner === a.id ? t.messages.length - t.read : 0,
      }));
  }
  handoff(
    a: PharmacyActor,
    id: string,
    version: number,
    action: "accept" | "requeue" | "resolve",
    reason: string,
  ) {
    const t = this.ticket(a, id);
    if (t.version !== version) throw conflict();
    if (action === "accept") {
      if (t.state !== "QUEUED") throw conflict();
      if (
        [...this.tickets.values()].some(
          (x) => x.state === "ASSIGNED" && x.owner === a.id,
        )
      )
        throw invalid("Resolve or requeue your active conversation first.");
      this.pickupTimes.push(this.now() - t.queued);
      t.state = "ASSIGNED";
      t.owner = a.id;
      t.read = 0;
    } else {
      this.assigned(a, id);
      if (reason.length < 8)
        throw invalid("Provide a transfer reason or resolution category.");
      t.state = action === "resolve" ? "RESOLVED" : "QUEUED";
      if (action === "requeue") {
        t.owner = null;
        t.queued = this.now();
      }
    }
    t.version++;
    this.audit.push({ action, id, at: this.now(), actor: a.id, reason });
    return { version: t.version };
  }
  thread(a: PharmacyActor, id: string, before?: number) {
    const t = this.assigned(a, id);
    const end = Math.min(before ?? t.messages.length, t.messages.length),
      from = Math.max(0, end - 20);
    if (before === undefined) t.read = end;
    return {
      messages: t.messages.slice(from, end),
      earlier: from || null,
      summary:
        this.now() < t.consentUntil
          ? "Patient requested document review."
          : null,
      attachment: true,
    };
  }
  attachment(a: PharmacyActor, id: string) {
    this.assigned(a, id);
    this.audit.push({
      action: "attachment.read",
      id,
      actor: a.id,
      at: this.now(),
    });
    return { text: "Synthetic attachment • request for a clearer document." };
  }
  send(a: PharmacyActor, id: string, key: string, text: string) {
    const t = this.assigned(a, id);
    const prior = t.receipts.get(a.id + ":" + key);
    if (prior) {
      if (prior.text !== text) throw conflict();
      return { id: prior.id };
    }
    if (t.messages.length >= 200)
      throw invalid("Training thread capacity reached.");
    const message = {
      id: randomUUID(),
      author: "Pharmacist" as const,
      at: this.now(),
      text,
    };
    t.messages.push(message);
    t.read = t.messages.length;
    t.receipts.set(a.id + ":" + key, { id: message.id, text });
    return { id: message.id };
  }
}
