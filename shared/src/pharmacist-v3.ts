// Provisional pharmacist development contract. The admin foundation owns the live schema.
import { z } from "zod";

export const clinicalContract = "pharmacist-dev/0.1" as const;
export const medicineFields = [
  "name",
  "composition",
  "strength",
  "unit",
  "form",
  "directions",
] as const;
export type Fields = Record<(typeof medicineFields)[number], string>;
const field = z.string().trim().max(160);
const fields = z
  .object({
    name: field,
    composition: field,
    strength: field,
    unit: field,
    form: field,
    directions: field,
  })
  .strict();
export const reviewDecision = z
  .object({
    version: z.number().int().positive(),
    decision: z.enum(["APPROVED", "REJECTED", "NEEDS_CLARIFICATION"]),
    fields,
    candidate: z.string().max(80),
    reason: z.string().trim().max(400),
    confirmed: z.boolean(),
    ddiChecked: z.boolean(),
    dataset: z.string().min(1).max(160),
  })
  .strict();
export type ReviewDecision = z.infer<typeof reviewDecision>;
export interface Candidate {
  id: string;
  label: string;
  fields: Omit<Fields, "directions">;
}
export interface ReviewRow {
  id: string;
  leg: string;
  version: number;
  sourceRevision: number;
  created: number;
  status: "PENDING_REVIEW" | ReviewDecision["decision"];
  ocr: "PROCESSING" | "SUCCEEDED" | "FAILED";
  source: "Upload" | "Provider fixture";
  owner: "You" | "Another reviewer" | null;
  unread: boolean;
}
export interface ReviewDetail extends ReviewRow {
  raw: Fields;
  original: string;
  patient: string;
  confidence: number | null;
  candidates: Candidate[];
  ddi: string;
  dataset: string;
  leaseUntil: number;
  provider: null | {
    consultation: string;
    issuer: string;
    issued: number;
    verification: "Synthetic fixture";
  };
}
export interface TicketRow {
  id: string;
  language: string;
  priority: string;
  queued: number;
  version: number;
  state: "QUEUED" | "ASSIGNED" | "RESOLVED";
  mine: boolean;
  unread: number;
}
export interface ThreadMessage {
  id: string;
  author: "Patient" | "Pharmacist" | "Assistant";
  at: number;
  text: string;
}
export interface ThreadDetail {
  messages: ThreadMessage[];
  earlier: number | null;
  summary: string | null;
  attachment: boolean;
}

export interface ClinicalMetrics {
  reviewed: number;
  meanReviewMinutes: number | null;
  correctedFields: number;
  extractedFields: number;
  unresolvedReviewedItems: number;
  meanPickupMinutes: number | null;
  dispatchAttempts: null;
}
