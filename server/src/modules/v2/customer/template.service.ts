import {
  PortalError,
  redact,
  type CreateMedicineTemplate,
  type MedicineTemplate,
  type MedicineTemplateItem,
  type MedicineTemplateListDto,
  type UpdateMedicineTemplate,
} from "@amicure/shared";
import { requireZoneFlag } from "../../../config/flags";
import { logger } from "../../../utils/logger";
import {
  CUSTOMER_PORTAL,
  V2CustomerAddress,
  V2CustomerTemplate,
  type IV2CustomerTemplate,
} from "./models";

/**
 * Owned saved-medicine templates (V2-C-06).
 *
 * Four rules hold the surface together:
 *
 *  1. **Owner-scoped by construction.** Reads and writes carry `customerId` in the query, so a
 *     foreign template id answers `NOT_FOUND` rather than being edited.
 *  2. **Nothing is revalidated here.** A template is a stored basket, not an approval: prices,
 *     stock, slots and prescriptions are revalidated when it is applied
 *     (`TEMPLATE_REVALIDATION_RULES`), so a stale item is caught then rather than hidden by a
 *     check at save time.
 *  3. **The size bound is defensive.** The request contract bounds a template by
 *     `TEMPLATE_SAFETY_CAP`; the Guide limit is unresolved (blocker B1) and the zone flag is
 *     release-blocked, so the feature is unreachable in production until B1 clears.
 *  4. **Contents never reach a log.** A mutation logs through `redact`, which strips
 *     `templateItems` (a `REDACTED_FIELD_NAMES` entry) before the line is written.
 *
 * Contract: shared/src/v2/templates.ts · shared/src/v2/commerce.ts
 */

function toTemplateDto(template: IV2CustomerTemplate): MedicineTemplate {
  return {
    id: template._id.toString(),
    name: template.name,
    items: template.items.map((item) => ({
      medicineId: item.medicineId.toString(),
      quantity: item.quantity,
      regularMedicine: item.regularMedicine,
    })),
    regularMedicineConsent: template.regularMedicineConsent,
    createdAt: template.createdAt.toISOString(),
    updatedAt: template.updatedAt.toISOString(),
  };
}

/** A log line about a template mutation, with the contents already redacted. */
function logTemplateMutation(action: string, template: IV2CustomerTemplate): void {
  logger.info(
    redact({
      action,
      templateId: template._id.toString(),
      itemCount: template.items.length,
      templateItems: template.items,
    }) as Record<string, unknown>,
    "template mutation",
  );
}

/**
 * A saved template is zone-scoped, so the zone is the customer's default delivery address pin
 * code — the same pilot key the other zone flags use (B6). No address means no zone, and a zone
 * flag that cannot be on is refused rather than assumed.
 */
async function requireTemplateZone(customerId: string): Promise<string> {
  const address = await V2CustomerAddress.findOne({
    customerId,
    portal: CUSTOMER_PORTAL,
  })
    .sort({ isDefault: -1, createdAt: 1 })
    .lean<{ zipCode?: string } | null>();

  if (!address?.zipCode) {
    throw new PortalError(
      "FLAG_DISABLED",
      "Saving medicines needs a delivery address in a supported zone.",
    );
  }

  await requireZoneFlag(address.zipCode, "FLAG_TEMPLATES");
  return address.zipCode;
}

/** Ownership is part of the query, so a foreign id cannot produce a document. */
async function loadOwnedTemplate(
  customerId: string,
  templateId: string,
): Promise<IV2CustomerTemplate> {
  const template = await V2CustomerTemplate.findOne({
    _id: templateId,
    customerId,
    portal: CUSTOMER_PORTAL,
  });
  if (!template) {
    throw new PortalError("NOT_FOUND", "This template was not found.");
  }
  return template;
}

/** Storing a regular-medicine list is only allowed with the consent that covers it. */
function assertRegularConsent(items: readonly MedicineTemplateItem[], consent: boolean): void {
  if (items.some((item) => item.regularMedicine) && !consent) {
    throw new PortalError("VALIDATION_ERROR", "The request is not valid.", [
      {
        path: "regularMedicineConsent",
        message: "Consent is required to save a regular-medicine list.",
      },
    ]);
  }
}

export async function listTemplates(customerId: string): Promise<MedicineTemplateListDto> {
  await requireTemplateZone(customerId);

  const templates = await V2CustomerTemplate.find({ customerId, portal: CUSTOMER_PORTAL })
    .sort({ createdAt: -1 })
    .lean<IV2CustomerTemplate[]>();

  return { data: templates.map(toTemplateDto) };
}

export async function getTemplate(
  customerId: string,
  templateId: string,
): Promise<MedicineTemplate> {
  await requireTemplateZone(customerId);
  return toTemplateDto(await loadOwnedTemplate(customerId, templateId));
}

export async function createTemplate(
  customerId: string,
  input: CreateMedicineTemplate,
): Promise<MedicineTemplate> {
  await requireTemplateZone(customerId);
  assertRegularConsent(input.items, input.regularMedicineConsent);

  const created = await V2CustomerTemplate.create({
    portal: CUSTOMER_PORTAL,
    customerId,
    name: input.name,
    items: input.items,
    regularMedicineConsent: input.regularMedicineConsent,
  });

  logTemplateMutation("template.created", created);
  return toTemplateDto(created);
}

export async function updateTemplate(
  customerId: string,
  templateId: string,
  input: UpdateMedicineTemplate,
): Promise<MedicineTemplate> {
  await requireTemplateZone(customerId);

  // Ownership is checked before the write, so a foreign id is answered rather than modified.
  const existing = await loadOwnedTemplate(customerId, templateId);

  const nextItems: MedicineTemplateItem[] =
    input.items ?? existing.items.map((item) => ({
      medicineId: item.medicineId.toString(),
      quantity: item.quantity,
      regularMedicine: item.regularMedicine,
    }));
  const nextConsent = input.regularMedicineConsent ?? existing.regularMedicineConsent;
  assertRegularConsent(nextItems, nextConsent);

  existing.name = input.name ?? existing.name;
  existing.regularMedicineConsent = nextConsent;
  if (input.items) existing.set("items", input.items);
  await existing.save();

  logTemplateMutation("template.updated", existing);
  return toTemplateDto(existing);
}

export async function deleteTemplate(customerId: string, templateId: string): Promise<void> {
  await requireTemplateZone(customerId);

  const result = await V2CustomerTemplate.deleteOne({
    _id: templateId,
    customerId,
    portal: CUSTOMER_PORTAL,
  });
  if (result.deletedCount === 0) {
    throw new PortalError("NOT_FOUND", "This template was not found.");
  }
}
