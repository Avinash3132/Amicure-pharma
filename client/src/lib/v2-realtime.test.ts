import { describe, expect, it, vi } from "vitest";
import type { Socket } from "socket.io-client";
import { MAX_STOCK_SUBSCRIPTIONS } from "@amicure/shared";
import { V2CustomerRealtimeClient } from "./v2-realtime";

function createFakeSocket() {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const emitted: Array<{ event: string; payload: unknown }> = [];

  const socket = {
    on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
      const list = listeners.get(event) ?? [];
      list.push(cb);
      listeners.set(event, list);
      return socket;
    }),
    emit: vi.fn((event: string, payload: unknown) => {
      emitted.push({ event, payload });
      return socket;
    }),
    disconnect: vi.fn(),
  } as unknown as Socket;

  return {
    socket,
    emitted,
    trigger(event: string, ...args: unknown[]) {
      for (const cb of listeners.get(event) ?? []) {
        cb(...args);
      }
    },
  };
}

describe("V2CustomerRealtimeClient", () => {
  it("enforces MAX_STOCK_SUBSCRIPTIONS cap and ignores out-of-order / triggers gap resync", () => {
    const fake = createFakeSocket();
    const onEvent = vi.fn();
    const onResync = vi.fn();

    const client = new V2CustomerRealtimeClient(
      { onEvent, onResync },
      () => fake.socket,
    );

    client.connect("token-1");
    fake.trigger("connect");

    const fiftyIds = Array.from({ length: MAX_STOCK_SUBSCRIPTIONS }, (_, i) => `med-${i}`);
    client.subscribeStock(fiftyIds);
    expect(() => client.subscribeStock(["med-overflow"])).toThrow(
      `At most ${MAX_STOCK_SUBSCRIPTIONS}`,
    );

    // Monotonic seq=1 delivered
    client.handleEnvelope({
      event: "v2:order.updated",
      orderId: "ord-1",
      seq: 1,
      ts: "2026-01-01T00:00:00.000Z",
      data: {},
    });
    expect(onEvent).toHaveBeenCalledTimes(1);

    // Duplicate/stale seq=1 dropped
    client.handleEnvelope({
      event: "v2:order.updated",
      orderId: "ord-1",
      seq: 1,
      ts: "2026-01-01T00:00:00.000Z",
      data: {},
    });
    expect(onEvent).toHaveBeenCalledTimes(1);

    // Sequence gap seq=3 (> 1 + 1) triggers REST resync
    client.handleEnvelope({
      event: "v2:order.state_changed",
      orderId: "ord-1",
      seq: 3,
      ts: "2026-01-01T00:00:01.000Z",
      data: {},
    });
    expect(onResync).toHaveBeenCalledWith("gap", "ord-1");
    expect(client.getLastSeq("ord-1")).toBe(3);

    // Reconnect triggers reconnect resync and re-subscribes orders
    client.subscribeOrder("ord-1");
    fake.trigger("disconnect");
    fake.trigger("connect");
    expect(onResync).toHaveBeenCalledWith("reconnect");
    expect(fake.emitted.some((e) => e.event === "v2:order.subscribe")).toBe(true);

    client.disconnect();
  });
});
