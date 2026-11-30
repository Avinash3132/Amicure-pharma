import {
  API_PREFIX_BY_PORTAL,
  PortalSchema,
  SOCKET_NAMESPACE_BY_PORTAL,
  type Portal,
} from "@amicure/shared";
import { getNodeEnv, isProduction, optionalEnv } from "./env";

/**
 * Portal ingress configuration.
 *
 * One backend source serves every portal. `PORTAL_MODE` decides which routers are
 * mounted, so a public ingress cannot expose admin endpoints even though the code is the
 * same. Portal identity is resolved from the trusted Host mapping — never from a client
 * supplied field or an untrusted forwarded header.
 */

export const PORTAL_MODES = ["all", "customer", "pharmacist", "rider", "admin"] as const;
export type PortalMode = (typeof PORTAL_MODES)[number];

const ALL_PORTALS = PortalSchema.options;

export function getPortalMode(): PortalMode {
  const raw = optionalEnv("PORTAL_MODE");
  if (!raw) return "all";
  if ((PORTAL_MODES as readonly string[]).includes(raw)) return raw as PortalMode;
  throw new Error(`PORTAL_MODE must be one of ${PORTAL_MODES.join(", ")}, received "${raw}"`);
}

/**
 * Which portals this process serves.
 * `all` is a development convenience only; production must pin a single portal so the
 * admin ingress stays private.
 */
export function portalsServedByMode(mode: PortalMode = getPortalMode()): readonly Portal[] {
  if (mode === "all") {
    if (isProduction()) {
      throw new Error(
        "PORTAL_MODE=all is not permitted in production: admin must run behind its own private ingress.",
      );
    }
    return ALL_PORTALS;
  }
  return [mode];
}

/**
 * Trusted host → portal mapping. Values come from `PORTAL_HOST_MAP` as JSON, e.g.
 * {"localhost:5173":"customer","admin.internal":"admin"}.
 *
 * The default map exists so development works with zero configuration. It is
 * development-only; production must supply an explicit map.
 */
const DEFAULT_DEV_HOST_MAP: Readonly<Record<string, Portal>> = {
  "localhost:5173": "customer",
  "localhost:5174": "pharmacist",
  "localhost:5175": "rider",
  "localhost:5176": "admin",
};

export function getTrustedHostMap(): Readonly<Record<string, Portal>> {
  const raw = optionalEnv("PORTAL_HOST_MAP");
  if (!raw) {
    if (isProduction()) {
      throw new Error("PORTAL_HOST_MAP must be configured in production");
    }
    return DEFAULT_DEV_HOST_MAP;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("PORTAL_HOST_MAP must be valid JSON");
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("PORTAL_HOST_MAP must be a JSON object");
  }

  const map: Record<string, Portal> = {};
  for (const [host, portal] of Object.entries(parsed as Record<string, unknown>)) {
    const result = PortalSchema.safeParse(portal);
    if (!result.success) {
      throw new Error(`PORTAL_HOST_MAP["${host}"] is not a known portal`);
    }
    map[host.toLowerCase()] = result.data;
  }
  return map;
}

/**
 * Resolve a portal from the request Host header.
 *
 * Only the Host header is consulted. `X-Forwarded-Host` is ignored deliberately: it is
 * client-controllable unless a trusted proxy has rewritten it, and trusting it would let
 * anyone claim the admin portal.
 */
export function resolvePortalFromHost(host: string | undefined): Portal | null {
  if (!host) return null;
  const map = getTrustedHostMap();
  return map[host.toLowerCase()] ?? null;
}

/** Ports reserved for the portals plus the shared API. */
export const PORTAL_DEV_PORTS: Record<Portal | "api", number> = {
  customer: 5173,
  pharmacist: 5174,
  rider: 5175,
  admin: 5176,
  api: 4000,
};

export function apiPrefixFor(portal: Portal): string {
  return API_PREFIX_BY_PORTAL[portal];
}

export function socketNamespaceFor(portal: Portal): string {
  return SOCKET_NAMESPACE_BY_PORTAL[portal];
}

export function isAdminIngressPrivate(): boolean {
  if (getNodeEnv() !== "production") return true;
  return getPortalMode() === "admin";
}
