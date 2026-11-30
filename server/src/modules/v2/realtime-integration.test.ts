/**
 * V2 Consumer Phase 8 — Real Socket.IO + HTTP + MongoDB Realtime Integration Suite
 *
 * Boots a real `http.Server` with `createApp()`, `attachRealtime(httpServer)`, and
 * `registerOrderRealtimeAccess()` against an ephemeral mongod, and connects real `socket.io-client`
 * sockets to `/customer`. Exercises room access control, subscription caps, post-commit
 * event envelopes with monotonic `seq`, and `disconnectPortalActor` on logout / reuse detection.
 */

import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import { io as ioClient, type Socket } from "socket.io-client";
import type { Express } from "express";
import {
  IDEMPOTENCY_HEADER,
  MAX_STOCK_SUBSCRIPTIONS,
  WEBHOOK_SIGNATURE_HEADER,
  type RealtimeEnvelope,
} from "@amicure/shared";
import { clearDatabase, startInMemoryMongo, stopInMemoryMongo } from "../../test-utils/mongo";
import {
  bindFakeNotificationProvider,
  bindFakePaymentProvider,
  bindFakeStorageProvider,
} from "../../test-utils/providers";
import { createApp } from "../../app";
import { signPortalAccessToken } from "../../config/auth";
import { attachRealtime } from "../../realtime/server";
import { Inventory } from "../inventory/model";
import { Medicine } from "../medicines/model";
import { Pharmacy } from "../pharmacies/model";
import { V2CustomerSession } from "./customer/models";
import { V2Order, V2Payment, V2WebhookEvent } from "./orders/models";
import { applyReviewDecision } from "./orders/prescription.service";
import { registerOrderRealtimeAccess } from "./orders/realtime";

const CUSTOMER_HOST = "localhost:5173";

let mongo: MongoMemoryServer | undefined;
let app: Express;
let httpServer: HttpServer;
let baseUrl: string;
const openSockets: Socket[] = [];

beforeAll(async () => {
  mongo = await startInMemoryMongo();
  bindFakePaymentProvider();
  bindFakeStorageProvider();
  bindFakeNotificationProvider();
  process.env.RAZORPAY_KEY_ID = "rzp_test_v2_realtime";

  app = createApp();
  httpServer = createServer(app);
  attachRealtime(httpServer);
  registerOrderRealtimeAccess();

  await Promise.all([
    Medicine.init(),
    Pharmacy.init(),
    V2CustomerSession.init(),
    V2Order.init(),
    V2Payment.init(),
    V2WebhookEvent.init(),
  ]);

  await new Promise<void>((resolve) => {
    httpServer.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = httpServer.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
}, 180_000);

afterEach(async () => {
  for (const sock of openSockets.splice(0)) {
    sock.disconnect();
  }
  await clearDatabase();
});

afterAll(async () => {
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  await stopInMemoryMongo(mongo);
});

async function loginCustomer(phone: string) {
  const otpRes = await request(app)
    .post("/api/v2/customer/auth/request-otp")
    .set("Host", CUSTOMER_HOST)
    .send({ phone })
    .expect(200);

  const verifyRes = await request(app)
    .post("/api/v2/customer/auth/verify-otp")
    .set("Host", CUSTOMER_HOST)
    .send({ phone, otp: otpRes.body.devOtp })
    .expect(200);

  return {
    accessToken: verifyRes.body.accessToken as string,
    userId: verifyRes.body.profile.userId as string,
    cookie: (verifyRes.headers["set-cookie"]?.[0] ?? "").split(";")[0] ?? "",
  };
}

function connectCustomerSocket(token?: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(`${baseUrl}/customer`, {
      path: "/socket.io",
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
      auth: token ? { token } : undefined,
    });
    openSockets.push(socket);
    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", (err) => reject(err));
  });
}

function jpegBase64(): string {
  const buf = Buffer.alloc(2048);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  return buf.toString("base64");
}

