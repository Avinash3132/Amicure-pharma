/**
 * V2-C-06 exit evidence: owned template CRUD.
 *
 * The properties this phase is signed off on:
 *  - a foreign template id is answered NOT_FOUND, never returned or modified;
 *  - a regular-medicine list cannot be stored without the consent that covers it;
 *  - a stored template is returned unchanged, so a now-unavailable item is caught at apply time
 *    (via /cart/validate) rather than dropped or pre-cleared here;
 *  - the zone flag gates the whole surface, and no address means no zone;
 *  - the contents never reach a log line.
 */

import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const flags = vi.hoisted(() => ({ requireZoneFlag: vi.fn() }));
const log = vi.hoisted(() => ({ info: vi.fn() }));

vi.mock("../../../config/flags", () => ({ requireZoneFlag: flags.requireZoneFlag }));
vi.mock("../../../utils/logger", () => ({ logger: log }));
vi.mock("./models", () => ({
  CUSTOMER_PORTAL: "customer",
  V2CustomerAddress: { findOne: vi.fn() },
  V2CustomerTemplate: { find: vi.fn(), findOne: vi.fn(), create: vi.fn(), deleteOne: vi.fn() },
}));

import { PortalError } from "@amicure/shared";
import { V2CustomerAddress, V2CustomerTemplate } from "./models";
import {
  createTemplate,
  deleteTemplate,
  getTemplate,
  listTemplates,
  updateTemplate,
} from "./template.service";

const CUSTOMER_ID = "64b7f1c2a1d3e4f5a6b7c8d9";
const OTHER_CUSTOMER_ID = "64b7f1c2a1d3e4f5a6b7c8da";
const TEMPLATE_ID = "64b7f1c2a1d3e4f5a6b7c8e1";
const MED_A = "64b7f1c2a1d3e4f5a6b7c8d0";
const MED_GONE = "64b7f1c2a1d3e4f5a6b7c8d1";

/** `findOne({...}).sort({...}).lean()` — the chain the zone lookup uses. */
function addressQuery(address: { zipCode: string } | null) {
  return { sort: () => ({ lean: () => Promise.resolve(address) }) };
}

/** `find({...}).sort({...}).lean()` — the chain the template list uses. */
function listQuery(docs: unknown[]) {
  return { sort: () => ({ lean: () => Promise.resolve(docs) }) };
}

