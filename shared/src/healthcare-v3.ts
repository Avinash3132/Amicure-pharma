import { z } from "zod";

export const HEALTHCARE_V3 = "amicure.healthcare/3.0" as const;
export const healthCapabilities = [
  "operations",
  "verify",
  "knowledge.write",
  "knowledge.review",
  "knowledge.publish",
  "privacy",
  "rollout",
  "community.dispatch", "community.partners", "community.claims", "community.privacy", "community.rollout",
] as const;
export type HealthCapability = (typeof healthCapabilities)[number];
export const healthLocales = ["en", "hi", "bn", "ta", "te"] as const;
export const healthFeatures = [
  "ocr",
  "assistant",
  "voice",
  "handoffs",
  "consultations",
  "records",
  "abha",
  "dispatch",
] as const;
export const healthModes = [
  "disabled",
  "development-demo",
  "sandbox",
  "production",
] as const;
export const credentialStates = [
  "PENDING",
  "VERIFIED",
  "REJECTED",
  "SUSPENDED",
  "EXPIRED",
] as const;
export const clinicalStates = {
  ocr: ["QUEUED", "PROCESSING", "SUCCEEDED", "FAILED"],
  review: ["PENDING_REVIEW", "NEEDS_CLARIFICATION", "APPROVED", "REJECTED"],
  handoff: ["REQUESTED", "QUEUED", "ASSIGNED", "RESOLVED", "CANCELLED"],
  consultation: [
    "REQUESTED",
    "CONFIRMED",
    "IN_PROGRESS",
    "COMPLETED",
    "CANCELLED",
    "FAILED",
    "NO_SHOW",
  ],
  consent: ["ACTIVE", "REVOKED", "EXPIRED"],
} as const;
export const healthEvent = z
  .object({
    eventId: z.string().uuid(),
    schemaVersion: z.literal(3),
    entityId: z.string().min(1),
    revision: z.number().int().positive(),
    occurredAt: z.string().datetime(),
    type: z.enum([
      "prescription.ocr.updated",
      "prescription.review.updated",
      "chat.message.created",
      "handoff.updated",
      "consultation.updated",
      "fulfilment.readiness.updated",
    ]),
  })
  .strict();
export const healthId = z.string().regex(/^[a-f0-9]{24}$/i);
export const healthReason = z.string().trim().min(8).max(300);
const ref = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9][A-Za-z0-9_.:/-]{2,119}$/);
const version = z.number().int().min(1);
export const credentialApplication = z
  .object({
    kind: z.enum(["doctor", "pharmacist"]),
    professionalId: ref,
    name: z.string().trim().min(2).max(100),
    registration: ref,
    source: z.string().trim().min(3).max(120),
    evidenceRef: ref,
    specialty: z.string().trim().max(100),
  })
  .strict();
export const credentialDecision = z
  .object({
    version,
    state: z.enum(["VERIFIED", "SUSPENDED", "REJECTED"]),
    reason: healthReason,
    evidenceChecked: z.boolean(),
    expiresAt: z.string().datetime().optional(),
  })
  .strict();
export const knowledgeImport = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9-]{2,63}$/),
    locale: z.enum(healthLocales),
    title: z.string().trim().min(3).max(160),
    answer: z.string().trim().min(8).max(2400),
    source: z
      .string()
      .url()
      .max(500)
      .refine((s) => s.startsWith("https://")),
    permission: z.string().trim().min(5).max(200),
    freshUntil: z.string().datetime(),
  })
  .strict();
export const knowledgeAction = z
  .object({
    version,
    action: z.enum(["approve", "publish", "retract", "restore"]),
    reason: healthReason,
    localeValidated: z.boolean(),
  })
  .strict();
export const opsAction = z
  .object({
    version,
    action: z.enum(["retry", "quarantine", "escalate"]),
    reason: healthReason,
  })
  .strict();
export const flagChange = z
  .object({
    version: z.number().int().min(0),
    mode: z.enum(healthModes),
    reason: healthReason,
  })
  .strict();
export const privacyRequest = z
  .object({
    requestRef: ref,
    category: z.enum(["RETENTION", "DELETION", "ACCESS_INCIDENT"]),
    reason: healthReason,
  })
  .strict();
export const caseAction = z
  .object({
    version,
    state: z.enum(["IN_REVIEW", "CLOSED"]),
    reason: healthReason,
  })
  .strict();
export const consentScope = z
  .object({
    patient: healthId,
    grantee: healthId,
    purpose: z.enum(["DISPENSING", "CONSULTATION"]),
    recordIds: z.array(healthId).min(1).max(50),
    actions: z.array(z.literal("READ")).length(1),
    assignment: healthId,
    validFrom: z.date(),
    expiresAt: z.date(),
  })
  .strict()
  .refine((x) => x.expiresAt > x.validFrom);
