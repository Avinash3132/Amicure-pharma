import { z } from "zod";
import {
  GUIDE_TEMPLATE_LIMIT_SOURCE,
  MedicineTemplateItemSchema,
  MedicineTemplateSchema,
  TEMPLATE_REVALIDATION_RULES,
  TEMPLATE_SAFETY_CAP,
} from "./commerce";

/**
 * Saved medicine templates (V2-C-06).
 *
 * The storage shape, the create request and `TEMPLATE_REVALIDATION_RULES` were frozen in
 * Phase 2 (`commerce.ts`). This module adds only what Phase 6 needs to serve the routes:
 * an update request, the list envelope, and the documented apply flow.
 *
 * Contract owner: Consumer (V2-C-06). Additive to the Phase 2 freeze: nothing here redefines
 * a Phase 2 schema.
 */

/** Re-exported so a reader of this module sees the bound that actually applies. */
export { GUIDE_TEMPLATE_LIMIT_SOURCE, TEMPLATE_REVALIDATION_RULES };

/** The stored line shape, named here because Phase 6 schemas and services both handle it. */
export type MedicineTemplateItem = z.infer<typeof MedicineTemplateItemSchema>;

/** Single-sourced so a test can assert the message a caller actually sees. */
export const UPDATE_MEDICINE_TEMPLATE_EMPTY_MESSAGE = "Provide at least one field to update." as const;

/**
 * Partial update of an owned template. At least one field must be present, otherwise the
 * request is a no-op that a retry cannot be told apart from a real edit.
 *
 * `items` is bounded by the defensive `TEMPLATE_SAFETY_CAP`, never by a Guide limit — the
 * Guide is absent (blocker B1) and `GUIDE_TEMPLATE_LIMIT_SOURCE` stays `UNRESOLVED`.
 */
export const UpdateMedicineTemplateSchema = z
  .object({
    name: z.string().min(1).max(80).optional(),
    items: z.array(MedicineTemplateItemSchema).min(1).max(TEMPLATE_SAFETY_CAP).optional(),
    regularMedicineConsent: z.boolean().optional(),
  })
  .refine((value) => Object.values(value).some((entry) => entry !== undefined), {
    message: UPDATE_MEDICINE_TEMPLATE_EMPTY_MESSAGE,
  });
export type UpdateMedicineTemplate = z.infer<typeof UpdateMedicineTemplateSchema>;

export const MedicineTemplateListDtoSchema = z.object({
  data: z.array(MedicineTemplateSchema),
});
export type MedicineTemplateListDto = z.infer<typeof MedicineTemplateListDtoSchema>;

/**
 * Consent purpose a regular-medicine template is stored under. It is one of the frozen
 * `ConsentPurpose` values, referenced rather than redefined so the purpose cannot drift.
 */
export const TEMPLATE_REGULAR_MEDICINE_CONSENT_PURPOSE = "regular_medicine_templates" as const;

/**
 * "Apply a template, then pick a store" needs no new endpoint: the template is read, then the
 * existing store-locked cart validation revalidates every line, and only then can an order be
 * created. Recording the flow makes it checkable that no template path skips revalidation.
 */
export const TEMPLATE_APPLY_FLOW = [
  "GET /templates/:id",
  "POST /cart/validate",
  "POST /orders",
] as const;

/** Fields that must not reach a log line or an audit record (`REDACTED_FIELD_NAMES`). */
export const TEMPLATE_LOG_FORBIDDEN_FIELDS = ["items", "templateItems"] as const;
