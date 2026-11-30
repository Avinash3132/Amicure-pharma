import { describe, expect, it } from "vitest";
import {
  GUIDE_TEMPLATE_LIMIT_SOURCE,
  MedicineTemplateListDtoSchema,
  TEMPLATE_APPLY_FLOW,
  TEMPLATE_LOG_FORBIDDEN_FIELDS,
  TEMPLATE_REGULAR_MEDICINE_CONSENT_PURPOSE,
  TEMPLATE_REVALIDATION_RULES,
  UPDATE_MEDICINE_TEMPLATE_EMPTY_MESSAGE,
  UpdateMedicineTemplateSchema,
} from "./templates";
import { TEMPLATE_SAFETY_CAP } from "./commerce";

/**
 * V2-C-06: the saved-template contract additions.
 *
 * The properties signed off on: an update request must carry at least one field, the template
 * size bound stays the defensive safety cap rather than an invented Guide limit, and applying a
 * template never reuses a previous approval.
 */

const MEDICINE_ID = "64b7f1c2a1d3e4f5a6b7c8d9";

describe("UpdateMedicineTemplateSchema", () => {
  it("rejects a request that carries no field at all", () => {
    const parsed = UpdateMedicineTemplateSchema.safeParse({});
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.message).toBe(UPDATE_MEDICINE_TEMPLATE_EMPTY_MESSAGE);
    }
  });

  it("accepts a single-field edit", () => {
    expect(UpdateMedicineTemplateSchema.safeParse({ name: "Nightly" }).success).toBe(true);
    expect(UpdateMedicineTemplateSchema.safeParse({ regularMedicineConsent: true }).success).toBe(true);
  });

  it("bounds items by the defensive safety cap, not a Guide limit", () => {
    const item = { medicineId: MEDICINE_ID, quantity: 1, regularMedicine: false };
    expect(
      UpdateMedicineTemplateSchema.safeParse({ items: [item] }).success,
    ).toBe(true);
    expect(
      UpdateMedicineTemplateSchema.safeParse({
        items: Array.from({ length: TEMPLATE_SAFETY_CAP + 1 }, () => item),
      }).success,
    ).toBe(false);
  });
});

describe("MedicineTemplateListDtoSchema", () => {
  it("accepts an empty list — a customer may have saved nothing", () => {
    expect(MedicineTemplateListDtoSchema.safeParse({ data: [] }).success).toBe(true);
  });
});

describe("template revalidation rules", () => {
  it("revalidates every derived value and treats a prior approval as context only", () => {
    expect(TEMPLATE_REVALIDATION_RULES.revalidatePrices).toBe(true);
    expect(TEMPLATE_REVALIDATION_RULES.revalidateStock).toBe(true);
    expect(TEMPLATE_REVALIDATION_RULES.revalidateSlots).toBe(true);
    expect(TEMPLATE_REVALIDATION_RULES.revalidatePrescriptions).toBe(true);
    expect(TEMPLATE_REVALIDATION_RULES.previousApprovalIsContextOnly).toBe(true);
    expect(TEMPLATE_REVALIDATION_RULES.excludeContentsFromLogs).toBe(true);
  });

  it("keeps the Guide limit source unresolved (blocker B1)", () => {
    expect(GUIDE_TEMPLATE_LIMIT_SOURCE).toBe("UNRESOLVED");
  });
});

describe("apply flow", () => {
  it("routes a template through cart validation before any order is created", () => {
    expect(TEMPLATE_APPLY_FLOW).toContain("POST /cart/validate");
    expect(TEMPLATE_APPLY_FLOW.indexOf("POST /orders")).toBeGreaterThan(
      TEMPLATE_APPLY_FLOW.indexOf("POST /cart/validate"),
    );
  });

  it("names the fields that must never reach a log line", () => {
    expect(TEMPLATE_LOG_FORBIDDEN_FIELDS).toContain("items");
    expect(TEMPLATE_LOG_FORBIDDEN_FIELDS).toContain("templateItems");
    expect(TEMPLATE_REGULAR_MEDICINE_CONSENT_PURPOSE).toBe("regular_medicine_templates");
  });
});
