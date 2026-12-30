import {careRoutes} from "../../v3/foundation/care-routes";
import { Router, type Request, type Response } from "express";
import {
  CUSTOMER_REFRESH_COOKIE,
  CUSTOMER_REFRESH_COOKIE_OPTIONS,
  CUSTOMER_REFRESH_TTL_DAYS,
  CancelOrderRequestSchema,
  CartValidateRequestSchema,
  CatalogSearchQuerySchema,
  ConfirmRerouteRequestSchema,
  CreateMedicineTemplateSchema,
  CreateOrderRequestSchema,
  CreateReminderSchema,
  DdiCheckRequestSchema,
  ExpressEligibilityQuerySchema,
  MongoIdSchema,
  NearbyStoresRequestSchema,
  OrderListQuerySchema,
  PartialConsentRequestSchema,
  PaymentIntentRequestSchema,
  PortalError,
  PrescriptionUploadRequestSchema,
  RegisterDeviceSchema,
  RequestCustomerOtpSchema,
  UpdateCustomerProfileSchema,
  UpdateMedicineTemplateSchema,
  UpdateReminderSchema,
  UpsertConsentSchema,
  UpsertCustomerAddressSchema,
  UrgentOrderRequestSchema,
  VerifyCustomerOtpSchema,
  WEBHOOK_SIGNATURE_HEADER,
} from "@amicure/shared";
import { authenticatePortal, requireCapability } from "../../../middleware/portal-auth";
import { requireIdempotencyKey } from "../../idempotency/service";
import { recordAudit } from "../../audit/service";
import {
  createCustomerAddress,
  deleteCustomerAddress,
  getCustomerProfile,
  listCustomerAddresses,
  requestCustomerOtp,
  revokeCustomerRefreshToken,
  rotateCustomerRefreshToken,
  updateCustomerAddress,
  updateCustomerProfile,
  verifyCustomerOtp,
} from "./identity.service";
import { findServiceableStores, getMedicineDetail, searchCatalog, validateCart } from "./catalog.service";
import {
  cancelOrder,
  confirmReroute,
  consentPartial,
  createOrder,
  getOrderDetail,
  listOrders,
} from "../orders/order.service";
import { createPaymentIntent, getPaymentStatus, handleRazorpayWebhook } from "../orders/payment.service";
import { getPrescriptionStatus, uploadPrescription } from "../orders/prescription.service";
import {
  getDeliveryHandoverOtp,
  getExpressEligibility,
  getOrderTracking,
  requestUrgent,
} from "../orders/tracking.service";
import {
  createTemplate,
  deleteTemplate,
  getTemplate,
  listTemplates,
  updateTemplate,
} from "./template.service";
import { evaluateDdi } from "./ddi.service";
import { listConsents, upsertConsent } from "./consent.service";
import { registerDevice } from "./device.service";
import { createCustomerV4Routes } from "./v4/routes";
import {
  createReminder,
  deleteReminder,
  getReminder,
  listReminders,
  updateReminder,
} from "./reminder.service";

/**
 * The `/api/v2/customer` facade (V2-C-03).
 *
 * Mounted inside the existing V2 router — one router tree, one auth mechanism
 * (`docs/v2/DEPENDENCIES.md` §7). Every handler shapes its response from the frozen shared
 * contract and returns the shared error envelope; the deny-by-default handler in
 * `modules/v2/routes.ts` still answers anything not listed here.
 *
 * Contract: docs/v2/ROUTE-MAP.md §4.1
 */

/**
 * The shared schemas come from `@amicure/shared`; this server module does not depend on Zod
 * directly, so validation is described structurally. Only `safeParse` is used, and its failure
 * shape is mapped onto the shared error envelope.
 */
interface Parsable<TOutput> {
  safeParse(value: unknown):
    | { success: true; data: TOutput }
    | {
        success: false;
        error: { issues: ReadonlyArray<{ path: ReadonlyArray<string | number>; message: string }> };
      };
}

/**
 * Zod failures must become `VALIDATION_ERROR`. The V2 error terminal only renders
 * `PortalError`, so an unmapped validation failure would surface as INTERNAL_ERROR.
 */
