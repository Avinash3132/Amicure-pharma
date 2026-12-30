import mongoose from "mongoose";
import {
  PortalError,
  sanitizeUntrustedText,
  type V4EmergencyPassportDto,
  type V4EmergencyPassportInput,
  type V4SosCreateInput,
  type V4SosIncidentDto,
} from "@amicure/shared";
import { isProduction, optionalEnv } from "../../../../config/env";
import { requireV4Flag } from "./flags";
import {
  V4EmergencyPassport,
  V4PassportConsent,
  V4SosIncident,
  type IV4EmergencyPassport,
  type IV4PassportConsent,
  type IV4SosIncident,
} from "./models";

const CORE_SOS_ZONES = new Set(["211001", "211002", "211003"]);

function toPassportDto(doc: IV4EmergencyPassport): V4EmergencyPassportDto {
  return {
    bloodGroup: doc.bloodGroup,
    allergies: doc.allergies,
    currentMedicines: doc.currentMedicines,
    familyContacts: doc.familyContacts,
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export async function getV4EmergencyPassport(patientId: string): Promise<V4EmergencyPassportDto> {
  const existing = await V4EmergencyPassport.findOne({ patientId });
  if (!existing) {
    return {
      bloodGroup: { value: "", source: "PATIENT_ENTERED", unknown: true },
      allergies: [],
      currentMedicines: [],
      familyContacts: [],
      updatedAt: new Date(0).toISOString(),
    };
  }
  return toPassportDto(existing);
}

export async function upsertV4EmergencyPassport(
  patientId: string,
  input: V4EmergencyPassportInput,
): Promise<V4EmergencyPassportDto> {
  const updated = await V4EmergencyPassport.findOneAndUpdate(
    { patientId },
    {
      $set: {
        bloodGroup: input.bloodGroup,
        allergies: input.allergies,
        currentMedicines: input.currentMedicines,
        familyContacts: input.familyContacts,
      },
    },
    { upsert: true, new: true },
  );
  return toPassportDto(updated);
}

function toSosDto(
  incident: IV4SosIncident,
  consent: IV4PassportConsent | null,
): V4SosIncidentDto {
  const effectiveConsentState =
    consent === null
      ? null
      : consent.revokedAt || consent.state === "REVOKED"
        ? ("REVOKED" as const)
        : consent.expiresAt.getTime() <= Date.now()
          ? ("EXPIRED" as const)
          : ("ACTIVE" as const);

  return {
    id: incident._id.toString(),
    revision: incident.revision,
    zonePinCode: incident.zonePinCode,
    manualAddress: incident.manualAddress,
    landmark: incident.landmark,
    triage: incident.triage,
    responderSummary: incident.partnerConfirmed
      ? `Partner responder confirmed (${incident.ambulanceStatus})`
      : "No responder confirmed",
    ambulanceStatus: incident.ambulanceStatus,
    doctorStatus: incident.doctorStatus,
    partnerConfirmed: incident.partnerConfirmed,
    ambulanceDetail: incident.ambulanceDetail,
    doctorDetail: incident.doctorDetail,
    familyAlerts: incident.familyAlerts,
    passportConsent: consent
      ? {
          consentId: consent._id.toString(),
          state: effectiveConsentState!,
          sharedFields: consent.sharedFields,
          expiresAt: consent.expiresAt.toISOString(),
        }
      : null,
    cancelRequested: incident.cancelRequested,
    cancelNotice: incident.cancelNotice,
    lastVerifiedAt: incident.lastVerifiedAt ? incident.lastVerifiedAt.toISOString() : null,
    createdAt: incident.createdAt.toISOString(),
    updatedAt: incident.updatedAt.toISOString(),
  };
}

export async function createSosIncident(
  patientId: string,
  input: V4SosCreateInput,
  idempotencyKey: string,
): Promise<{ incident: V4SosIncidentDto; replayed: boolean }> {
  requireV4Flag("FLAG_V4_SOS");

  // Reconcile existing incident cleanly if client retries after timeout/network loss.
  const existing = await V4SosIncident.findOne({ patientId, idempotencyKey });
  if (existing) {
    const consent = existing.passportConsentId
      ? await V4PassportConsent.findById(existing.passportConsentId)
      : null;
    return { incident: toSosDto(existing, consent), replayed: true };
  }

  if (!CORE_SOS_ZONES.has(input.zonePinCode)) {
    throw new PortalError(
      "FORBIDDEN",
      `Partner dispatch is only supported in active emergency zones (${[...CORE_SOS_ZONES].join(", ")}). Call 112 directly.`,
    );
  }

  // AI may format/structure responder handoff note if available; never diagnoses or blocks transmission.
  const rawWhat = sanitizeUntrustedText(input.triage.whatHappened);
  const aiStructuredNote = rawWhat
    ? `Structured triage note (non-diagnostic): Issue="${rawWhat}"; Responsive=${input.triage.isResponsive}; Breathing=${input.triage.breathingNormally}`
    : null;

  const passport = await V4EmergencyPassport.findOne({ patientId });
  const selectedIds = new Set(input.selectedFamilyContactIds);
  const chosenContacts = (passport?.familyContacts ?? []).filter((c) => selectedIds.has(c.contactId));

  // Family alerts NEVER include passport data, and fail/warn honestly when SMS gateway absent.

  const familyAlerts = chosenContacts.map((contact) => ({
    contactId: contact.contactId,
    contactName: contact.name,
    status:
      !isProduction() && optionalEnv("V4_SIMULATE_FAMILY_ALERT_OK") === "true"
        ? ("SENT" as const)
        : ("FAILED" as const),
    includedLocation: input.familyLocationConsent,
    passportAttached: false as const,
    detail:
      !isProduction() && optionalEnv("V4_SIMULATE_FAMILY_ALERT_OK") === "true"
        ? "Local simulation alert dispatched without clinical passport."
        : "SMS gateway unavailable; inform contact directly by phone.",
  }));

  const incident = await V4SosIncident.create({
    patientId,
    idempotencyKey,
    revision: 1,
    zonePinCode: input.zonePinCode,
    manualAddress: sanitizeUntrustedText(input.manualAddress),
    landmark: input.landmark ? sanitizeUntrustedText(input.landmark) : null,
    triage: {
      whatHappened: rawWhat,
      isResponsive: input.triage.isResponsive,
      breathingNormally: input.triage.breathingNormally,
      aiStructuredNote,
    },
    ambulanceStatus: "REQUESTED",
    doctorStatus: "REQUESTED",
    // Never mark confirmed from local timer or button click — awaits genuine partner evidence.
    partnerConfirmed: false,
    ambulanceDetail: "Partner dispatch requested (No responder confirmed yet).",
    doctorDetail: "Doctor callback standby requested.",
    familyAlerts,
    passportConsentId: null,
    cancelRequested: false,
    cancelNotice: null,
    lastVerifiedAt: null,
  });

  let consent: IV4PassportConsent | null = null;
  if (input.sharePassportFields.length > 0) {
    consent = await V4PassportConsent.create({
      patientId,
      sosIncidentId: incident._id.toString(),
      responderId: "pending-assigned-responder",
      responderLabel: "Assigned Emergency Partner Unit",
      sharedFields: input.sharePassportFields,
      state: "ACTIVE",
      expiresAt: new Date(Date.now() + input.passportExpiresInMinutes * 60 * 1000),
      revokedAt: null,
      accessHistory: [],
    });
    incident.passportConsentId = consent._id.toString();
    await incident.save();
  }

  return { incident: toSosDto(incident, consent), replayed: false };
}

export async function listSosIncidents(patientId: string): Promise<V4SosIncidentDto[]> {
  const incidents = await V4SosIncident.find({ patientId }).sort({ createdAt: -1 }).limit(20);
  const consentIds = incidents
    .map((i) => i.passportConsentId)
    .filter((id): id is string => Boolean(id));
  const consents = await V4PassportConsent.find({ _id: { $in: consentIds }, patientId });
  const byId = new Map(consents.map((c) => [c._id.toString(), c]));
  return incidents.map((i) =>
    toSosDto(i, i.passportConsentId ? (byId.get(i.passportConsentId) ?? null) : null),
  );
}

export async function requestCancelSosIncident(
  patientId: string,
  incidentId: string,
  expectedRevision: number,
): Promise<V4SosIncidentDto> {
  if (!mongoose.isValidObjectId(incidentId)) {
    throw new PortalError("NOT_FOUND", "SOS incident not found.");
  }
  const incident = await V4SosIncident.findOne({ _id: incidentId, patientId });
  if (!incident) throw new PortalError("NOT_FOUND", "SOS incident not found.");
  if (incident.revision !== expectedRevision) {
    throw new PortalError("VERSION_CONFLICT", "SOS incident changed; refresh before cancelling.");
  }
  incident.cancelRequested = true;
  incident.cancelNotice =
    "Cancellation request pending partner confirmation. Cancelling in Amicure does NOT cancel any separate 112 call.";
  incident.revision += 1;
  await incident.save();

  const consent = incident.passportConsentId
    ? await V4PassportConsent.findById(incident.passportConsentId)
    : null;
  return toSosDto(incident, consent);
}

export async function revokeSosPassportConsent(
  patientId: string,
  consentId: string,
): Promise<{ consentId: string; state: "REVOKED" }> {
  if (!mongoose.isValidObjectId(consentId)) {
    throw new PortalError("NOT_FOUND", "Passport consent not found.");
  }
  const consent = await V4PassportConsent.findOne({ _id: consentId, patientId });
  if (!consent) throw new PortalError("NOT_FOUND", "Passport consent not found.");
  consent.state = "REVOKED";
  consent.revokedAt = new Date();
  await consent.save();
  return { consentId: consent._id.toString(), state: "REVOKED" };
}

export async function getPassportConsentHistory(patientId: string) {
  const consents = await V4PassportConsent.find({ patientId }).sort({ createdAt: -1 }).limit(20);
  return consents.map((c) => ({
    consentId: c._id.toString(),
    sosIncidentId: c.sosIncidentId,
    responderLabel: c.responderLabel,
    state: c.revokedAt ? "REVOKED" : c.expiresAt.getTime() <= Date.now() ? "EXPIRED" : c.state,
    sharedFields: c.sharedFields,
    expiresAt: c.expiresAt.toISOString(),
    accessHistory: c.accessHistory,
  }));
}

/**
 * Responder-side read endpoint / verification helper:
 * immediately rejects with 403 once revoked or expired, and logs accessHistory cleanly.
 */
export async function readResponderScopedPassport(
  patientId: string,
  consentId: string,
  responderLabel: string,
) {
  const consent = await V4PassportConsent.findOne({ _id: consentId, patientId });
  if (!consent) throw new PortalError("NOT_FOUND", "Consent not found.");
  if (consent.revokedAt || consent.state === "REVOKED") {
    throw new PortalError("FORBIDDEN", "Passport consent has been revoked by the patient.");
  }
  if (consent.expiresAt.getTime() <= Date.now()) {
    consent.state = "EXPIRED";
    await consent.save();
    throw new PortalError("FORBIDDEN", "Passport consent has expired.");
  }

  const passport = await getV4EmergencyPassport(patientId);
  const filtered: Record<string, unknown> = {};
  for (const field of consent.sharedFields) {
    filtered[field] = passport[field as keyof Pick<V4EmergencyPassportDto, "bloodGroup" | "allergies" | "currentMedicines">];
  }
  consent.accessHistory.push({
    accessedBy: responderLabel,
    accessedAt: new Date(),
    fieldsRead: consent.sharedFields,
  });
  await consent.save();

  return filtered;
}

/**
 * Partner update seam (non-production dev simulation or verified webhook consumer).
 * Allows ambulance, doctor, and family alert states to diverge independently.
 */
export async function applyPartnerDispatchUpdate(input: {
  patientId: string;
  incidentId: string;
  ambulanceStatus?: "ACKNOWLEDGED" | "EN_ROUTE" | "ARRIVED" | "CLOSED" | "FAILED";
  doctorStatus?: "ACKNOWLEDGED" | "EN_ROUTE" | "ARRIVED" | "CLOSED" | "FAILED";
  ambulanceDetail?: string;
  doctorDetail?: string;
  familyAlertFailureContactId?: string;
}) {
  const incident = await V4SosIncident.findOne({ _id: input.incidentId, patientId: input.patientId });
  if (!incident) throw new PortalError("NOT_FOUND", "Incident not found.");

  if (input.ambulanceStatus) {
    incident.ambulanceStatus = input.ambulanceStatus;
    if (["ACKNOWLEDGED", "EN_ROUTE", "ARRIVED"].includes(input.ambulanceStatus)) {
      incident.partnerConfirmed = true;
    }
    if (input.ambulanceDetail) incident.ambulanceDetail = input.ambulanceDetail;
  }
  if (input.doctorStatus) {
    incident.doctorStatus = input.doctorStatus;
    if (input.doctorDetail) incident.doctorDetail = input.doctorDetail;
  }
  if (input.familyAlertFailureContactId) {
    for (const alert of incident.familyAlerts) {
      if (alert.contactId === input.familyAlertFailureContactId) {
        alert.status = "FAILED";
        alert.detail = "Carrier delivery failure reported.";
      }
    }
    incident.markModified("familyAlerts");
  }
  incident.lastVerifiedAt = new Date();
  incident.revision += 1;
  await incident.save();

  const consent = incident.passportConsentId
    ? await V4PassportConsent.findById(incident.passportConsentId)
    : null;
  return toSosDto(incident, consent);
}
