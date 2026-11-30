/**
 * Google Maps Route Matrix adapter — the single Maps integration surface in the codebase.
 *
 * Uses Google Maps Routes API v2 (`computeRouteMatrix`) with `travelMode: "TWO_WHEELER"` so a
 * nearby-pharmacy lookup with multiple candidate stores completes in one HTTP request rather than
 * N+1 calls. If Google Maps is unconfigured, times out, denies access, or fails to route a pair,
 * callers use `resolveRoutesWithMaps` and fall back cleanly to spherical Haversine metrics (`D18`).
 *
 * Contract: docs/DECISIONS.md D18, docs/PHASE-REPORTS/phase-04.md, docs/v2/SHARED-BACKEND-CONTRACT.md §6
 */

import { PortalError } from "@amicure/shared";
import { optionalEnv } from "../config/env";
import { logger } from "../utils/logger";
import { getMapsProvider, registerMapsProvider } from "./index";
import type { GeoPoint, MapsProvider } from "./types";

const ROUTES_MATRIX_URL = "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix";
const DEFAULT_TIMEOUT_MS = 3000;
const MAX_DESTINATIONS_PER_BATCH = 25;
const FIELD_MASK = "originIndex,destinationIndex,duration,distanceMeters,status,condition";

export interface RouteMetric {
  distanceMeters: number;
  durationSeconds: number;
}

export interface GoogleMapsAdapterOptions {
  apiKey?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface BatchCapableMapsProvider extends MapsProvider {
  batchRouteMetrics(
    origin: GeoPoint,
    destinations: GeoPoint[],
    mode?: "TWO_WHEELER",
  ): Promise<Array<RouteMetric | null>>;
}

interface RawRouteMatrixElement {
  originIndex?: number;
  destinationIndex?: number;
  duration?: string;
  distanceMeters?: number;
  condition?: string;
  status?: { code?: number; message?: string };
}

function parseDurationSeconds(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const match = /^(\d+(?:\.\d+)?)s$/.exec(raw.trim());
  if (!match) return null;
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds) : null;
}

function toWaypoint(point: GeoPoint) {
  return {
    waypoint: {
      location: {
        latLng: {
          latitude: point.lat,
          longitude: point.lng,
        },
      },
    },
  };
}

function isBatchCapable(provider: MapsProvider): provider is BatchCapableMapsProvider {
  return typeof (provider as Partial<BatchCapableMapsProvider>).batchRouteMetrics === "function";
}

function resolveApiKey(explicitKey?: string): string {
  const key = explicitKey?.trim() || optionalEnv("GOOGLE_MAPS_API_KEY");
  if (!key) {
    throw new PortalError(
      "PROVIDER_NOT_CONFIGURED",
      "Google Maps is not configured. Missing: GOOGLE_MAPS_API_KEY.",
    );
  }
  return key;
}

