import {patientGovernance} from "../../../v4/patient";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import {
  PortalError,
  V4BookVisitInputSchema,
  V4ConfirmRefillDraftInputSchema,
  V4CreateClaimInputSchema,
  V4CreateDonationInputSchema,
  V4CreateLabBookingInputSchema,
  V4CreateRefillDraftInputSchema,
  V4EligibilityCheckInputSchema,
  V4EmergencyPassportInputSchema,
  V4ResubmitClaimInputSchema,
  V4ScheduleDonationPickupInputSchema,
  V4SosCreateInputSchema,
  V4_CONTRACT_VERSION,
  V4_EMERGENCY_NUMBER,
  V4_REVIEWED_EMERGENCY_COPY,
} from "@amicure/shared";
import { readIdempotencyKey } from "../../../idempotency/service";
import { authenticateV4Customer } from "./auth";
import {
  checkVoiceProviderAvailability,
} from "../../../../providers/v3/adapters";
import {
  V4BenefitPlan,
  V4Donation,
  V4InsuranceClaim,
  V4LabBooking,
  V4SosIncident,
  V4VisitBooking,
} from "./models";
import { getV4FeatureDescriptors } from "./flags";
import {
  createSosIncident,
  getPassportConsentHistory,
  getV4EmergencyPassport,
  listSosIncidents,
  requestCancelSosIncident,
  revokeSosPassportConsent,
  upsertV4EmergencyPassport,
} from "./sos.service";
import {
  bookV4Visit,
  cancelV4LabBooking,
  cancelV4Visit,
  createV4Donation,
  createV4LabBooking,
  issueLabReportLink,
  listV4Donations,
  listV4LabBookings,
  listV4LabTests,
  listV4Visits,
  listVisitDoctorsAndSlots,
  readAuthorizedLabReport,
  saveLabReportToHealthHistory,
  scheduleV4DonationPickup,
} from "./services.service";
import {
  confirmRefillDraftToCheckout,
  createInsuranceClaim,
  createVoiceRefillDraft,
  getPatientBenefitPlan,
  listApprovedAyushItems,
  listEligibilityChecks,
  listInsuranceClaims,
  listRefillDrafts,
  previewBenefitCoPay,
  resubmitClaimWithEvidence,
  runInsuranceEligibilityCheck,
} from "./benefits.service";

interface Parsable<TOutput> {
  safeParse(value: unknown):
    | { success: true; data: TOutput }
    | {
        success: false;
        error: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }> };
      };
}

function parseOrThrow<TOutput>(schema: Parsable<TOutput>, value: unknown): TOutput {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new PortalError(
      "VALIDATION_ERROR",
      "The request is not valid.",
      result.error.issues.map((issue) => ({
        path: issue.path.map(String).join(".") || "(root)",
        message: issue.message,
      })),
    );
  }
  return result.data;
}

const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction): void => {
    void fn(req, res, next).catch(next);
  };

