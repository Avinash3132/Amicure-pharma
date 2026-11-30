import type { NextFunction, Request, Response } from "express";
import { PortalError, type Portal, type V2Role } from "@amicure/shared";
import { getPortalMode, portalsServedByMode, resolvePortalFromHost } from "../config/portal";

/**
 * Portal ingress resolution.
 *
 * The portal is derived from the trusted Host header mapping only. A client cannot select a
 * portal through a path segment, query parameter, body field or forwarded header — trusting
 * any of those would let a caller claim the admin portal.
 */

export interface PortalIdentity {
  userId: string;
  role: V2Role;
  portal: Portal;
  sessionId: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Portal resolved from the trusted host mapping for this request. */
      portal?: Portal;
      /** Populated by `authenticatePortal` once a valid access token is verified. */
      portalIdentity?: PortalIdentity;
    }
  }
}

/**
 * Rejects any request whose Host header does not map to a portal this process is allowed to
 * serve. Unknown hosts and portals outside `PORTAL_MODE` are indistinguishable in the response
 * so the mapping cannot be probed.
 */
export function portalContext(req: Request, _res: Response, next: NextFunction): void {
  const portal = resolvePortalFromHost(req.headers.host);
  if (!portal) {
    next(new PortalError("NOT_FOUND", "This host does not serve an Amicure portal."));
    return;
  }

  if (!portalsServedByMode(getPortalMode()).includes(portal)) {
    next(new PortalError("NOT_FOUND", "This host does not serve an Amicure portal."));
    return;
  }

  req.portal = portal;
  next();
}
