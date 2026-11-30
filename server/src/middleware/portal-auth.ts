import type { NextFunction, Request, Response } from "express";
import {
  PHARMACIST_ONLY_CAPABILITIES,
  PortalError,
  can,
  type Capability,
} from "@amicure/shared";
import { verifyPortalAccessToken } from "../config/auth";

/**
 * Portal authentication and capability enforcement for every `/api/v2` facade.
 *
 * The portal is resolved once by `portalContext`; this middleware only verifies the access
 * token against *that* portal, so token-portal mismatches are rejected before any handler runs.
 */

const BEARER_PATTERN = /^Bearer\s+(\S+)$/i;

export function authenticatePortal(req: Request, _res: Response, next: NextFunction): void {
  const portal = req.portal;
  if (!portal) {
    next(new PortalError("UNAUTHENTICATED", "The portal could not be resolved for this request."));
    return;
  }

  const token = req.header("authorization")?.match(BEARER_PATTERN)?.[1];
  if (!token) {
    next(new PortalError("UNAUTHENTICATED", "A bearer access token is required."));
    return;
  }

  try {
    const claims = verifyPortalAccessToken(token, portal);
    req.portalIdentity = {
      userId: claims.sub,
      role: claims.role,
      portal,
      sessionId: claims.sessionId,
    };
    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Capability guard.
 *
 * Clinical capabilities are additionally pinned to the `pharmacist` role here, so a future edit
 * to the role matrix cannot silently hand prescription approvals or DDI acknowledgement to
 * `store_staff` or to an admin account.
 */
export function requireCapability(capability: Capability) {
  const pharmacistOnly = (PHARMACIST_ONLY_CAPABILITIES as readonly string[]).includes(capability);

  return (req: Request, _res: Response, next: NextFunction): void => {
    const identity = req.portalIdentity;
    if (!identity) {
      next(new PortalError("UNAUTHENTICATED", "Authentication is required."));
      return;
    }

    if (pharmacistOnly && identity.role !== "pharmacist") {
      next(
        new PortalError(
          "FORBIDDEN",
          "This action requires a licensed pharmacist session.",
        ),
      );
      return;
    }

    if (!can(identity.role, capability)) {
      next(new PortalError("FORBIDDEN", "You do not have permission to perform this action."));
      return;
    }

    next();
  };
}