function templateDoc(overrides: Record<string, unknown> = {}) {
  const doc = {
    _id: new mongoose.Types.ObjectId(TEMPLATE_ID),
    portal: "customer",
    customerId: new mongoose.Types.ObjectId(CUSTOMER_ID),
    name: "Nightly",
    items: [
      {
        medicineId: new mongoose.Types.ObjectId(MED_A),
        quantity: 2,
        regularMedicine: false,
      },
    ],
    regularMedicineConsent: false,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    save: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  return doc;
}

const createInput = {
  name: "Nightly",
  items: [{ medicineId: MED_A, quantity: 2, regularMedicine: false }],
  regularMedicineConsent: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  flags.requireZoneFlag.mockResolvedValue(undefined);
  vi.mocked(V2CustomerAddress.findOne).mockReturnValue(
    addressQuery({ zipCode: "560001" }) as never,
  );
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("zone gate", () => {
  it("refuses the surface when the zone flag is not enabled", async () => {
    flags.requireZoneFlag.mockRejectedValue(
      new PortalError("FLAG_DISABLED", "FLAG_TEMPLATES is disabled"),
    );

    await expect(listTemplates(CUSTOMER_ID)).rejects.toMatchObject({ code: "FLAG_DISABLED" });
    expect(V2CustomerTemplate.find).not.toHaveBeenCalled();
  });

  it("refuses when the customer has no address, so there is no zone to enable", async () => {
    vi.mocked(V2CustomerAddress.findOne).mockReturnValue(addressQuery(null) as never);

    await expect(createTemplate(CUSTOMER_ID, createInput)).rejects.toMatchObject({
      code: "FLAG_DISABLED",
    });
    expect(V2CustomerTemplate.create).not.toHaveBeenCalled();
  });

  it("resolves the zone from the default address pin code", async () => {
    vi.mocked(V2CustomerTemplate.create).mockResolvedValue(templateDoc() as never);

    await createTemplate(CUSTOMER_ID, createInput);

    expect(flags.requireZoneFlag).toHaveBeenCalledWith("560001", "FLAG_TEMPLATES");
  });
});

describe("createTemplate", () => {
  it("stores the template and returns the published DTO", async () => {
    vi.mocked(V2CustomerTemplate.create).mockResolvedValue(templateDoc() as never);

    const result = await createTemplate(CUSTOMER_ID, createInput);

    expect(result).toMatchObject({
      id: TEMPLATE_ID,
      name: "Nightly",
      items: [{ medicineId: MED_A, quantity: 2, regularMedicine: false }],
      regularMedicineConsent: false,
    });
    expect(V2CustomerTemplate.create).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: CUSTOMER_ID, portal: "customer" }),
    );
  });

  it("refuses a regular-medicine list without consent", async () => {
    await expect(
      createTemplate(CUSTOMER_ID, {
        name: "Regulars",
        items: [{ medicineId: MED_A, quantity: 1, regularMedicine: true }],
        regularMedicineConsent: false,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(V2CustomerTemplate.create).not.toHaveBeenCalled();
  });

  it("accepts a regular-medicine list once consent is given", async () => {
    vi.mocked(V2CustomerTemplate.create).mockResolvedValue(
      templateDoc({
        items: [
          { medicineId: new mongoose.Types.ObjectId(MED_A), quantity: 1, regularMedicine: true },
        ],
        regularMedicineConsent: true,
      }) as never,
    );

    const result = await createTemplate(CUSTOMER_ID, {
      name: "Regulars",
      items: [{ medicineId: MED_A, quantity: 1, regularMedicine: true }],
      regularMedicineConsent: true,
    });

    expect(result.regularMedicineConsent).toBe(true);
  });
});

describe("ownership", () => {
  it("answers NOT_FOUND for a template the customer does not own", async () => {
    vi.mocked(V2CustomerTemplate.findOne).mockResolvedValue(null);

    await expect(getTemplate(OTHER_CUSTOMER_ID, TEMPLATE_ID)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("scopes the ownership check to the caller", async () => {
    vi.mocked(V2CustomerTemplate.findOne).mockResolvedValue(null);

    await expect(updateTemplate(OTHER_CUSTOMER_ID, TEMPLATE_ID, { name: "New" })).rejects.toMatchObject(
      { code: "NOT_FOUND" },
    );
    expect(V2CustomerTemplate.findOne).toHaveBeenCalledWith({
      _id: TEMPLATE_ID,
      customerId: OTHER_CUSTOMER_ID,
      portal: "customer",
    });
  });

  it("reports NOT_FOUND when a delete removes nothing", async () => {
    vi.mocked(V2CustomerTemplate.deleteOne).mockResolvedValue({ deletedCount: 0 } as never);

    await expect(deleteTemplate(OTHER_CUSTOMER_ID, TEMPLATE_ID)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

describe("updateTemplate", () => {
  it("applies a partial edit without replacing untouched fields", async () => {
    const doc = templateDoc();
    vi.mocked(V2CustomerTemplate.findOne).mockResolvedValue(doc as never);

    const result = await updateTemplate(CUSTOMER_ID, TEMPLATE_ID, { name: "Renamed" });

    expect(result.name).toBe("Renamed");
    expect(result.items).toEqual([
      { medicineId: MED_A, quantity: 2, regularMedicine: false },
    ]);
    expect(doc.save).toHaveBeenCalled();
  });

  it("refuses an edit that would leave a regular-medicine list without consent", async () => {
    const doc = templateDoc();
    vi.mocked(V2CustomerTemplate.findOne).mockResolvedValue(doc as never);

    await expect(
      updateTemplate(CUSTOMER_ID, TEMPLATE_ID, {
        items: [{ medicineId: MED_A, quantity: 1, regularMedicine: true }],
        regularMedicineConsent: false,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(doc.save).not.toHaveBeenCalled();
  });
});

describe("stale templates", () => {
  it("returns a stored item unchanged, even when the medicine no longer resolves", async () => {
    vi.mocked(V2CustomerTemplate.findOne).mockResolvedValue(
      templateDoc({
        items: [
          { medicineId: new mongoose.Types.ObjectId(MED_GONE), quantity: 3, regularMedicine: true },
        ],
        regularMedicineConsent: true,
      }) as never,
    );

    const result = await getTemplate(CUSTOMER_ID, TEMPLATE_ID);

    // The item is not dropped or pre-approved; revalidation happens when it is applied.
    expect(result.items).toEqual([
      { medicineId: MED_GONE, quantity: 3, regularMedicine: true },
    ]);
  });
});

describe("listTemplates", () => {
  it("returns the customer's templates as an envelope, newest first", async () => {
    vi.mocked(V2CustomerTemplate.find).mockReturnValue(listQuery([templateDoc()]) as never);

    const result = await listTemplates(CUSTOMER_ID);

    expect(result.data).toHaveLength(1);
    expect(V2CustomerTemplate.find).toHaveBeenCalledWith({
      customerId: CUSTOMER_ID,
      portal: "customer",
    });
  });
});

describe("log redaction", () => {
  it("never writes template contents to a log line", async () => {
    vi.mocked(V2CustomerTemplate.create).mockResolvedValue(templateDoc() as never);

    await createTemplate(CUSTOMER_ID, createInput);

    expect(log.info).toHaveBeenCalled();
    const [payload] = log.info.mock.calls[0] as [Record<string, unknown>];
    expect(payload.templateItems).toBe("[redacted]");
    expect(JSON.stringify(payload)).not.toContain(MED_A);
    expect(payload.templateId).toBe(TEMPLATE_ID);
  });
});
