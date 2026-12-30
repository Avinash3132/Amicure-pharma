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
import { createRiderRoutes } from "./rider/routes";

/**
 * The `/api/v2` surface.
 *
 * Each portal has real handlers. Production processes select one portal and
 * resolve its trusted host before dispatch. Admin also requires private ingress.
 *
 * Contract: docs/v2/SHARED-BACKEND-CONTRACT.md
 */

export const V2_CONTRACT_VERSION = "v2-phase2";

/**
 * How far each portal's facade has been built. Published per portal so a client can tell the
 * frozen contract (still `v2-phase2`) from the implemented surface.
 */
const PORTAL_READINESS: Record<Portal, "CONTRACT_ONLY" | "PARTIAL"> = {
  customer: "PARTIAL",
  pharmacist: "PARTIAL",
  rider: "PARTIAL",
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

  const routes = {
    customer: createCustomerRoutes,
    rider: createRiderRoutes,
    pharmacist: createPharmacistRoutes,
    admin: createAdminRoutes,
  };
  router.use(routes[portal]());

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
