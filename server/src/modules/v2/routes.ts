import { Router } from "express";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  API_PREFIX_BY_PORTAL,
  DTO_MINIMIZATION,
  PORTAL_ROLES,
  ROLE_CAPABILITIES,
  SOCKET_NAMESPACE_BY_PORTAL,
  PortalError,
  type Portal,
} from "@amicure/shared";
import { authenticatePortal } from "../../middleware/portal-auth";
import { portalContext } from "../../middleware/portal-context";
import { v2ErrorHandler } from "../../middleware/v2-error-handler";
import {
  PORTAL_DEV_PORTS,
  getPortalMode,
  isAdminIngressPrivate,
  portalsServedByMode,
} from "../../config/portal";
import { providerReadiness } from "../../providers";
import { createCustomerRoutes } from "./customer/routes";
import { createPharmacistRoutes } from "./pharmacist/routes";
import { createAdminRoutes } from "./admin/routes";
import { adminIngress } from "./admin/security";

/**
 * The `/api/v2` surface.
 *
 * One process serves every portal, but a request can only reach the facade for the portal its
 * Host header resolves to *and* whose API prefix it used. The admin facade is additionally gated
 * on a private ingress, so a public deployment cannot expose admin routes even if
 * `PORTAL_MODE=all` is set by mistake.
 *
 * The shared contract itself was frozen in Phase 2; feature endpoints are additive and arrive
 * with their owning phase. The customer surface is mounted in Phase 3 (V2-C-03); every other
 * portal still answers an explicit NOT_FOUND rather than a fabricated success.
 *
 * Contract: docs/v2/SHARED-BACKEND-CONTRACT.md
 */

export const V2_CONTRACT_VERSION = "v2-phase2";

/**
 * How far each portal's facade has been built. Published per portal so a client can tell the
 * frozen contract (still `v2-phase2`) from the implemented surface.
 */
const PORTAL_READINESS: Record<Portal, "CONTRACT_ONLY" | "PARTIAL"> = {
  // Identity, catalog, serviceable stores and store-locked cart shipped; orders, prescriptions,
  // payments and tracking are Phase 4+.
  customer: "PARTIAL",
  pharmacist: "PARTIAL",
  rider: "CONTRACT_ONLY",
  admin: "PARTIAL",
};

/** Mount point of this router. Facades mount at the remainder of their published prefix. */
const V2_BASE = "/api/v2";

function contractDescriptor(portal: Portal) {
  return {
    contractVersion: V2_CONTRACT_VERSION,
    portal,
    apiPrefix: API_PREFIX_BY_PORTAL[portal],
    socketNamespace: SOCKET_NAMESPACE_BY_PORTAL[portal],
    devPort: PORTAL_DEV_PORTS[portal],
    accessTokenTtlSeconds: ACCESS_TOKEN_TTL_SECONDS[portal],
    roles: PORTAL_ROLES[portal],
    capabilities: Object.fromEntries(
      PORTAL_ROLES[portal].map((role) => [role, ROLE_CAPABILITIES[role]]),
    ),
    dtoMinimization: DTO_MINIMIZATION,
    providers: providerReadiness(),
    readiness: PORTAL_READINESS[portal],
  };
}

function createFacade(portal: Portal): Router {
  const router = Router();

  // Isolation matrix, step 2: the API prefix must agree with the Host-resolved portal.
  router.use((req, _res, next) => {
    if (req.portal !== portal) {
      next(
        new PortalError(
          "PORTAL_MISMATCH",
          "This API prefix does not serve the portal resolved for this host.",
        ),
      );
      return;
    }
    next();
  });

  if (portal === "admin") router.use(adminIngress);
  router.get("/contract", (_req, res) => {
    res.json(contractDescriptor(portal));
  });

  // The customer facade (Phase 3, V2-C-03) owns `/me` as the profile endpoint
  // (docs/v2/ROUTE-MAP.md §4.1), so it mounts before the isolation echo below.
  if (portal === "customer") {
    router.use(createCustomerRoutes());
  }
  if (portal === "admin") router.use(createAdminRoutes());
  if (portal === "pharmacist") router.use(createPharmacistRoutes());

  // Isolation surface: echoes the resolved identity so token-portal and prefix-portal
  // mismatches are observable end to end. Portals still on the frozen contract keep this probe;
  // for the customer the real handlers above answer first.
  router.get("/me", authenticatePortal, (req, res) => {
    const identity = req.portalIdentity!;
    res.json({
      portal: identity.portal,
      userId: identity.userId,
      role: identity.role,
      sessionId: identity.sessionId,
    });
  });

  // Deny by default: an unimplemented or unknown route is an explicit miss, never a stub.
  router.use((req, _res, next) => {
    next(
      new PortalError("NOT_FOUND", `No ${portal} endpoint matches ${req.method} ${req.originalUrl}.`),
    );
  });

  return router;
}

export function createV2Router(): Router {
  const router = Router();

  // Isolation matrix, step 1: resolve the portal from the trusted Host mapping.
  router.use(portalContext);

  for (const portal of portalsServedByMode(getPortalMode())) {
    if (portal === "admin" && !isAdminIngressPrivate()) continue;
    // The published prefix is absolute; this router is already mounted at V2_BASE.
    const relativePrefix = API_PREFIX_BY_PORTAL[portal].slice(V2_BASE.length) || "/";
    router.use(relativePrefix, createFacade(portal));
  }

  router.use((_req, _res, next) => {
    next(new PortalError("NOT_FOUND", "This endpoint is not available."));
  });
  router.use(v2ErrorHandler);

  return router;
}
