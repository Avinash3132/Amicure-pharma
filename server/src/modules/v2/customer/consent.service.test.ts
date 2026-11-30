/**
 * V2-C-07 exit evidence: consent records.
 *
 * The properties this phase is signed off on:
 *  - consent is one row per customer per purpose, so a re-grant updates in place rather than forking;
 *  - revoking stamps `revokedAt` and leaves `grantedAt` intact, so first-grant history is kept;
 *  - the consented channel set is derived only from granted reminder purposes;
 *  - a consent id the caller does not own answers NOT_FOUND, never a borrowed record.
 */

import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const log = vi.hoisted(() => ({ info: vi.fn() }));

vi.mock("../../../utils/logger", () => ({ logger: log }));
vi.mock("./models", () => ({
  CUSTOMER_PORTAL: "customer",
  V2Consent: { find: vi.fn(), findOne: vi.fn(), create: vi.fn() },
}));

import { V2Consent } from "./models";
import {
  isReminderChannelPurpose,
  listConsents,
  requireOwnedConsent,
  resolveConsentedChannels,
  upsertConsent,
} from "./consent.service";

const CUSTOMER_ID = "64b7f1c2a1d3e4f5a6b7c8d9";
const OTHER_CUSTOMER_ID = "64b7f1c2a1d3e4f5a6b7c8da";
const CONSENT_ID = "64b7f1c2a1d3e4f5a6b7c8f1";

/** `find({...}).sort({...}).lean()` — the list read. */
function listQuery(docs: unknown[]) {
  return { sort: () => ({ lean: () => Promise.resolve(docs) }) };
}

/** `find({...}).select({...}).lean()` — the consented-channel read. */
function selectQuery(docs: unknown[]) {
  return { select: () => ({ lean: () => Promise.resolve(docs) }) };
}

function consentDoc(overrides: Record<string, unknown> = {}) {
  return {
    _id: new mongoose.Types.ObjectId(CONSENT_ID),
    portal: "customer",
    customerId: new mongoose.Types.ObjectId(CUSTOMER_ID),
    purpose: "reminders_push",
    granted: true,
    consentTextVersion: "v1",
    grantedAt: new Date("2026-01-01T00:00:00.000Z"),
    revokedAt: null,
    save: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-24T00:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("isReminderChannelPurpose", () => {
  it("recognises the three reminder-channel purposes", () => {
    expect(isReminderChannelPurpose("reminders_push")).toBe(true);
    expect(isReminderChannelPurpose("reminders_whatsapp")).toBe(true);
    expect(isReminderChannelPurpose("reminders_sms")).toBe(true);
  });

  it("rejects a purpose that does not cover a reminder channel", () => {
    expect(isReminderChannelPurpose("location_during_delivery")).toBe(false);
    expect(isReminderChannelPurpose("regular_medicine_templates")).toBe(false);
  });
});

describe("upsertConsent", () => {
  it("creates a granted record on first consent", async () => {
    vi.mocked(V2Consent.findOne).mockResolvedValue(null);
    vi.mocked(V2Consent.create).mockResolvedValue(consentDoc() as never);

    const result = await upsertConsent(CUSTOMER_ID, {
      purpose: "reminders_push",
      granted: true,
      consentTextVersion: "v1",
    });

    expect(result).toMatchObject({ purpose: "reminders_push", granted: true, revokedAt: null });
    expect(V2Consent.create).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: CUSTOMER_ID, portal: "customer", granted: true }),
    );
  });

  it("updates in place on a re-grant, clearing the revocation", async () => {
    const doc = consentDoc({ granted: false, revokedAt: new Date("2026-06-01T00:00:00.000Z") });
    vi.mocked(V2Consent.findOne).mockResolvedValue(doc as never);

    const result = await upsertConsent(CUSTOMER_ID, {
      purpose: "reminders_push",
      granted: true,
      consentTextVersion: "v2",
    });

    expect(result.granted).toBe(true);
    expect(result.revokedAt).toBeNull();
    expect(result.consentTextVersion).toBe("v2");
    expect(doc.save).toHaveBeenCalled();
    expect(V2Consent.create).not.toHaveBeenCalled();
  });

  it("revoking stamps revokedAt and keeps grantedAt", async () => {
    const doc = consentDoc();
    vi.mocked(V2Consent.findOne).mockResolvedValue(doc as never);

    const result = await upsertConsent(CUSTOMER_ID, {
      purpose: "reminders_push",
      granted: false,
      consentTextVersion: "v1",
    });

    expect(result.granted).toBe(false);
    expect(result.revokedAt).toBe("2026-11-24T00:00:00.000Z");
    expect(result.grantedAt).toBe("2026-01-01T00:00:00.000Z");
  });
});

describe("resolveConsentedChannels", () => {
  it("maps granted reminder purposes onto their channels", async () => {
    vi.mocked(V2Consent.find).mockReturnValue(
      selectQuery([{ purpose: "reminders_push" }, { purpose: "reminders_sms" }]) as never,
    );

    const channels = await resolveConsentedChannels(CUSTOMER_ID);

    expect(channels).toEqual(new Set(["push", "sms"]));
  });

  it("returns an empty set when nothing is granted", async () => {
    vi.mocked(V2Consent.find).mockReturnValue(selectQuery([]) as never);

    expect(await resolveConsentedChannels(CUSTOMER_ID)).toEqual(new Set());
  });

  it("ignores a granted purpose that is not a reminder channel", async () => {
    vi.mocked(V2Consent.find).mockReturnValue(
      selectQuery([{ purpose: "regular_medicine_templates" }]) as never,
    );

    expect(await resolveConsentedChannels(CUSTOMER_ID)).toEqual(new Set());
  });
});

describe("requireOwnedConsent", () => {
  it("answers NOT_FOUND for a consent the caller does not own", async () => {
    vi.mocked(V2Consent.findOne).mockResolvedValue(null);

    await expect(requireOwnedConsent(OTHER_CUSTOMER_ID, CONSENT_ID)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(V2Consent.findOne).toHaveBeenCalledWith({
      _id: CONSENT_ID,
      customerId: OTHER_CUSTOMER_ID,
      portal: "customer",
    });
  });
});

describe("listConsents", () => {
  it("returns the customer's consent records as an envelope", async () => {
    vi.mocked(V2Consent.find).mockReturnValue(listQuery([consentDoc()]) as never);

    const result = await listConsents(CUSTOMER_ID);

    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toMatchObject({ id: CONSENT_ID, purpose: "reminders_push" });
    expect(V2Consent.find).toHaveBeenCalledWith({ customerId: CUSTOMER_ID, portal: "customer" });
  });
});

describe("log redaction", () => {
  it("never writes the consent text to a log line", async () => {
    vi.mocked(V2Consent.findOne).mockResolvedValue(null);
    vi.mocked(V2Consent.create).mockResolvedValue(consentDoc({ consentTextVersion: "unique-text" }) as never);

    await upsertConsent(CUSTOMER_ID, {
      purpose: "reminders_push",
      granted: true,
      consentTextVersion: "unique-text",
    });

    expect(log.info).toHaveBeenCalled();
    const [payload] = log.info.mock.calls[0] as [Record<string, unknown>];
    expect(JSON.stringify(payload)).not.toContain("unique-text");
  });
});