export function createCustomerV4Routes(): Router {
  const router = Router();

  // ── Public Pre-Login Contract & Emergency 112 Safety Info ─────────────────
  router.get("/contract", (_req, res) => {
    res.json({
      contractVersion: V4_CONTRACT_VERSION,
      foundationStatus: "SHARED_SIMULATION_ONLY",
      emergencyNumber: V4_EMERGENCY_NUMBER,
      features: getV4FeatureDescriptors(),
      reviewedEmergencyCopy: V4_REVIEWED_EMERGENCY_COPY,
      voiceSupport: checkVoiceProviderAvailability("en"),
    });
  });

  // Always available before login & without GPS/AI/payment
  router.get("/emergency/public-info", (_req, res) => {
    res.json({
      emergencyNumber: V4_EMERGENCY_NUMBER,
      dialUri: `tel:${V4_EMERGENCY_NUMBER}`,
      reviewedCopy: V4_REVIEWED_EMERGENCY_COPY,
      partnerDispatchAvailable:
        getV4FeatureDescriptors().find((f) => f.flag === "FLAG_V4_SOS")?.enabled ?? false,
    });
  });

  // Strict patient authentication + role & portal isolation for all endpoints below
  router.use(authenticateV4Customer);
  router.use(patientGovernance());

  // ── Emergency Passport & Scoped Consents (/care/passport) ─────────────────
  router.get(
    "/passport",
    asyncHandler(async (req, res) => {
      const passport = await getV4EmergencyPassport(req.portalIdentity!.userId);
      const consents = await getPassportConsentHistory(req.portalIdentity!.userId);
      res.json({ passport, consents });
    }),
  );

  router.put(
    "/passport",
    asyncHandler(async (req, res) => {
      const input = parseOrThrow(V4EmergencyPassportInputSchema, req.body);
      const passport = await upsertV4EmergencyPassport(req.portalIdentity!.userId, input);
      res.json({ passport });
    }),
  );

  router.post(
    "/passport/consents/:consentId/revoke",
    asyncHandler(async (req, res) => {
      const revoked = await revokeSosPassportConsent(
        req.portalIdentity!.userId,
        req.params.consentId,
      );
      res.json(revoked);
    }),
  );

  // ── Emergency SOS Dispatch (/sos) ─────────────────────────────────────────
  router.get(
    "/sos",
    asyncHandler(async (req, res) => {
      const incidents = await listSosIncidents(req.portalIdentity!.userId);
      res.json({ data: incidents });
    }),
  );

  router.post(
    "/sos",
    asyncHandler(async (req, res) => {
      const idempotencyKey = readIdempotencyKey(req);
      const input = parseOrThrow(V4SosCreateInputSchema, req.body);
      const outcome = await createSosIncident(req.portalIdentity!.userId, input, idempotencyKey);
      res.status(outcome.replayed ? 200 : 201).json(outcome);
    }),
  );

  router.post(
    "/sos/:id/cancel",
    asyncHandler(async (req, res) => {
      const body = parseOrThrow(z.object({ expectedRevision: z.number().int().min(1) }), req.body);
      const incident = await requestCancelSosIncident(
        req.portalIdentity!.userId,
        req.params.id,
        body.expectedRevision,
      );
      res.json({ incident });
    }),
  );

  // Snapshot reconciliation endpoint (never auto-confirms without partner proof)
  router.get(
    "/sos/:id",
    asyncHandler(async (req, res) => {
      const list = await listSosIncidents(req.portalIdentity!.userId);
      const match = list.find((i) => i.id === req.params.id);
      if (!match) throw new PortalError("NOT_FOUND", "SOS incident not found.");
      res.json({ incident: match });
    }),
  );

  // ── Doctor Home Visits (/visits) ──────────────────────────────────────────
  router.get(
    "/visits/slots",
    asyncHandler(async (_req, res) => {
      const slots = await listVisitDoctorsAndSlots();
      res.json({ data: slots });
    }),
  );

  router.get(
    "/visits",
    asyncHandler(async (req, res) => {
      const visits = await listV4Visits(req.portalIdentity!.userId);
      res.json({ data: visits });
    }),
  );

  router.post(
    "/visits",
    asyncHandler(async (req, res) => {
      const idempotencyKey = readIdempotencyKey(req);
      const input = parseOrThrow(V4BookVisitInputSchema, req.body);
      const outcome = await bookV4Visit(req.portalIdentity!.userId, input, idempotencyKey);
      res.status(outcome.replayed ? 200 : 201).json(outcome);
    }),
  );

  router.post(
    "/visits/:id/cancel",
    asyncHandler(async (req, res) => {
      const body = parseOrThrow(
        z.object({ expectedRevision: z.number().int().min(1), reason: z.string().optional() }),
        req.body,
      );
      const visit = await cancelV4Visit(
        req.portalIdentity!.userId,
        req.params.id,
        body.expectedRevision,
        body.reason,
      );
      res.json({ visit });
    }),
  );

  // ── Home Lab Testing (/lab-bookings) ──────────────────────────────────────
  router.get(
    "/lab-bookings/tests",
    asyncHandler(async (_req, res) => {
      res.json({ data: listV4LabTests() });
    }),
  );

  router.get(
    "/lab-bookings",
    asyncHandler(async (req, res) => {
      res.json({ data: await listV4LabBookings(req.portalIdentity!.userId) });
    }),
  );

  router.post(
    "/lab-bookings",
    asyncHandler(async (req, res) => {
      const idempotencyKey = readIdempotencyKey(req);
      const input = parseOrThrow(V4CreateLabBookingInputSchema, req.body);
      const outcome = await createV4LabBooking(req.portalIdentity!.userId, input, idempotencyKey);
      res.status(outcome.replayed ? 200 : 201).json(outcome);
    }),
  );

  router.post(
    "/lab-bookings/:id/cancel",
    asyncHandler(async (req, res) => {
      const body = parseOrThrow(z.object({ expectedRevision: z.number().int().min(1) }), req.body);
      const booking = await cancelV4LabBooking(
        req.portalIdentity!.userId,
        req.params.id,
        body.expectedRevision,
      );
      res.json({ booking });
    }),
  );

  router.get(
    "/lab-bookings/:id/report-link",
    asyncHandler(async (req, res) => {
      const link = await issueLabReportLink(req.portalIdentity!.userId, req.params.id);
      res.json(link);
    }),
  );

  router.get(
    "/lab-bookings/:id/report",
    asyncHandler(async (req, res) => {
      const token = typeof req.query.token === "string" ? req.query.token : "";
      const file = await readAuthorizedLabReport(req.portalIdentity!.userId, req.params.id, token);
      res.setHeader("Content-Type", file.mimeType);
      res.setHeader("Cache-Control", "no-store, private");
      res.setHeader("Content-Disposition", `inline; filename="${file.fileName}"`);
      res.send(file.data);
    }),
  );

  router.post(
    "/lab-bookings/:id/save-to-history",
    asyncHandler(async (req, res) => {
      const saved = await saveLabReportToHealthHistory(req.portalIdentity!.userId, req.params.id);
      res.json(saved);
    }),
  );

  // ── Medicine Donations (/donations) ───────────────────────────────────────
  router.get(
    "/donations",
    asyncHandler(async (req, res) => {
      res.json({ data: await listV4Donations(req.portalIdentity!.userId) });
    }),
  );

  router.post(
    "/donations",
    asyncHandler(async (req, res) => {
      const idempotencyKey = readIdempotencyKey(req);
      const input = parseOrThrow(V4CreateDonationInputSchema, req.body);
      const outcome = await createV4Donation(req.portalIdentity!.userId, input, idempotencyKey);
      res.status(outcome.replayed ? 200 : 201).json(outcome);
    }),
  );

  router.post(
    "/donations/:id/schedule-pickup",
    asyncHandler(async (req, res) => {
      const input = parseOrThrow(V4ScheduleDonationPickupInputSchema, req.body);
      const donation = await scheduleV4DonationPickup(
        req.portalIdentity!.userId,
        req.params.id,
        input,
      );
      res.json({ donation });
    }),
  );

  // ── Insurance Eligibility & Claims (/eligibility, /claims) ────────────────
  router.get(
    "/eligibility",
    asyncHandler(async (req, res) => {
      res.json({ data: await listEligibilityChecks(req.portalIdentity!.userId) });
    }),
  );

  router.post(
    "/eligibility/check",
    asyncHandler(async (req, res) => {
      const input = parseOrThrow(V4EligibilityCheckInputSchema, req.body);
      const check = await runInsuranceEligibilityCheck(req.portalIdentity!.userId, input);
      res.status(201).json({ check });
    }),
  );

  router.get(
    "/claims",
    asyncHandler(async (req, res) => {
      res.json({ data: await listInsuranceClaims(req.portalIdentity!.userId) });
    }),
  );

  router.post(
    "/claims",
    asyncHandler(async (req, res) => {
      const idempotencyKey = readIdempotencyKey(req);
      const input = parseOrThrow(V4CreateClaimInputSchema, req.body);
      const outcome = await createInsuranceClaim(req.portalIdentity!.userId, input, idempotencyKey);
      res.status(outcome.replayed ? 200 : 201).json(outcome);
    }),
  );

  router.post(
    "/claims/:id/resubmit",
    asyncHandler(async (req, res) => {
      const input = parseOrThrow(V4ResubmitClaimInputSchema, req.body);
      const claim = await resubmitClaimWithEvidence(
        req.portalIdentity!.userId,
        req.params.id,
        input,
      );
      res.json({ claim });
    }),
  );

  // ── Employer Benefits (/benefits) ─────────────────────────────────────────
  router.get(
    "/benefits",
    asyncHandler(async (req, res) => {
      const plan = await getPatientBenefitPlan(req.portalIdentity!.userId);
      res.json({ plan });
    }),
  );

  router.post(
    "/benefits/preview",
    asyncHandler(async (req, res) => {
      const body = parseOrThrow(z.object({ billAmountPaise: z.number().int().min(100) }), req.body);
      const preview = await previewBenefitCoPay(req.portalIdentity!.userId, body.billAmountPaise);
      res.json({ preview });
    }),
  );

  // ── Approved AYUSH Items & Refill Drafts (/refill-drafts) ─────────────────
  router.get(
    "/ayush",
    asyncHandler(async (_req, res) => {
      res.json({ data: await listApprovedAyushItems() });
    }),
  );

  router.get(
    "/refill-drafts",
    asyncHandler(async (req, res) => {
      res.json({ data: await listRefillDrafts(req.portalIdentity!.userId) });
    }),
  );

  router.post(
    "/refill-drafts",
    asyncHandler(async (req, res) => {
      const input = parseOrThrow(V4CreateRefillDraftInputSchema, req.body);
      const draft = await createVoiceRefillDraft(req.portalIdentity!.userId, input);
      res.status(201).json({ draft });
    }),
  );

  router.post(
    "/refill-drafts/:id/confirm",
    asyncHandler(async (req, res) => {
      const input = parseOrThrow(V4ConfirmRefillDraftInputSchema, req.body);
      const outcome = await confirmRefillDraftToCheckout(
        req.portalIdentity!.userId,
        req.params.id,
        input,
      );
      res.json(outcome);
    }),
  );

  // Case tracker summary across active V4 patient items (strictly owned by patientId)
  router.get(
    "/summary",
    asyncHandler(async (req, res) => {
      const patientId = req.portalIdentity!.userId;
      const [sos, visits, labs, donations, claims, plan] = await Promise.all([
        V4SosIncident.countDocuments({ patientId, cancelRequested: false }),
        V4VisitBooking.countDocuments({ patientId, status: { $in: ["REQUESTED", "CONFIRMED", "REASSIGNED"] } }),
        V4LabBooking.countDocuments({ patientId, status: { $ne: "CANCELLED" } }),
        V4Donation.countDocuments({ patientId }),
        V4InsuranceClaim.countDocuments({ patientId }),
        V4BenefitPlan.findOne({ patientId }).lean(),
      ]);
      res.json({
        activeCounts: { sos, visits, labs, donations, claims, hasEmployerPlan: Boolean(plan) },
      });
    }),
  );

  return router;
}
