import { z } from "zod";
export const COMMUNITY_V4 = "amicure.community/4.0" as const;
export const pilotNames = [
  "sos",
  "triage",
  "alerts",
  "passport",
  "visits",
  "donations",
  "labs",
  "insurance",
  "ayush",
  "corporate",
  "voice",
  "transport",
] as const;
export const partnerKinds = [
  "NGO",
  "DOCTOR",
  "AMBULANCE",
  "LAB",
  "INSURER",
] as const;
export const queueKinds = [
  "donation-reviews",
  "ayush",
  "evidence-requests",
  "work-items",
] as const;
export type QueueKind = (typeof queueKinds)[number];
export const reasonV4 = z.string().trim().min(8).max(240);
export const pinV4 = z.string().regex(/^\d{6}$/);
export const idV4 = z.string().regex(/^[a-f0-9]{24}$/i);
export const revisionV4 = z.number().int().positive();
export const partnerInput = z
  .object({
    name: z.string().trim().min(3).max(80),
    kind: z.enum(partnerKinds),
    zone: pinV4,
    evidence: z.string().trim().min(4).max(100),
    capacity: z.number().int().min(1).max(100),
    hours: z.string().min(3).max(80),
    expiresAt: z.string().datetime(),
    doctorCredential: idV4.optional(),
    reason: reasonV4,
  })
  .strict();
export const changeV4 = z
  .object({ expectedRevision: revisionV4, reason: reasonV4 })
  .strict();
export const screenV4 = changeV4
  .extend({
    decision: z.enum(["APPROVE", "QUARANTINE", "CLARIFY", "REJECT"]),
    policy: z.literal("donation-pack/1"),
    provenanceChecked: z.boolean(),
    recallChecked: z.boolean(),
    storageChecked: z.boolean(),
    permittedPack: z.boolean(),
  })
  .strict();
export const reviewPolicy = "donation-pack/1";
export interface CommunityRow {
  id: string;
  title: string;
  state: string;
  revision: number;
  zone?: string;
  detail?: string;
  createdAt?: string;
  owner?: string;
  orderId?: string;
  store?: string;
  origin?: string;
  actions?: string[];
}
export interface CommunityStatus {
  contract: string;
  mode: "disabled" | "local_simulation";
  permissions: string[];
}
export const V4_EVENT_VERSION = 4;
