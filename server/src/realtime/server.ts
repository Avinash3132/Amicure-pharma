import type { Server as HttpServer } from "node:http";
import Redis from "ioredis";
import { Server as SocketServer, type Socket } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import {
  MAX_STOCK_SUBSCRIPTIONS,
  RealtimeEnvelopeSchema,
  SOCKET_NAMESPACE_BY_PORTAL,
  SubscribeOrderSchema,
  SubscribeStockSchema,
  type Portal,
  type RealtimeEnvelope,
  type RealtimeEventName,
  type V2Role,
} from "@amicure/shared";
import { verifyPortalAccessToken } from "../config/auth";
import { getPortalMode, portalsServedByMode } from "../config/portal";
import { optionalEnv } from "../config/env";
import { logger } from "../utils/logger";

/**
 * Realtime transport.
 *
 * Socket.IO v4 with the Redis adapter. Sockets never perform business mutations: the only
 * client-to-server messages accepted are subscription control, plus rider location which the
 * delivery phase validates. Every event carries a monotonic `seq` and is emitted only after the
 * database commit, and REST remains authoritative — a client that detects a gap refetches.
 *
 * Contract: docs/v2/SHARED-BACKEND-CONTRACT.md §5
 */

export interface RealtimeIdentity {
  userId: string;
  role: V2Role;
  portal: Portal;
  sessionId: string;
}

interface SocketState {
  identity: RealtimeIdentity;
  stockSubscriptions: Set<string>;
}

type OrderAccessPredicate = (identity: RealtimeIdentity, orderId: string) => Promise<boolean>;

/**
 * Whether an actor may receive events for an order. Ownership is a domain question the order
 * service owns, so the transport ships deny-all and the order module binds the predicate at boot
 * (`registerOrderRealtimeAccess`, Phase 5). Denying by default means an unbound deployment cannot
 * leak another customer's order stream.
 */
let orderAccess: OrderAccessPredicate = async () => false;

export function setOrderAccessPredicate(predicate: OrderAccessPredicate): void {
  orderAccess = predicate;
}

let server: SocketServer | undefined;

export function getRealtimeServer(): SocketServer | undefined {
  return server;
}

export const orderRoom = (orderId: string): string => `order:${orderId}`;
export const stockRoom = (medicineId: string): string => `stock:${medicineId}`;

export interface RealtimeEventInput {
  event: RealtimeEventName;
  seq: number;
  data: unknown;
  orderId?: string;
}

/** Builds and validates the envelope. An invalid payload fails here rather than reaching clients. */
export function buildRealtimeEnvelope(input: RealtimeEventInput): RealtimeEnvelope {
  return RealtimeEnvelopeSchema.parse({
    event: input.event,
    seq: input.seq,
    ts: new Date().toISOString(),
    ...(input.orderId ? { orderId: input.orderId } : {}),
    data: input.data,
  });
}

/** Emits to a room in one portal namespace. No-op when the transport is not attached (tests). */
export function emitToPortal(portal: Portal, room: string, envelope: RealtimeEnvelope): void {
  server?.of(SOCKET_NAMESPACE_BY_PORTAL[portal]).to(room).emit(envelope.event, envelope);
}

/**
 * Force-disconnects every socket for an actor. Called on refresh-token reuse detection, explicit
 * logout, account suspension and role change, so a revoked session cannot keep streaming.
 */
export function disconnectPortalActor(portal: Portal, userId: string, reason: string): void {
  const namespace = server?.of(SOCKET_NAMESPACE_BY_PORTAL[portal]);
  if (!namespace) return;
  for (const socket of namespace.sockets.values()) {
    if ((socket.data as Partial<SocketState>).identity?.userId === userId) {
      socket.disconnect(true);
      logger.info({ portal, userId, reason }, "Realtime session disconnected");
    }
  }
}

function extractAccessToken(socket: Socket): string | undefined {
  const fromAuth = socket.handshake.auth?.token;
  if (typeof fromAuth === "string" && fromAuth.length > 0) return fromAuth;
  const header = socket.handshake.headers.authorization;
  return typeof header === "string" ? header.match(/^Bearer\s+(\S+)$/i)?.[1] : undefined;
}

