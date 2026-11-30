/**
 * V2 Consumer Realtime Client & Polling Recovery (`SHARED-BACKEND-CONTRACT.md` §5)
 *
 * Connects to `/customer` on the same origin, enforces the `MAX_STOCK_SUBSCRIPTIONS` (50)
 * cap client-side before sending, tracks monotonic `seq` per order, and triggers REST recovery
 * + fallback polling whenever a sequence gap, reconnect, or disconnect occurs
 * (`REALTIME_GAP_POLICY`).
 */

import { io, type Socket } from "socket.io-client";
import {
  MAX_STOCK_SUBSCRIPTIONS,
  REALTIME_GAP_POLICY,
  SOCKET_NAMESPACE_BY_PORTAL,
  type RealtimeEnvelope,
  type RealtimeEventName,
} from "@amicure/shared";
import { v2TokenStorage } from "@/api/v2";

export type RealtimeConnectionStatus = "disconnected" | "connecting" | "connected";

export interface V2RealtimeHandlers {
  onEvent?: (envelope: RealtimeEnvelope) => void;
  onResync?: (reason: "gap" | "reconnect" | "poll", orderId?: string) => void;
  onStatusChange?: (status: RealtimeConnectionStatus) => void;
}

export class V2CustomerRealtimeClient {
  private socket: Socket | null = null;
  private status: RealtimeConnectionStatus = "disconnected";
  private lastSeqByOrder = new Map<string, number>();
  private subscribedOrders = new Set<string>();
  private subscribedStocks = new Set<string>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private hasConnectedOnce = false;

  constructor(
    private readonly handlers: V2RealtimeHandlers = {},
    private readonly socketFactory: (namespace: string, token: string) => Socket = (
      namespace,
      token,
    ) =>
      io(namespace, {
        path: "/socket.io",
        transports: ["websocket", "polling"],
        auth: { token },
      }),
  ) {}

  getStatus(): RealtimeConnectionStatus {
    return this.status;
  }

  getLastSeq(orderId: string): number | undefined {
    return this.lastSeqByOrder.get(orderId);
  }

  connect(token: string | null = v2TokenStorage.getToken()): void {
    if (!token || this.socket) return;
    this.setStatus("connecting");
    const socket = this.socketFactory(SOCKET_NAMESPACE_BY_PORTAL.customer, token);
    this.socket = socket;

    socket.on("connect", () => {
      this.setStatus("connected");
      this.stopPolling();
      for (const orderId of this.subscribedOrders) {
        socket.emit("v2:order.subscribe", { orderId });
      }
      if (this.subscribedStocks.size > 0) {
        socket.emit("v2:stock.subscribe", {
          medicineIds: Array.from(this.subscribedStocks),
        });
      }
      if (this.hasConnectedOnce && REALTIME_GAP_POLICY.onDisconnect === "refetch_and_poll") {
        this.handlers.onResync?.("reconnect");
      }
      this.hasConnectedOnce = true;
    });

    socket.on("disconnect", () => {
      this.setStatus("disconnected");
      this.startPolling();
    });

    const events: RealtimeEventName[] = [
      "v2:order.updated",
      "v2:order.state_changed",
      "v2:payment.updated",
      "v2:delivery.location",
      "v2:stock.updated",
      "v2:prescription.updated",
    ];
    for (const eventName of events) {
      socket.on(eventName, (envelope: RealtimeEnvelope) => this.handleEnvelope(envelope));
    }
  }

  disconnect(): void {
    this.stopPolling();
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
    this.setStatus("disconnected");
  }

  subscribeOrder(orderId: string): void {
    this.subscribedOrders.add(orderId);
    this.socket?.emit("v2:order.subscribe", { orderId });
  }

  subscribeStock(medicineIds: string[]): void {
    const next = new Set(this.subscribedStocks);
    for (const id of medicineIds) next.add(id);
    if (next.size > MAX_STOCK_SUBSCRIPTIONS) {
      throw new Error(`At most ${MAX_STOCK_SUBSCRIPTIONS} stock subscriptions are allowed.`);
    }
    this.subscribedStocks = next;
    if (medicineIds.length > 0) {
      this.socket?.emit("v2:stock.subscribe", { medicineIds });
    }
  }

  unsubscribeStock(medicineIds: string[]): void {
    for (const id of medicineIds) {
      this.subscribedStocks.delete(id);
    }
    if (medicineIds.length > 0) {
      this.socket?.emit("v2:stock.unsubscribe", { medicineIds });
    }
  }

  /** Exposed for deterministic unit tests as well as live socket delivery. */
  handleEnvelope(envelope: RealtimeEnvelope): void {
    if (envelope.orderId) {
      const prev = this.lastSeqByOrder.get(envelope.orderId);
      if (prev !== undefined && envelope.seq <= prev) {
        // Stale or duplicate frame: REST remains authoritative; ignore out-of-order replay.
        return;
      }
      if (
        prev !== undefined &&
        envelope.seq > prev + 1 &&
        REALTIME_GAP_POLICY.onSequenceGap === "refetch_and_poll"
      ) {
        this.handlers.onResync?.("gap", envelope.orderId);
      }
      this.lastSeqByOrder.set(envelope.orderId, envelope.seq);
    }
    this.handlers.onEvent?.(envelope);
  }

  private setStatus(next: RealtimeConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.handlers.onStatusChange?.(next);
  }

  private startPolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      this.handlers.onResync?.("poll");
    }, REALTIME_GAP_POLICY.pollIntervalMs);
  }

  private stopPolling(): void {
    if (!this.pollTimer) return;
    clearInterval(this.pollTimer);
    this.pollTimer = null;
  }
}
