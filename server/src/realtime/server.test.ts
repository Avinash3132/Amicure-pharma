/**
 * V2-C-02: realtime transport contract.
 *
 * The transport is attached to the HTTP server at boot, so these tests pin the pure pieces:
 * envelope construction, the no-op behaviour before attach, and the room naming that later
 * phases emit into.
 */

import { describe, expect, it } from "vitest";
import {
  MAX_STOCK_SUBSCRIPTIONS,
  REALTIME_GAP_POLICY,
  RealtimeEnvelopeSchema,
} from "@amicure/shared";
import {
  buildRealtimeEnvelope,
  disconnectPortalActor,
  emitToPortal,
  orderRoom,
  stockRoom,
} from "./server";

describe("buildRealtimeEnvelope", () => {
  it("stamps freshness metadata and validates against the shared contract", () => {
    const envelope = buildRealtimeEnvelope({
      event: "v2:order.state_changed",
      seq: 7,
      orderId: "64b7f1c2a1d3e4f5a6b7c8d9",
      data: { state: "PACKED" },
    });

    expect(RealtimeEnvelopeSchema.safeParse(envelope).success).toBe(true);
    expect(envelope.seq).toBe(7);
    expect(envelope.orderId).toBe("64b7f1c2a1d3e4f5a6b7c8d9");
    expect(Number.isNaN(Date.parse(envelope.ts))).toBe(false);
  });

  it("omits orderId for events that are not order scoped", () => {
    const envelope = buildRealtimeEnvelope({ event: "v2:stock.updated", seq: 1, data: {} });
    expect(envelope.orderId).toBeUndefined();
  });

  it("rejects a non-positive sequence so ordering cannot regress silently", () => {
    expect(() => buildRealtimeEnvelope({ event: "v2:stock.updated", seq: -1, data: {} })).toThrow();
  });

  it("rejects an unknown event name", () => {
    expect(() =>
      buildRealtimeEnvelope({ event: "order.updated" as never, seq: 1, data: {} }),
    ).toThrow();
  });
});

describe("room naming", () => {
  it("namespaces rooms by resource id", () => {
    expect(orderRoom("abc")).toBe("order:abc");
    expect(stockRoom("abc")).toBe("stock:abc");
  });
});

describe("transport before attach", () => {
  it("emits and disconnects as no-ops so services are testable without a socket server", () => {
    const envelope = buildRealtimeEnvelope({ event: "v2:stock.updated", seq: 1, data: {} });
    expect(() => emitToPortal("customer", orderRoom("abc"), envelope)).not.toThrow();
    expect(() => disconnectPortalActor("customer", "user-1", "logout")).not.toThrow();
  });
});

describe("published limits", () => {
  it("caps stock subscriptions and states the REST-first gap policy", () => {
    expect(MAX_STOCK_SUBSCRIPTIONS).toBe(50);
    expect(REALTIME_GAP_POLICY.restIsAuthoritative).toBe(true);
    expect(REALTIME_GAP_POLICY.onSequenceGap).toBe("refetch_and_poll");
  });
});
