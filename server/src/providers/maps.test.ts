import { afterEach, describe, expect, it, vi } from "vitest";
import { getMapsProvider, registerMapsProvider } from "./index";
import {
  createGoogleMapsProvider,
  registerMapsProviderIfConfigured,
  resolveRoutesWithMaps,
} from "./maps";

const ORIGIN = { lat: 25.4358, lng: 81.8463 };
const DEST_A = { lat: 25.4484, lng: 81.8332 };
const DEST_B = { lat: 25.4612, lng: 81.8201 };

type FetchMock = ReturnType<typeof vi.fn<[RequestInfo | URL, RequestInit?], Promise<Response>>>;

function makeFetchMock(): FetchMock {
  return vi.fn<[RequestInfo | URL, RequestInit?], Promise<Response>>();
}

describe("Google Maps provider adapter", () => {
  const originalKey = process.env.GOOGLE_MAPS_API_KEY;

  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env.GOOGLE_MAPS_API_KEY;
    } else {
      process.env.GOOGLE_MAPS_API_KEY = originalKey;
    }
    vi.restoreAllMocks();
  });

  it("calls Google Routes API v2 computeRouteMatrix and parses TWO_WHEELER metrics", async () => {
    const fetchMock = makeFetchMock().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            originIndex: 0,
            destinationIndex: 1,
            distanceMeters: 4210,
            duration: "720s",
            condition: "ROUTE_EXISTS",
          },
          {
            originIndex: 0,
            destinationIndex: 0,
            distanceMeters: 2150,
            duration: "390.4s",
            condition: "ROUTE_EXISTS",
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const provider = createGoogleMapsProvider({
      apiKey: "test-maps-key",
      timeoutMs: 1000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const metrics = await provider.batchRouteMetrics(ORIGIN, [DEST_A, DEST_B], "TWO_WHEELER");

    expect(metrics).toEqual([
      { distanceMeters: 2150, durationSeconds: 390 },
      { distanceMeters: 4210, durationSeconds: 720 },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>)["X-Goog-Api-Key"]).toBe("test-maps-key");
    const parsedBody = JSON.parse(String(init?.body));
    expect(parsedBody.travelMode).toBe("TWO_WHEELER");
    expect(parsedBody.destinations).toHaveLength(2);
  });

  it("throws PROVIDER_NOT_CONFIGURED when GOOGLE_MAPS_API_KEY is absent", async () => {
    delete process.env.GOOGLE_MAPS_API_KEY;
    const provider = createGoogleMapsProvider({
      fetchImpl: makeFetchMock() as unknown as typeof fetch,
    });

    await expect(provider.distanceMeters(ORIGIN, DEST_A)).rejects.toMatchObject({
      code: "PROVIDER_NOT_CONFIGURED",
    });
  });

  it("returns null entries when upstream marks a destination ROUTE_NOT_FOUND", async () => {
    const fetchMock = makeFetchMock().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            originIndex: 0,
            destinationIndex: 0,
            distanceMeters: 1800,
            duration: "300s",
            condition: "ROUTE_EXISTS",
          },
          {
            originIndex: 0,
            destinationIndex: 1,
            condition: "ROUTE_NOT_FOUND",
          },
        ]),
        { status: 200 },
      ),
    );

    const provider = createGoogleMapsProvider({
      apiKey: "k",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const metrics = await provider.batchRouteMetrics(ORIGIN, [DEST_A, DEST_B]);
    expect(metrics).toEqual([{ distanceMeters: 1800, durationSeconds: 300 }, null]);
  });

  it("chunks requests with more than 25 destinations", async () => {
    const fetchMock = makeFetchMock().mockImplementation(async (_url, init) => {
      const parsed = JSON.parse(String(init?.body)) as { destinations: unknown[] };
      const rows = parsed.destinations.map((_, idx) => ({
        originIndex: 0,
        destinationIndex: idx,
        distanceMeters: 1000 + idx,
        duration: "120s",
        condition: "ROUTE_EXISTS",
      }));
      return new Response(JSON.stringify(rows), { status: 200 });
    });

    const destinations = Array.from({ length: 28 }, (_, i) => ({
      lat: ORIGIN.lat + i * 0.001,
      lng: ORIGIN.lng,
    }));
    const provider = createGoogleMapsProvider({
      apiKey: "k",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const metrics = await provider.batchRouteMetrics(ORIGIN, destinations);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(metrics).toHaveLength(28);
    expect(metrics[0]).toEqual({ distanceMeters: 1000, durationSeconds: 120 });
    expect(metrics[27]).toEqual({ distanceMeters: 1002, durationSeconds: 120 });
  });

  it("registers only when GOOGLE_MAPS_API_KEY is configured and resolves custom MapsProviders", async () => {
    delete process.env.GOOGLE_MAPS_API_KEY;
    expect(registerMapsProviderIfConfigured()).toBe(false);
    expect(await resolveRoutesWithMaps(ORIGIN, [DEST_A])).toEqual([null]);

    process.env.GOOGLE_MAPS_API_KEY = "configured-key";
    expect(registerMapsProviderIfConfigured()).toBe(true);
    expect(getMapsProvider().name).toBe("google-routes");

    registerMapsProvider({
      name: "custom-maps",
      async distanceMeters() {
        return 3450;
      },
      async etaSeconds() {
        return 480;
      },
    });
    expect(await resolveRoutesWithMaps(ORIGIN, [DEST_A])).toEqual([
      { distanceMeters: 3450, durationSeconds: 480 },
    ]);

    registerMapsProvider({
      name: "failing-maps",
      async distanceMeters() {
        throw new Error("HTTP 403");
      },
      async etaSeconds() {
        throw new Error("HTTP 403");
      },
    });
    expect(await resolveRoutesWithMaps(ORIGIN, [DEST_A])).toEqual([null]);
  });
});