describe("V2 Customer Socket.IO + DB realtime integration", () => {
  it("rejects unauthenticated and wrong-portal sockets on /customer", async () => {
    await expect(connectCustomerSocket()).rejects.toThrow("UNAUTHENTICATED");

    const pharmacistToken = signPortalAccessToken({
      userId: new mongoose.Types.ObjectId().toString(),
      role: "pharmacist",
      portal: "pharmacist",
      sessionId: "sess-ph",
    }).token;
    await expect(connectCustomerSocket(pharmacistToken)).rejects.toThrow("UNAUTHENTICATED");
  });

  it("enforces order-room ownership, stock subscription caps, and emits monotonic post-commit order/payment events", async () => {
    const rxMed = await Medicine.create({
      name: "Augmentin 625",
      mrp: 200,
      rxRequired: true,
      ddiCovered: false,
      status: "active",
    });
    const store = await Pharmacy.create({
      name: "Pilot Store",
      address: { street: "1 Main", city: "Prayagraj", state: "UP", zipCode: "211001" },
      location: { type: "Point", coordinates: [81.8463, 25.4358] },
      contactNumber: "+919900003333",
      licenseNumber: "UP-RT-001",
      status: "active",
    });
    await Inventory.create({
      pharmacyId: store._id,
      medicineId: rxMed._id,
      stockQuantity: 10,
      reservedQuantity: 0,
      price: 199,
    });

    const owner = await loginCustomer("+919876543220");
    const stranger = await loginCustomer("+919876543221");

    const addr = await request(app)
      .post("/api/v2/customer/me/addresses")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${owner.accessToken}`)
      .send({
        label: "Home",
        line1: "12 Civil Lines",
        city: "Prayagraj",
        state: "UP",
        zipCode: "211001",
      })
      .expect(201);

    const cart = await request(app)
      .post("/api/v2/customer/cart/validate")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${owner.accessToken}`)
      .send({
        storeId: store._id.toString(),
        items: [{ medicineId: rxMed._id.toString(), quantity: 1 }],
      })
      .expect(200);

    const order = await request(app)
      .post("/api/v2/customer/orders")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${owner.accessToken}`)
      .set(IDEMPOTENCY_HEADER, "idem-rt-order-0001")
      .send({
        storeId: store._id.toString(),
        addressId: addr.body.id,
        paymentMethod: "razorpay",
        cartVersion: cart.body.cartVersion,
        items: [{ medicineId: rxMed._id.toString(), quantity: 1 }],
      })
      .expect(201);

    const ownerSocket = await connectCustomerSocket(owner.accessToken);
    const strangerSocket = await connectCustomerSocket(stranger.accessToken);

    // Ownership predicate blocks foreign customer from joining order room
    const strangerJoin = await strangerSocket.emitWithAck("v2:order.subscribe", {
      orderId: order.body.id,
    });
    expect(strangerJoin.ok).toBe(false);
    expect(strangerJoin.error.code).toBe("NOT_FOUND");

    const ownerJoin = await ownerSocket.emitWithAck("v2:order.subscribe", {
      orderId: order.body.id,
    });
    expect(ownerJoin).toEqual({ ok: true });

    // Stock subscription cap (50)
    const fiftyIds = Array.from({ length: MAX_STOCK_SUBSCRIPTIONS }, () =>
      new mongoose.Types.ObjectId().toString(),
    );
    const capOk = await ownerSocket.emitWithAck("v2:stock.subscribe", { medicineIds: fiftyIds });
    expect(capOk).toEqual({ ok: true, subscribed: MAX_STOCK_SUBSCRIPTIONS });

    const capOverflow = await ownerSocket.emitWithAck("v2:stock.subscribe", {
      medicineIds: [new mongoose.Types.ObjectId().toString()],
    });
    expect(capOverflow.ok).toBe(false);
    expect(capOverflow.error.code).toBe("VALIDATION_ERROR");

    const received: RealtimeEnvelope[] = [];
    ownerSocket.on("v2:order.state_changed", (env: RealtimeEnvelope) => received.push(env));
    ownerSocket.on("v2:order.updated", (env: RealtimeEnvelope) => received.push(env));
    ownerSocket.on("v2:payment.updated", (env: RealtimeEnvelope) => received.push(env));

    // Upload Rx + approve -> emits PENDING_PAYMENT state_changed + updated
    const rxRes = await request(app)
      .post("/api/v2/customer/prescriptions")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${owner.accessToken}`)
      .send({
        orderId: order.body.id,
        fileName: "rx.jpg",
        declaredMimeType: "image/jpeg",
        contentBase64: jpegBase64(),
      })
      .expect(201);

    const afterUpload = await V2Order.findById(order.body.id);
    await applyReviewDecision(
      {
        prescriptionId: rxRes.body.id as string,
        orderVersion: afterUpload!.version,
        pharmacistId: new mongoose.Types.ObjectId().toString(),
        decision: "approve",
        reviewedAt: new Date().toISOString(),
      },
      "corr-rt-rx",
    );

    const afterApprove = await request(app)
      .get(`/api/v2/customer/orders/${order.body.id}`)
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${owner.accessToken}`)
      .expect(200);

    const intent = await request(app)
      .post("/api/v2/customer/payments/intent")
      .set("Host", CUSTOMER_HOST)
      .set("Authorization", `Bearer ${owner.accessToken}`)
      .set(IDEMPOTENCY_HEADER, "idem-rt-pay-00001")
      .send({ orderId: order.body.id, orderVersion: afterApprove.body.version })
      .expect(201);

    // Webhook capture -> emits payment.updated + order.state_changed (PLACED) + order.updated
    await request(app)
      .post("/api/v2/customer/webhooks/razorpay")
      .set("Host", CUSTOMER_HOST)
      .set(WEBHOOK_SIGNATURE_HEADER, "sig_valid")
      .send({
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_rt_1",
              order_id: intent.body.providerOrderId,
              amount: afterApprove.body.totals.payablePaise,
              status: "captured",
            },
          },
        },
      })
      .expect(200);

    // Allow microtask/socket flush
    await new Promise((r) => setTimeout(r, 100));

    const eventNames = received.map((e) => e.event);
    expect(eventNames).toContain("v2:order.state_changed");
    expect(eventNames).toContain("v2:order.updated");
    expect(eventNames).toContain("v2:payment.updated");

    const seqs = received.map((e) => e.seq);
    for (let i = 1; i < seqs.length; i += 1) {
      expect(seqs[i]).toBeGreaterThanOrEqual(seqs[i - 1]);
    }
    expect(
      received.some(
        (e) =>
          e.event === "v2:order.state_changed" &&
          (e.data as { state?: string }).state === "PLACED",
      ),
    ).toBe(true);
  });

  it("force-disconnects active sockets on logout and refresh-token reuse detection", async () => {
    const s1 = await loginCustomer("+919876543222");
    const sock1 = await connectCustomerSocket(s1.accessToken);

    const disconnectedOnLogout = new Promise<void>((resolve) => {
      sock1.once("disconnect", () => resolve());
    });

    await request(app)
      .post("/api/v2/customer/auth/logout")
      .set("Host", CUSTOMER_HOST)
      .set("Cookie", s1.cookie)
      .expect(200);

    await disconnectedOnLogout;
    expect(sock1.connected).toBe(false);

    // Second login: rotate refresh token, then replay old token -> disconnects socket
    const s2 = await loginCustomer("+919876543223");
    const rotated = await request(app)
      .post("/api/v2/customer/auth/refresh")
      .set("Host", CUSTOMER_HOST)
      .set("Cookie", s2.cookie)
      .expect(200);

    const sock2 = await connectCustomerSocket(rotated.body.accessToken);
    const disconnectedOnReuse = new Promise<void>((resolve) => {
      sock2.once("disconnect", () => resolve());
    });

    await request(app)
      .post("/api/v2/customer/auth/refresh")
      .set("Host", CUSTOMER_HOST)
      .set("Cookie", s2.cookie)
      .expect(401);

    await disconnectedOnReuse;
    expect(sock2.connected).toBe(false);
  });
});