function registerNamespace(target: SocketServer, portal: Portal): void {
  const namespace = target.of(SOCKET_NAMESPACE_BY_PORTAL[portal]);

  namespace.use((socket, next) => {
    const token = extractAccessToken(socket);
    if (!token) {
      next(new Error("UNAUTHENTICATED"));
      return;
    }
    try {
      const claims = verifyPortalAccessToken(token, portal);
      (socket.data as SocketState).identity = {
        userId: claims.sub,
        role: claims.role,
        portal,
        sessionId: claims.sessionId,
      };
      next();
    } catch {
      next(new Error("UNAUTHENTICATED"));
    }
  });

  namespace.on("connection", (socket) => {
    const identity = (socket.data as SocketState).identity;
    if (!identity) {
      socket.disconnect(true);
      return;
    }
    (socket.data as SocketState).stockSubscriptions = new Set<string>();
    socket.join(`actor:${identity.userId}`);
    if (portal === "customer" && identity.role === "customer") {
      socket.join(`patient:${identity.userId}`);
    }

    socket.on("v2:order.subscribe", async (payload: unknown, ack?: (result: unknown) => void) => {
      const parsed = SubscribeOrderSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: { code: "VALIDATION_ERROR", message: "A valid orderId is required." } });
        return;
      }
      const allowed = await orderAccess(identity, parsed.data.orderId);
      if (!allowed) {
        ack?.({ ok: false, error: { code: "NOT_FOUND", message: "Order not found." } });
        return;
      }
      await socket.join(orderRoom(parsed.data.orderId));
      ack?.({ ok: true });
    });

    socket.on("v2:stock.subscribe", (payload: unknown, ack?: (result: unknown) => void) => {
      const parsed = SubscribeStockSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: { code: "VALIDATION_ERROR", message: "Invalid stock subscription." } });
        return;
      }
      const state = socket.data as SocketState;
      const next = new Set(state.stockSubscriptions);
      for (const medicineId of parsed.data.medicineIds) next.add(medicineId);
      if (next.size > MAX_STOCK_SUBSCRIPTIONS) {
        ack?.({
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: `At most ${MAX_STOCK_SUBSCRIPTIONS} stock subscriptions are allowed.`,
          },
        });
        return;
      }
      for (const medicineId of parsed.data.medicineIds) {
        void socket.join(stockRoom(medicineId));
      }
      state.stockSubscriptions = next;
      ack?.({ ok: true, subscribed: next.size });
    });

    socket.on("v2:stock.unsubscribe", (payload: unknown, ack?: (result: unknown) => void) => {
      const parsed = SubscribeStockSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: { code: "VALIDATION_ERROR", message: "Invalid stock subscription." } });
        return;
      }
      const state = socket.data as SocketState;
      for (const medicineId of parsed.data.medicineIds) {
        state.stockSubscriptions.delete(medicineId);
        void socket.leave(stockRoom(medicineId));
      }
      ack?.({ ok: true, subscribed: state.stockSubscriptions.size });
    });
  });
}

function attachRedisAdapter(target: SocketServer): void {
  const redisUrl = optionalEnv("REDIS_URL");
  if (!redisUrl) {
    logger.warn("REDIS_URL is not set: realtime runs single-instance and will not fan out.");
    return;
  }

  const options = {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  } as const;

  const pubClient = new Redis(redisUrl, options);
  const subClient = pubClient.duplicate();
  pubClient.on("error", (error) => logger.warn({ err: error }, "Realtime pub client error"));
  subClient.on("error", (error) => logger.warn({ err: error }, "Realtime sub client error"));
  target.adapter(createAdapter(pubClient, subClient));
}

export function attachRealtime(httpServer: HttpServer): SocketServer {
  const target = new SocketServer(httpServer, {
    path: "/socket.io",
    serveClient: false,
    // Cross-origin access is a deployment concern: each portal is same-origin behind its own
    // proxy, so the browser policy is an allowlist of one, not a wildcard.
    cors: { origin: false },
  });

  attachRedisAdapter(target);

  for (const portal of portalsServedByMode(getPortalMode())) {
    // Private admin currently uses REST polling. Never mount an unaudited admin socket path.
    if (portal === "admin" || portal === "pharmacist") continue;
    registerNamespace(target, portal);
  }

  server = target;
  return target;
}
