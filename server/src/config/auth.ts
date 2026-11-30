import { randomUUID } from "crypto";
import jwt, { type JwtPayload } from "jsonwebtoken";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  PortalError,
  V2RoleSchema,
  isRoleAllowedInPortal,
  type Portal,
  type V2Role,
} from "@amicure/shared";
import { isProduction, optionalEnv, requireEnv } from "./env";

/**
 * Per-portal token authority.
 *
 * Every portal signs with its own key and declares its own audience and portal claim, so a
 * token minted for one portal can never be replayed against another even though all four
 * portals share this process. The key id travel in the token header so a future key rotation
 * can accept two keys at once.
 *
 * Contract: docs/v2/SHARED-BACKEND-CONTRACT.md §2
 */

const PORTAL_TOKEN_ISSUER = "amicure-pharma";

const KEY_ENV: Record<Portal, string> = {
  customer: "V2_JWT_KEY_CUSTOMER",
  pharmacist: "V2_JWT_KEY_PHARMACIST",
  rider: "V2_JWT_KEY_RIDER",
  admin: "V2_JWT_KEY_ADMIN",
};

const KID_ENV: Record<Portal, string> = {
  customer: "V2_JWT_KID_CUSTOMER",
  pharmacist: "V2_JWT_KID_PHARMACIST",
  rider: "V2_JWT_KID_RIDER",
  admin: "V2_JWT_KID_ADMIN",
};

/** Development-only fallback. Never reachable in production: `requireEnv` throws there. */
const DEV_FALLBACK_KEY = "amicure-dev-only-insecure-signing-key";

export function portalSigningKey(portal: Portal): string {
  if (isProduction()) return requireEnv(KEY_ENV[portal]);
  return optionalEnv(KEY_ENV[portal]) ?? optionalEnv("V2_JWT_DEV_KEY") ?? DEV_FALLBACK_KEY;
}

export function portalKeyId(portal: Portal): string {
  if (isProduction()) return requireEnv(KID_ENV[portal]);
  return optionalEnv(KID_ENV[portal]) ?? `${portal}-dev-1`;
}

export function portalAudience(portal: Portal): string {
  return `${PORTAL_TOKEN_ISSUER}:${portal}`;
}

export interface PortalAccessClaims {
  /** Account id. */
  sub: string;
  role: V2Role;
  portal: Portal;
  /** Session (token family) id — needed for family-scoped revocation. */
  sessionId: string;
  /** Token id, for audit correlation. */
  jti: string;
}

export interface SignedPortalAccessToken {
  token: string;
  expiresInSeconds: number;
  kid: string;
}

export function signPortalAccessToken(input: {
  userId: string;
  role: V2Role;
  portal: Portal;
  sessionId: string;
}): SignedPortalAccessToken {
  if (!isRoleAllowedInPortal(input.role, input.portal)) {
    throw new PortalError(
      "FORBIDDEN",
      `Role ${input.role} is not permitted to hold a ${input.portal} session.`,
    );
  }

  const expiresInSeconds = ACCESS_TOKEN_TTL_SECONDS[input.portal];
  const kid = portalKeyId(input.portal);

  const token = jwt.sign(
    {
      sub: input.userId,
      role: input.role,
      portal: input.portal,
      sid: input.sessionId,
    },
    portalSigningKey(input.portal),
    {
      algorithm: "HS256",
      issuer: PORTAL_TOKEN_ISSUER,
      audience: portalAudience(input.portal),
      expiresIn: expiresInSeconds,
      jwtid: randomUUID(),
      keyid: kid,
    },
  );

  return { token, expiresInSeconds, kid };
}

/**
 * Verify an access token *for a specific portal*. Both the audience and the portal claim are
 * checked, so a customer token presented to the pharmacist facade fails with PORTAL_MISMATCH
 * rather than a generic authentication error.
 */
export function verifyPortalAccessToken(
  token: string,
  portal: Portal,
): PortalAccessClaims {
  let payload: JwtPayload;
  try {
    const verified = jwt.verify(token, portalSigningKey(portal), {
      algorithms: ["HS256"],
      issuer: PORTAL_TOKEN_ISSUER,
      audience: portalAudience(portal),
    });
    if (typeof verified === "string") {
      throw new Error("Token has no claims");
    }
    payload = verified;
  } catch {
    throw new PortalError("UNAUTHENTICATED", "The access token is invalid or expired.");
  }

  if (payload.portal !== portal) {
    throw new PortalError(
      "PORTAL_MISMATCH",
      "This access token does not belong to the requested portal.",
    );
  }

  const role = V2RoleSchema.safeParse(payload.role);
  if (!role.success || !isRoleAllowedInPortal(role.data, portal)) {
    throw new PortalError("FORBIDDEN", "The session role is not permitted on this portal.");
  }

  const sub = payload.sub;
  if (typeof sub !== "string" || sub.length === 0) {
    throw new PortalError("UNAUTHENTICATED", "The access token has no subject.");
  }

  return {
    sub,
    role: role.data,
    portal,
    sessionId: typeof payload.sid === "string" ? payload.sid : "",
    jti: typeof payload.jti === "string" ? payload.jti : "",
  };
}