async function fetchMatrixChunk(
  origin: GeoPoint,
  destinations: GeoPoint[],
  mode: "TWO_WHEELER",
  apiKey: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
): Promise<Array<RouteMetric | null>> {
  const response = await fetchImpl(ROUTES_MATRIX_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": FIELD_MASK,
    },
    body: JSON.stringify({
      origins: [toWaypoint(origin)],
      destinations: destinations.map(toWaypoint),
      travelMode: mode,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Google Routes Matrix HTTP ${response.status}: ${body.slice(0, 200)}`);
  }

  const rows = (await response.json()) as unknown;
  if (!Array.isArray(rows)) {
    throw new Error("Google Routes Matrix returned non-array payload");
  }

  const metrics = new Array<RouteMetric | null>(destinations.length).fill(null);
  for (const raw of rows) {
    if (!raw || typeof raw !== "object") continue;
    const element = raw as RawRouteMatrixElement;
    if ((element.originIndex ?? 0) !== 0) continue;
    const destIdx = element.destinationIndex;
    if (typeof destIdx !== "number" || destIdx < 0 || destIdx >= destinations.length) continue;
    if (element.condition && element.condition !== "ROUTE_EXISTS") continue;
    if (element.status?.code && element.status.code !== 0) continue;
    if (typeof element.distanceMeters !== "number" || !Number.isFinite(element.distanceMeters)) {
      continue;
    }
    const durationSeconds = parseDurationSeconds(element.duration);
    if (durationSeconds === null) continue;

    metrics[destIdx] = {
      distanceMeters: Math.round(element.distanceMeters),
      durationSeconds,
    };
  }

  return metrics;
}

/**
 * Builds a `MapsProvider` backed by Google Maps Routes API v2 (`computeRouteMatrix`).
 */
export function createGoogleMapsProvider(
  options: GoogleMapsAdapterOptions = {},
): BatchCapableMapsProvider {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  async function batchRouteMetrics(
    origin: GeoPoint,
    destinations: GeoPoint[],
    mode: "TWO_WHEELER" = "TWO_WHEELER",
  ): Promise<Array<RouteMetric | null>> {
    if (destinations.length === 0) return [];
    const apiKey = resolveApiKey(options.apiKey);

    const results: Array<RouteMetric | null> = [];
    for (let offset = 0; offset < destinations.length; offset += MAX_DESTINATIONS_PER_BATCH) {
      const slice = destinations.slice(offset, offset + MAX_DESTINATIONS_PER_BATCH);
      const chunkMetrics = await fetchMatrixChunk(
        origin,
        slice,
        mode,
        apiKey,
        timeoutMs,
        fetchImpl,
      );
      results.push(...chunkMetrics);
    }
    return results;
  }

  return {
    name: "google-routes",
    batchRouteMetrics,

    async distanceMeters(from: GeoPoint, to: GeoPoint): Promise<number> {
      const [metric] = await batchRouteMetrics(from, [to], "TWO_WHEELER");
      if (!metric) {
        throw new Error("Google Routes did not return a distance for the requested pair");
      }
      return metric.distanceMeters;
    },

    async etaSeconds(input: {
      from: GeoPoint;
      to: GeoPoint;
      mode: "TWO_WHEELER";
    }): Promise<number> {
      const [metric] = await batchRouteMetrics(input.from, [input.to], input.mode);
      if (!metric) {
        throw new Error("Google Routes did not return an ETA for the requested pair");
      }
      return metric.durationSeconds;
    },
  };
}

export const googleMapsProvider = createGoogleMapsProvider();

/**
 * Registers the adapter only when `GOOGLE_MAPS_API_KEY` is present.
 *
 * Leaving it unregistered when unconfigured makes `getMapsProvider()` throw
 * `PROVIDER_NOT_CONFIGURED`, while nearby lookups catch it and fall back cleanly to Haversine.
 */
export function registerMapsProviderIfConfigured(): boolean {
  if (!optionalEnv("GOOGLE_MAPS_API_KEY")) {
    return false;
  }
  registerMapsProvider(googleMapsProvider);
  return true;
}

/**
 * Resolves driving metrics through whichever `MapsProvider` is registered, returning `null` entries
 * when no provider is configured or when the upstream call fails so callers fall back to Haversine.
 */
export async function resolveRoutesWithMaps(
  origin: GeoPoint,
  destinations: GeoPoint[],
  mode: "TWO_WHEELER" = "TWO_WHEELER",
): Promise<Array<RouteMetric | null>> {
  if (destinations.length === 0) return [];

  let provider: MapsProvider;
  try {
    provider = getMapsProvider();
  } catch {
    return destinations.map(() => null);
  }

  try {
    if (isBatchCapable(provider)) {
      return await provider.batchRouteMetrics(origin, destinations, mode);
    }
    return await Promise.all(
      destinations.map(async (dest) => {
        try {
          const [distanceMeters, durationSeconds] = await Promise.all([
            provider.distanceMeters(origin, dest),
            provider.etaSeconds({ from: origin, to: dest, mode }),
          ]);
          return { distanceMeters: Math.round(distanceMeters), durationSeconds: Math.round(durationSeconds) };
        } catch {
          return null;
        }
      }),
    );
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err), provider: provider.name },
      "Maps provider route refinement failed; falling back to Haversine",
    );
    return destinations.map(() => null);
  }
}
