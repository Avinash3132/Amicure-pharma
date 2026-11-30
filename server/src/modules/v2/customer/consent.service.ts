import {
  PortalError,
  REMINDER_CHANNEL_CONSENT_PURPOSE,
  redact,
  type ConsentPurpose,
  type ConsentRecord,
  type ReminderChannel,
} from "@amicure/shared";
import { logger } from "../../../utils/logger";
import { CUSTOMER_PORTAL, V2Consent, type IV2Consent } from "./models";

/**
 * Consent records (V2-C-07).
 *
 * A consent is the *permission* a reminder or template is authorised by. Two rules hold the
 * surface together:
 *
 *  1. **One row per customer per purpose.** The unique `(customerId, portal, purpose)` index means
 *     an upsert updates the row in place, so a revoked-then-regranted consent never forks history
 *     into two documents a reader could disagree about.
 *  2. **Owner-scoped by construction.** Every read and write carries `customerId` in the query, so
 *     a foreign consent id answers `NOT_FOUND` rather than being edited.
 *
 * The purpose→channel map is the frozen `REMINDER_CHANNEL_CONSENT_PURPOSE`; a reminder may only use
 * a channel the customer has granted. Revoking a channel consent *is* the opt-out — there is no
 * separate unsubscribe flag.
 *
 * Contract: shared/src/v2/reminder.ts · PLAN-CONSUMER.md §3 Phase 7
 */

/** The write shape of `UpsertConsentSchema`, described structurally (no Zod import here). */
export interface UpsertConsentInput {
  purpose: ConsentPurpose;
  granted: boolean;
  consentTextVersion: string;
}

const REMINDER_PURPOSES: ReadonlySet<string> = new Set(Object.values(REMINDER_CHANNEL_CONSENT_PURPOSE));

/** True when a purpose names a channel a reminder can be delivered on. */
export function isReminderChannelPurpose(purpose: string): boolean {
  return REMINDER_PURPOSES.has(purpose);
}

function toConsentDto(consent: IV2Consent): ConsentRecord {
  return {
    id: consent._id.toString(),
    purpose: consent.purpose as ConsentPurpose,
    granted: consent.granted,
    consentTextVersion: consent.consentTextVersion,
    grantedAt: consent.grantedAt.toISOString(),
    revokedAt: consent.revokedAt ? consent.revokedAt.toISOString() : null,
  };
}

/** A log line about a consent change. The consent text itself is never stored on the line. */
function logConsentMutation(action: string, consent: IV2Consent): void {
  logger.info(
    redact({
      action,
      consentId: consent._id.toString(),
      purpose: consent.purpose,
      granted: consent.granted,
    }) as Record<string, unknown>,
    "consent mutation",
  );
}

export async function listConsents(customerId: string): Promise<{ data: ConsentRecord[] }> {
  const consents = await V2Consent.find({ customerId, portal: CUSTOMER_PORTAL })
    .sort({ purpose: 1 })
    .lean<IV2Consent[]>();

  return { data: consents.map(toConsentDto) };
}

/**
 * Record the customer's decision for one purpose. Granting stamps `grantedAt`; revoking stamps
 * `revokedAt` and leaves `grantedAt` intact so the audit trail keeps when consent was first given.
 */
export async function upsertConsent(
  customerId: string,
  input: UpsertConsentInput,
): Promise<ConsentRecord> {
  const now = new Date();

  const existing = await V2Consent.findOne({
    customerId,
    portal: CUSTOMER_PORTAL,
    purpose: input.purpose,
  });

  if (existing) {
    existing.granted = input.granted;
    existing.consentTextVersion = input.consentTextVersion;
    if (input.granted) {
      existing.grantedAt = now;
      existing.revokedAt = null;
    } else {
      existing.revokedAt = now;
    }
    await existing.save();

    logConsentMutation("consent.updated", existing);
    return toConsentDto(existing);
  }

  const created = await V2Consent.create({
    portal: CUSTOMER_PORTAL,
    customerId,
    purpose: input.purpose,
    granted: input.granted,
    consentTextVersion: input.consentTextVersion,
    grantedAt: now,
    revokedAt: input.granted ? null : now,
  });

  logConsentMutation("consent.created", created);
  return toConsentDto(created);
}

/**
 * The channels the customer has actually consented to, derived from the granted reminder-purpose
 * records. A missing or revoked purpose is simply absent from the set.
 */
export async function resolveConsentedChannels(
  customerId: string,
): Promise<Set<ReminderChannel>> {
  const granted = await V2Consent.find({
    customerId,
    portal: CUSTOMER_PORTAL,
    granted: true,
  })
    .select({ purpose: 1 })
    .lean<Array<{ purpose: string }>>();

  const purposes = new Set(granted.map((record) => record.purpose));
  const channels = new Set<ReminderChannel>();

  for (const [channel, purpose] of Object.entries(REMINDER_CHANNEL_CONSENT_PURPOSE) as Array<
    [ReminderChannel, ConsentPurpose]
  >) {
    if (purposes.has(purpose)) channels.add(channel);
  }

  return channels;
}

/**
 * Load a consent the caller owns. A reminder must name the consent that covers its channels, and a
 * consent id that is not the caller's answers `NOT_FOUND` rather than being borrowed.
 */
export async function requireOwnedConsent(
  customerId: string,
  consentId: string,
): Promise<IV2Consent> {
  const consent = await V2Consent.findOne({
    _id: consentId,
    customerId,
    portal: CUSTOMER_PORTAL,
  });
  if (!consent) {
    throw new PortalError("NOT_FOUND", "This consent record was not found.");
  }
  return consent;
}
