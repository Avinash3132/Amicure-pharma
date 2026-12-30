import { type ClientSession } from "mongoose";
import {
  PortalError,
  type credentialApplication,
  type credentialDecision,
  type knowledgeImport,
  type knowledgeAction,
  type opsAction,
  type flagChange,
  type healthFeatures,
} from "@amicure/shared";
import type { z } from "zod";
import { PharmacyAccount, PharmacySession } from "../../v2/pharmacist/models";
import { Credential, Knowledge, OcrJob, Rollout } from "./models";
import { changed, permittedMode } from "./policy";

export async function submitCredential(
  input: z.infer<typeof credentialApplication>,
  actor: string,
  s: ClientSession,
) {
  if (
    input.kind === "pharmacist" &&
    (!/^[a-f\d]{24}$/i.test(input.professionalId) ||
      !(await PharmacyAccount.exists({
        _id: input.professionalId,
        status: "active",
        pharmacistRegistration: input.registration,
      }).session(s)))
  )
    throw new PortalError(
      "VALIDATION_ERROR",
      "Registration must match an existing active pharmacy account.",
    );
  const [c] = await Credential.create([{ ...input, applicant: actor }], {
    session: s,
  });
  return { id: c._id, version: c.version };
}
export async function decideCredential(
  id: string,
  input: z.infer<typeof credentialDecision>,
  actor: string,
  s: ClientSession,
) {
  const c = await Credential.findOne({
    _id: id,
    version: input.version,
  }).session(s);
  if (!c) throw changed();
  const expires = input.expiresAt ? new Date(input.expiresAt) : undefined;
  if (input.state === "VERIFIED") {
    if (
      c.applicant === actor ||
      !input.evidenceChecked ||
      !expires ||
      expires <= new Date() ||
      !(
        c.state === "PENDING" ||
        c.state === "SUSPENDED" ||
        c.state === "REJECTED" ||
        (c.expiresAt && c.expiresAt <= new Date())
      )
    )
      throw new PortalError(
        "VALIDATION_ERROR",
        "Independent evidence review and a future expiry are required for verification.",
      );
  } else if (
    input.state === "SUSPENDED" ? c.state !== "VERIFIED" : c.state !== "PENDING"
  )
    throw changed();
  c.state = input.state;
  c.reason = input.reason;
  c.reviewer = actor;
  c.checkedAt = new Date();
  if (expires) c.expiresAt = expires;
  c.version++;
  await c.save({ session: s });
  if (c.kind === "pharmacist") {
    const ok = input.state === "VERIFIED";
    const result = await PharmacyAccount.updateOne(
      { _id: c.professionalId, status: "active" },
      {
        $set: {
          clinicalApproved: ok,
          credentialGoverned: true,
          role: ok ? "pharmacist" : "store_staff",
          credentialValidUntil: c.expiresAt,
        },
        $inc: { version: 1 },
      },
      { session: s },
    );
    if (!result.matchedCount) throw changed();
    await PharmacySession.updateMany(
      { accountId: c.professionalId, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      { session: s },
    );
  }
  return { id: c._id, state: c.state, version: c.version };
}
export async function importVersion(
  input: z.infer<typeof knowledgeImport>,
  actor: string,
  s: ClientSession,
) {
  if (new Date(input.freshUntil) <= new Date())
    throw new PortalError(
      "VALIDATION_ERROR",
      "Review date must be in the future.",
    );
  const previous = await Knowledge.findOne({
    key: input.key,
    locale: input.locale,
  })
    .sort({ edition: -1 })
    .session(s);
  const [doc] = await Knowledge.create(
    [{ ...input, edition: (previous?.edition ?? 0) + 1, author: actor }],
    { session: s },
  );
  return { id: doc._id, edition: doc.edition, version: doc.version };
}
export async function transitionKnowledge(
  id: string,
  input: z.infer<typeof knowledgeAction>,
  actor: string,
  s: ClientSession,
) {
  const doc = await Knowledge.findOne({
    _id: id,
    version: input.version,
  }).session(s);
  if (!doc) throw changed();
  if (input.action === "approve") {
    if (
      doc.state !== "DRAFT" ||
      doc.author === actor ||
      !input.localeValidated ||
      doc.freshUntil <= new Date()
    )
      throw new PortalError(
        "VALIDATION_ERROR",
        "Independent clinical and language review is required.",
      );
    doc.state = "APPROVED";
    doc.reviewer = actor;
    doc.reviewedAt = new Date();
    doc.localeValidated = true;
  } else if (input.action === "retract") {
    if (doc.state !== "PUBLISHED") throw changed();
    doc.state = "RETRACTED";
  } else {
    if (
      doc.state !== (input.action === "restore" ? "RETRACTED" : "APPROVED") ||
      !doc.reviewer ||
      !doc.localeValidated ||
      doc.freshUntil <= new Date()
    )
      throw changed();
    // Require explicit retraction so the old edition is never silently replaced.
    if (
      await Knowledge.exists({
        key: doc.key,
        locale: doc.locale,
        state: "PUBLISHED",
      }).session(s)
    )
      throw new PortalError(
        "CONFLICT",
        "Retract the current publication before publishing another edition.",
      );
    doc.state = "PUBLISHED";
  }
  doc.version++;
  doc.reason = input.reason;
  await doc.save({ session: s });
  return { id: doc._id, state: doc.state, version: doc.version };
}
export async function operateJob(
  id: string,
  input: z.infer<typeof opsAction>,
  s: ClientSession,
) {
  const job = await OcrJob.findOne({ _id: id, version: input.version }).session(
    s,
  );
  if (!job) throw changed();
  if (input.action === "retry") {
    if (job.state !== "FAILED" || job.disposition === "QUARANTINED")
      throw changed();
    // Retain previous outputs. Unique revision/extraction prevents double reprocessing.
    const [retry] = await OcrJob.create(
      [{ rxRevision: job.rxRevision, extraction: job.extraction + 1 }],
      { session: s },
    );
    job.version++;
    await job.save({ session: s });
    return { id: retry._id, state: retry.state, version: retry.version };
  }
  if (job.disposition === "QUARANTINED" || job.state === "SUCCEEDED")
    throw changed();
  if (job.state === "PROCESSING") {
    job.state = "FAILED";
    job.leaseOwner = undefined;
    job.leaseUntil = undefined;
  }
  job.disposition = input.action === "quarantine" ? "QUARANTINED" : "ESCALATED";
  job.version++;
  await job.save({ session: s });
  return { id: job._id, state: job.disposition, version: job.version };
}
export async function setRollout(
  feature: (typeof healthFeatures)[number],
  input: z.infer<typeof flagChange>,
  s: ClientSession,
) {
  if (!permittedMode(feature, input.mode))
    throw new PortalError(
      "PROVIDER_NOT_CONFIGURED",
      "The requested service or environment has outstanding release gates.",
    );
  const row = await Rollout.findById(feature).session(s);
  if ((row?.version ?? 0) !== input.version) throw changed();
  if (!row) {
    await Rollout.create([{ _id: feature, mode: input.mode, version: 1 }], {
      session: s,
    });
  } else {
    row.mode = input.mode;
    row.version++;
    await row.save({ session: s });
  }
  return { feature, mode: input.mode, version: input.version + 1 };
}