function parseOrThrow<TOutput>(schema: Parsable<TOutput>, value: unknown): TOutput {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new PortalError(
      "VALIDATION_ERROR",
      "The request is not valid.",
      result.error.issues.map((issue) => ({
        path: issue.path.join(".") || "(root)",
        message: issue.message,
      })),
    );
  }
  return result.data;
}

function requireObjectId(value: string, message: string): string {
  if (!MongoIdSchema.safeParse(value).success) {
    throw new PortalError("NOT_FOUND", message);
  }
  return value;
}

function correlationIdOf(req: Request): string {
  return (req.headers["x-request-id"] as string | undefined) ?? "unknown";
}

function setRefreshCookie(res: Response, token: string): void {
  res.cookie(CUSTOMER_REFRESH_COOKIE, token, {
    ...CUSTOMER_REFRESH_COOKIE_OPTIONS,
    maxAge: CUSTOMER_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie(CUSTOMER_REFRESH_COOKIE, CUSTOMER_REFRESH_COOKIE_OPTIONS);
}

function readRefreshCookie(req: Request): string | undefined {
  const value = (req.cookies as Record<string, unknown> | undefined)?.[CUSTOMER_REFRESH_COOKIE];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * `GET /stores` carries the cart as a JSON-encoded `items` query parameter, because the frozen
 * request contract (`NearbyStoresRequestSchema`) takes the basket as a structured array so
 * `canFulfilAll` can be answered for the real basket.
 */
function parseStoresQuery(query: Record<string, unknown>): unknown {
  const rawItems = query.items;
  let items: unknown = [];

  if (typeof rawItems === "string" && rawItems.trim().length > 0) {
    try {
      items = JSON.parse(rawItems);
    } catch {
      throw new PortalError("VALIDATION_ERROR", "The request is not valid.", [
        { path: "items", message: "Must be a JSON-encoded array of { medicineId, quantity }." },
      ]);
    }
  }

  return {
    lat: query.lat === undefined ? undefined : Number(query.lat),
    lng: query.lng === undefined ? undefined : Number(query.lng),
    radiusMeters: query.radiusMeters === undefined ? undefined : Number(query.radiusMeters),
    items,
  };
}

export function createCustomerRoutes(): Router {
  const router = Router();
  router.use("/healthcare/v3",careRoutes("patient"));

  // ─── Auth (unauthenticated by design) ──────────────────────────────────────

  router.post("/auth/request-otp", async (req, res, next) => {
    try {
      const { phone } = parseOrThrow(RequestCustomerOtpSchema, req.body);
      res.status(200).json(await requestCustomerOtp(phone, req.ip ?? "unknown"));
    } catch (error) {
      next(error);
    }
  });

  router.post("/auth/verify-otp", async (req, res, next) => {
    try {
      const input = parseOrThrow(VerifyCustomerOtpSchema, req.body);
      const { refreshToken, session } = await verifyCustomerOtp({
        ...input,
        correlationId: correlationIdOf(req),
      });
      setRefreshCookie(res, refreshToken);
      res.status(200).json(session);
    } catch (error) {
      next(error);
    }
  });

  router.post("/auth/refresh", async (req, res, next) => {
    try {
      const token = readRefreshCookie(req);
      if (!token) {
        throw new PortalError("UNAUTHENTICATED", "A refresh session is required.");
      }
      const { refreshToken, session } = await rotateCustomerRefreshToken(
        token,
        correlationIdOf(req),
      );
      setRefreshCookie(res, refreshToken);
      res.status(200).json(session);
    } catch (error) {
      next(error);
    }
  });

  router.post("/auth/logout", async (req, res, next) => {
    try {
      await revokeCustomerRefreshToken(readRefreshCookie(req));
      clearRefreshCookie(res);
      await recordAudit({
        portal: "customer",
        actorId: null,
        actorRole: "customer",
        action: "auth.logout",
        resource: "session",
        correlationId: correlationIdOf(req),
      });
      res.status(200).json({ success: true });
    } catch (error) {
      next(error);
    }
  });

  // ─── Profile ───────────────────────────────────────────────────────────────

  router.get(
    "/me",
    authenticatePortal,
    requireCapability("profile.manage.own"),
    async (req, res, next) => {
      try {
        res.status(200).json(await getCustomerProfile(req.portalIdentity!.userId));
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/me",
    authenticatePortal,
    requireCapability("profile.manage.own"),
    async (req, res, next) => {
      try {
        const input = parseOrThrow(UpdateCustomerProfileSchema, req.body);
        res.status(200).json(await updateCustomerProfile(req.portalIdentity!.userId, input));
      } catch (error) {
        next(error);
      }
    },
  );

  // ─── Addresses (owner-scoped) ──────────────────────────────────────────────

  router.get(
    "/me/addresses",
    authenticatePortal,
    requireCapability("address.manage.own"),
    async (req, res, next) => {
      try {
        res.status(200).json({ data: await listCustomerAddresses(req.portalIdentity!.userId) });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/me/addresses",
    authenticatePortal,
    requireCapability("address.manage.own"),
    async (req, res, next) => {
      try {
        const input = parseOrThrow(UpsertCustomerAddressSchema, req.body);
        const address = await createCustomerAddress(req.portalIdentity!.userId, input);
        res.status(201).json(address);
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/me/addresses/:id",
    authenticatePortal,
    requireCapability("address.manage.own"),
    async (req, res, next) => {
      try {
        const addressId = requireObjectId(req.params.id, "This address was not found.");
        const input = parseOrThrow(UpsertCustomerAddressSchema, req.body);
        res
          .status(200)
          .json(await updateCustomerAddress(req.portalIdentity!.userId, addressId, input));
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete(
    "/me/addresses/:id",
    authenticatePortal,
    requireCapability("address.manage.own"),
    async (req, res, next) => {
      try {
        const addressId = requireObjectId(req.params.id, "This address was not found.");
        await deleteCustomerAddress(req.portalIdentity!.userId, addressId);
        res.status(200).json({ success: true });
      } catch (error) {
        next(error);
      }
    },
  );

  // ─── Catalog (public reads) ────────────────────────────────────────────────

  router.get("/medicines", async (req, res, next) => {
    try {
      const query = parseOrThrow(CatalogSearchQuerySchema, req.query);
      res.status(200).json(await searchCatalog(query));
    } catch (error) {
      next(error);
    }
  });

  router.get("/medicines/:id", async (req, res, next) => {
    try {
      const medicineId = requireObjectId(req.params.id, "This medicine was not found.");
      res.status(200).json(await getMedicineDetail(medicineId));
    } catch (error) {
      next(error);
    }
  });

  router.get("/stores", async (req, res, next) => {
    try {
      const input = parseOrThrow(
        NearbyStoresRequestSchema,
        parseStoresQuery(req.query as Record<string, unknown>),
      );
      res.status(200).json(await findServiceableStores(input));
    } catch (error) {
      next(error);
    }
  });

  // ─── Store-locked cart ─────────────────────────────────────────────────────

  router.post(
    "/cart/validate",
    authenticatePortal,
    requireCapability("cart.validate"),
    async (req, res, next) => {
      try {
        const input = parseOrThrow(CartValidateRequestSchema, req.body);
        res.status(200).json(await validateCart(input));
      } catch (error) {
        next(error);
      }
    },
  );

  // ─── Orders (V2-C-04) ──────────────────────────────────────────────────────

  router.post(
    "/orders",
    authenticatePortal,
    requireCapability("order.create"),
    // An order reserves stock, so a retried request must not reserve twice.
    requireIdempotencyKey,
    async (req, res, next) => {
      try {
        const input = parseOrThrow(CreateOrderRequestSchema, req.body);
        const outcome = await createOrder(req.portalIdentity!.userId, input, {
          correlationId: correlationIdOf(req),
          idempotencyKey: res.locals.idempotencyKey as string,
        });
        res.status(outcome.statusCode).json(outcome.body);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/orders",
    authenticatePortal,
    requireCapability("order.read.own"),
    async (req, res, next) => {
      try {
        const query = parseOrThrow(OrderListQuerySchema, req.query);
        res.status(200).json(await listOrders(req.portalIdentity!.userId, query));
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/orders/:id",
    authenticatePortal,
    requireCapability("order.read.own"),
    async (req, res, next) => {
      try {
        const orderId = requireObjectId(req.params.id, "This order was not found.");
        res.status(200).json(await getOrderDetail(req.portalIdentity!.userId, orderId));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/orders/:id/cancel",
    authenticatePortal,
    requireCapability("order.read.own"),
    async (req, res, next) => {
      try {
        const orderId = requireObjectId(req.params.id, "This order was not found.");
        const input = parseOrThrow(CancelOrderRequestSchema, req.body ?? {});
        res
          .status(200)
          .json(await cancelOrder(req.portalIdentity!.userId, orderId, input.reason, correlationIdOf(req)));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/orders/:id/reroute/confirm",
    authenticatePortal,
    requireCapability("order.read.own"),
    async (req, res, next) => {
      try {
        const orderId = requireObjectId(req.params.id, "This order was not found.");
        const input = parseOrThrow(ConfirmRerouteRequestSchema, req.body);
        res
          .status(200)
          .json(await confirmReroute(req.portalIdentity!.userId, orderId, input, correlationIdOf(req)));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/orders/:id/partial-consent",
    authenticatePortal,
    requireCapability("order.read.own"),
    async (req, res, next) => {
      try {
        const orderId = requireObjectId(req.params.id, "This order was not found.");
        const input = parseOrThrow(PartialConsentRequestSchema, req.body);
        res
          .status(200)
          .json(await consentPartial(req.portalIdentity!.userId, orderId, input, correlationIdOf(req)));
      } catch (error) {
        next(error);
      }
    },
  );

  // ─── Prescriptions (V2-C-04) ───────────────────────────────────────────────

  router.post(
    "/prescriptions",
    authenticatePortal,
    requireCapability("prescription.upload"),
    async (req, res, next) => {
      try {
        const input = parseOrThrow(PrescriptionUploadRequestSchema, req.body);
        const prescription = await uploadPrescription(
          req.portalIdentity!.userId,
          input,
          correlationIdOf(req),
        );
        res.status(201).json(prescription);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/prescriptions/:id",
    authenticatePortal,
    requireCapability("prescription.upload"),
    async (req, res, next) => {
      try {
        const prescriptionId = requireObjectId(req.params.id, "This prescription was not found.");
        res
          .status(200)
          .json(await getPrescriptionStatus(req.portalIdentity!.userId, prescriptionId));
      } catch (error) {
        next(error);
      }
    },
  );

  // ─── Payments (V2-C-04) ────────────────────────────────────────────────────

  // There is no dedicated "pay" capability in the frozen matrix, so the intent is gated by the
  // capability that owns the order lifecycle and the status read by the read capability.
  router.post(
    "/payments/intent",
    authenticatePortal,
    requireCapability("order.create"),
    requireIdempotencyKey,
    async (req, res, next) => {
      try {
        const input = parseOrThrow(PaymentIntentRequestSchema, req.body);
        res
          .status(201)
          .json(await createPaymentIntent(req.portalIdentity!.userId, input, correlationIdOf(req)));
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/payments/:orderId",
    authenticatePortal,
    requireCapability("order.read.own"),
    async (req, res, next) => {
      try {
        const orderId = requireObjectId(req.params.orderId, "This order was not found.");
        res.status(200).json(await getPaymentStatus(req.portalIdentity!.userId, orderId));
      } catch (error) {
        next(error);
      }
    },
  );

  // ─── Live tracking, express and urgent (V2-C-05) ───────────────────────────

  /**
   * The tracking read. Owner-scoped: the order lookup carries the ownership, so a foreign id
   * answers NOT_FOUND. The map stays closed until the parcel is out for delivery, and the ETA is
   * null while the routing provider is unbound (B3) rather than an invented number.
   */
  router.get(
    "/orders/:id/tracking",
    authenticatePortal,
    requireCapability("order.read.own"),
    async (req, res, next) => {
      try {
        const orderId = requireObjectId(req.params.id, "This order was not found.");
        res.status(200).json(await getOrderTracking(req.portalIdentity!.userId, orderId));
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * The handover code the customer reads to the rider. Owner-only — another customer asking for the
   * same order id gets NOT_FOUND, never a code.
   */
  router.get(
    "/orders/:id/delivery-otp",
    authenticatePortal,
    requireCapability("order.read.own"),
    async (req, res, next) => {
      try {
        const orderId = requireObjectId(req.params.id, "This order was not found.");
        res.status(200).json(await getDeliveryHandoverOtp(req.portalIdentity!.userId, orderId));
      } catch (error) {
        next(error);
      }
    },
  );

  /** Zone-scoped express availability, keyed by the pilot pin code (B6). */
  router.get(
    "/express/eligibility",
    authenticatePortal,
    requireCapability("order.create"),
    async (req, res, next) => {
      try {
        const { pinCode } = parseOrThrow(ExpressEligibilityQuerySchema, req.query);
        res.status(200).json(await getExpressEligibility(pinCode));
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * Ask for an urgent order. Gated by the same own-order capability as the other order actions;
   * ownership and version are checked before the (release-blocked) emergency flag, so a foreign or
   * stale request is answered honestly rather than masked by a flag error.
   */
  router.post(
    "/orders/:id/urgent",
    authenticatePortal,
    requireCapability("order.read.own"),
    async (req, res, next) => {
      try {
        const orderId = requireObjectId(req.params.id, "This order was not found.");
        const input = parseOrThrow(UrgentOrderRequestSchema, req.body);
        await requestUrgent(req.portalIdentity!.userId, orderId, input);
        res.status(202).json({ success: true });
      } catch (error) {
        next(error);
      }
    },
  );

  // ─── Saved templates and DDI (V2-C-06) ─────────────────────────────────────

  /**
   * There is no dedicated template capability in the frozen matrix, so templates and the DDI
   * check are gated by `cart.validate`: both exist only to shape a valid cart. The zone flag
   * (`FLAG_TEMPLATES`) is enforced inside the service, which is release-blocked on B1 — so in
   * production these routes answer `FLAG_DISABLED` until the Guide limit is decided.
   */
  router.get(
    "/templates",
    authenticatePortal,
    requireCapability("cart.validate"),
    async (req, res, next) => {
      try {
        res.status(200).json(await listTemplates(req.portalIdentity!.userId));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/templates",
    authenticatePortal,
    requireCapability("cart.validate"),
    async (req, res, next) => {
      try {
        const input = parseOrThrow(CreateMedicineTemplateSchema, req.body);
        res.status(201).json(await createTemplate(req.portalIdentity!.userId, input));
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/templates/:id",
    authenticatePortal,
    requireCapability("cart.validate"),
    async (req, res, next) => {
      try {
        const templateId = requireObjectId(req.params.id, "This template was not found.");
        res.status(200).json(await getTemplate(req.portalIdentity!.userId, templateId));
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/templates/:id",
    authenticatePortal,
    requireCapability("cart.validate"),
    async (req, res, next) => {
      try {
        const templateId = requireObjectId(req.params.id, "This template was not found.");
        const input = parseOrThrow(UpdateMedicineTemplateSchema, req.body);
        res.status(200).json(await updateTemplate(req.portalIdentity!.userId, templateId, input));
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete(
    "/templates/:id",
    authenticatePortal,
    requireCapability("cart.validate"),
    async (req, res, next) => {
      try {
        const templateId = requireObjectId(req.params.id, "This template was not found.");
        await deleteTemplate(req.portalIdentity!.userId, templateId);
        res.status(200).json({ success: true });
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * Pairwise DDI for an explicit basket. The same evaluation the cart uses, exposed so the client
   * can include a consented regular-medicine list alongside the cart items.
   */
  router.post(
    "/ddi/check",
    authenticatePortal,
    requireCapability("cart.validate"),
    async (req, res, next) => {
      try {
        const input = parseOrThrow(DdiCheckRequestSchema, req.body);
        res.status(200).json(evaluateDdi(input.medicineIds));
      } catch (error) {
        next(error);
      }
    },
  );

  // ─── Reminders, consent and devices (V2-C-07) ──────────────────────────────

  /**
   * There is no dedicated reminder/consent/device capability in the frozen matrix, so all of these
   * are gated by `profile.manage.own`: each endpoint manages only the caller's own settings. The
   * reminder surface is further gated in the service by the zone flag `FLAG_REMINDERS`, which is
   * release-blocked on the FCM/WhatsApp/DLT approvals and the consent text (B8) — so in production
   * these routes answer `FLAG_DISABLED` until that is resolved.
   */
  router.get(
    "/reminders",
    authenticatePortal,
    requireCapability("profile.manage.own"),
    async (req, res, next) => {
      try {
        res.status(200).json(await listReminders(req.portalIdentity!.userId));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/reminders",
    authenticatePortal,
    requireCapability("profile.manage.own"),
    async (req, res, next) => {
      try {
        const input = parseOrThrow(CreateReminderSchema, req.body);
        res.status(201).json(await createReminder(req.portalIdentity!.userId, input));
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/reminders/:id",
    authenticatePortal,
    requireCapability("profile.manage.own"),
    async (req, res, next) => {
      try {
        const reminderId = requireObjectId(req.params.id, "This reminder was not found.");
        res.status(200).json(await getReminder(req.portalIdentity!.userId, reminderId));
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/reminders/:id",
    authenticatePortal,
    requireCapability("profile.manage.own"),
    async (req, res, next) => {
      try {
        const reminderId = requireObjectId(req.params.id, "This reminder was not found.");
        const input = parseOrThrow(UpdateReminderSchema, req.body);
        res.status(200).json(await updateReminder(req.portalIdentity!.userId, reminderId, input));
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete(
    "/reminders/:id",
    authenticatePortal,
    requireCapability("profile.manage.own"),
    async (req, res, next) => {
      try {
        const reminderId = requireObjectId(req.params.id, "This reminder was not found.");
        await deleteReminder(req.portalIdentity!.userId, reminderId);
        res.status(200).json({ success: true });
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * The customer's consent records. The read is what makes opt-out visible: a granted channel is
   * exactly what authorises a reminder channel, and revoking one is the opt-out. `POST` is an
   * upsert keyed by `(customer, purpose)`, so re-granting never forks a second row.
   */
  router.get(
    "/consents",
    authenticatePortal,
    requireCapability("profile.manage.own"),
    async (req, res, next) => {
      try {
        res.status(200).json(await listConsents(req.portalIdentity!.userId));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/consents",
    authenticatePortal,
    requireCapability("profile.manage.own"),
    async (req, res, next) => {
      try {
        const input = parseOrThrow(UpsertConsentSchema, req.body);
        res.status(200).json(await upsertConsent(req.portalIdentity!.userId, input));
      } catch (error) {
        next(error);
      }
    },
  );

  /**
   * Push device-token registration. The token identifies an installation, so registering it
   * reassigns the owner to the current session and refreshes `lastSeenAt`; re-registering the same
   * token is not an error. The token value is never echoed into a log line.
   */
  router.post(
    "/devices",
    authenticatePortal,
    requireCapability("profile.manage.own"),
    async (req, res, next) => {
      try {
        const input = parseOrThrow(RegisterDeviceSchema, req.body);
        res.status(201).json(await registerDevice(req.portalIdentity!.userId, input));
      } catch (error) {
        next(error);
      }
    },
  );

  // ─── V4 Consumer Healthcare + Community (mounted at /api/v2/customer/v4) ─
  router.use("/v4", createCustomerV4Routes());

  // ─── Provider webhook (unauthenticated by design) ──────────────────────────

  /**
   * Signature-verified against the **raw** bytes, so the JSON parse the rest of the app performs
   * cannot be used to replay or forge an event. Deliberately not behind `authenticatePortal`:
   * the caller is Razorpay, and the signature is the authentication.
   */
  router.post("/webhooks/razorpay", async (req, res, next) => {
    try {
      const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
      if (!rawBody) {
        throw new PortalError("VALIDATION_ERROR", "The raw request body is required.");
      }
      const result = await handleRazorpayWebhook({
        rawBody,
        signature: req.header(WEBHOOK_SIGNATURE_HEADER),
        body: req.body,
        correlationId: correlationIdOf(req),
      });
      res.status(200).json({ received: true, outcome: result.outcome });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
