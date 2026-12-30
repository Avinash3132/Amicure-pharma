import { clinicalTransaction } from "./transaction";
import mongoose, { type ClientSession } from "mongoose";
import { randomUUID } from "node:crypto";
import { consentScope, PortalError } from "@amicure/shared";
import { V2Order, V2Prescription } from "../../v2/orders/models";
import { PharmacyAccount } from "../../v2/pharmacist/models";
import { basketHash } from "../../v2/pharmacist/service";
import {
  ChatMessage,
  ClinicalAccess,
  ConsentGrant,
  Handoff,
  HealthRecord,
  Knowledge,
  OcrJob,
  RxRevision,
} from "./models";
import { changed, denied, requireFeature } from "./policy";

export async function startExtraction(
  prescription: string,
  patient: string,
  session: ClientSession,
) {
  const rx = await V2Prescription.findOne({
    _id: prescription,
    customerId: patient,
    status: "PENDING_REVIEW",
  }).session(session);
  const order =
    rx &&
    (await V2Order.findOne({
      _id: rx.orderId,
      customerId: patient,
      prescriptionId: rx._id,
      state: "PENDING_PRESCRIPTION",
    }).session(session));
  if (!rx || !order) throw denied();
  const revision = await RxRevision.findOneAndUpdate(
    { prescription: rx._id, revision: 1 },
    {
      $setOnInsert: {
        patient,
        order: order._id,
        store: order.storeId,
        source: "UPLOAD",
        sourceRef: rx._id.toString(),
        storageKey: rx.storageKey,
        basketHash: basketHash(order.items),
      },
    },
    { upsert: true, new: true, session },
  );
  if (!rx.clinicalRevisionId) {
    rx.clinicalRevisionId = revision._id;
    await rx.save({ session });
  } else if (!rx.clinicalRevisionId.equals(revision._id)) throw changed();
  return OcrJob.findOneAndUpdate(
    { rxRevision: revision._id, extraction: 1 },
    { $setOnInsert: { state: "QUEUED" } },
    { upsert: true, new: true, session },
  ).select("_id state extraction version");
}
export async function openHandoff(
  patient: string,
  orderId: string,
  key: string,
  locale: string,
) {
  const order = await V2Order.findOne({
    _id: orderId,
    customerId: patient,
    state: { $nin: ["CANCELLED", "REJECTED", "DELIVERED", "EXPIRED"] },
  }).select("storeId");
  if (!order) throw denied();
  const t = await Handoff.findOneAndUpdate(
    { patient, requestKey: key },
    {
      $setOnInsert: {
        order: order._id,
        store: order.storeId,
        locale,
        state: "QUEUED",
      },
    },
    { upsert: true, new: true },
  );
  if (String(t.order) !== orderId || t.locale !== locale) throw changed();
  return { id: t._id, state: t.state, version: t.version };
}
type Member = { id: string; role: "patient" | "pharmacist"; store?: string };
async function member(m: Member, id: string, s?: ClientSession) {
  const thread = await Handoff.findOne({
    _id: id,
    ...(m.role === "patient"
      ? { patient: m.id }
      : { owner: m.id, store: m.store }),
    state: "ASSIGNED",
  }).session(s ?? null);
  if (
    !thread ||
    !(await V2Order.exists({
      _id: thread.order,
      customerId: thread.patient,
      storeId: thread.store,
      state: { $nin: ["REJECTED", "CANCELLED", "EXPIRED", "DELIVERED"] },
    }).session(s ?? null))
  )
    throw denied();
  if (
    !(await PharmacyAccount.exists({
      _id: thread.owner,
      storeId: thread.store,
      status: "active",
      role: "pharmacist",
      clinicalApproved: true,
      credentialGoverned: true,
      credentialValidUntil: { $gt: new Date() },
    }).session(s ?? null))
  )
    throw denied();
  return thread;
}
export async function messages(m: Member, id: string, before?: string) {
  await member(m, id);
  return ChatMessage.find({
    thread: id,
    ...(before ? { _id: { $lt: before } } : {}),
  })
    .select("+text _id role createdAt")
    .sort({ _id: -1 })
    .limit(30)
    .lean();
}
export async function sendMessage(
  m: Member,
  id: string,
  key: string,
  text: string,
) {
  return clinicalTransaction(async (s) => {
    const t = await member(m, id, s);
    const msg = await ChatMessage.findOneAndUpdate(
      { thread: id, author: m.id, key },
      { $setOnInsert: { text, role: m.role } },
      { new: true, upsert: true, session: s },
    ).select("+text");
    if (msg.text !== text) throw changed();
    // Serialize with transfer, resolution and concurrent sends.
    await Handoff.updateOne(
      { _id: id, version: t.version },
      { $inc: { __v: 1 } },
      { session: s },
    );
    return { id: msg._id };
  });
}
export async function assign(
  m: Member,
  id: string,
  version: number,
  action: "accept" | "requeue" | "resolve",
) {
  if (m.role !== "pharmacist" || !m.store) throw denied();
  return clinicalTransaction(async (s) => {
    const t = await Handoff.findOne({
      _id: id,
      store: m.store,
      version,
      ...(action === "accept"
        ? { state: "QUEUED" }
        : { state: "ASSIGNED", owner: m.id }),
    }).session(s);
    if (!t) throw changed();
    if (
      !(await PharmacyAccount.exists({
        _id: m.id,
        storeId: m.store,
        status: "active",
        role: "pharmacist",
        clinicalApproved: true,
        credentialGoverned: true,
        credentialValidUntil: { $gt: new Date() },
      }).session(s))
    )
      throw denied();
    if (
      !(await V2Order.exists({
        _id: t.order,
        storeId: m.store,
        customerId: t.patient,
        state: { $nin: ["REJECTED", "CANCELLED", "EXPIRED", "DELIVERED"] },
      }).session(s))
    )
      throw denied();
    if (action === "accept") {
      t.state = "ASSIGNED";
      t.owner = new mongoose.Types.ObjectId(m.id);
      t.acceptedAt = new Date();
    }
    if (action === "requeue") {
      t.state = "QUEUED";
      t.owner = undefined;
    }
    if (action === "resolve") {
      t.state = "RESOLVED";
      t.resolvedAt = new Date();
    }
    t.version++;
    await t.save({ session: s });
    return { id: t._id, state: t.state, version: t.version };
  });
}
export async function grantRecord(
  patient: string,
  thread: string,
  record: string,
  expiry: Date,
  requestKey: string = randomUUID(),
) {
  const t = await member({ id: patient, role: "patient" }, thread);
  if (!(await HealthRecord.exists({ _id: record, patient }))) throw denied();
  const values = consentScope.parse({
    patient,
    grantee: String(t.owner),
    assignment: thread,
    purpose: "DISPENSING",
    recordIds: [record],
    actions: ["READ"],
    validFrom: new Date(),
    expiresAt: expiry,
  });
  const grant = await ConsentGrant.findOneAndUpdate(
    { patient, requestKey },
    { $setOnInsert: { ...values, provenance: "PATIENT_EXPLICIT" } },
    { new: true, upsert: true },
  );
  if (
    String(grant.assignment) !== thread ||
    String(grant.recordIds[0]) !== record ||
    +grant.expiresAt !== +expiry ||
    String(grant.grantee) !== String(t.owner)
  )
    throw changed();
  return grant;
}
export async function readRecord(
  m: Member,
  thread: string,
  record: string,
  requestRef: string,
) {
  const now = new Date();
  let grantId: unknown;
  try {
    if (m.role !== "pharmacist") throw denied();
    const t = await member(m, thread);
    const grant = await ConsentGrant.findOne({
      patient: t.patient,
      grantee: m.id,
      assignment: t._id,
      purpose: "DISPENSING",
      recordIds: record,
      actions: "READ",
      validFrom: { $lte: now },
      expiresAt: { $gt: now },
      revokedAt: null,
    });
    if (!grant) throw denied();
    grantId = grant._id;
    const row = await HealthRecord.findOne({ _id: record, patient: t.patient })
      .select("+text text provenance revision")
      .lean();
    if (!row) throw denied();
    await ClinicalAccess.create({
      requestRef,
      grantee: m.id,
      grant: grantId,
      purpose: "DISPENSING",
      outcome: "ALLOWED",
    });
    return row;
  } catch (e) {
    await ClinicalAccess.create({
      requestRef,
      grantee: m.id,
      purpose: "DISPENSING",
      outcome: "DENIED",
    });
    throw e;
  }
}
export async function groundedAnswer(
  patient: string,
  order: string,
  locale: string,
  question: string,
  key: string,
) {
  // Closed reviewed-question directory. Arbitrary generated text has no publication path.
  const doc = await Knowledge.findOne({
    locale,
    title: question,
    state: "PUBLISHED",
    localeValidated: true,
    freshUntil: { $gt: new Date() },
  }).select("+answer");
  if (doc)
    return {
      type: "REVIEWED_ANSWER",
      text: doc.answer,
      source: doc.source,
      version: doc.edition,
      locale,
    };
  await requireFeature("handoffs");
  return {
    type: "HANDOFF",
    ticket: await openHandoff(patient, order, key, locale),
  };
}
export const newRequestRef = () => randomUUID();
