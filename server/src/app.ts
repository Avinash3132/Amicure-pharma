import {partnerRoutes} from "./modules/v4/partners";
import express, { type Express } from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import { v2ErrorHandler } from "./middleware/v2-error-handler";
import { errorHandler } from "./middleware/error-handler";
import { requestId } from "./middleware/request-id";
import { checkRedisReady } from "./lib/redis";
import authRouter from "./modules/auth/routes";
import medicineRouter from "./modules/medicines/routes";
import pharmacyRouter from "./modules/pharmacies/routes";
import inventoryRouter from "./modules/inventory/routes";
import cartRouter from "./modules/cart/routes";
import orderRouter from "./modules/orders/routes";
import deliveryRouter from "./modules/delivery/routes";
import paymentRouter from "./modules/payments/routes";
import prescriptionRouter from "./modules/prescriptions/routes";
import adminRouter from "./modules/admin/routes";
import auditRouter from "./modules/audit/routes";
import notificationRouter from "./modules/notifications/routes";
import { createV2Router } from "./modules/v2/routes";
import { getPortalMode } from "./config/portal";
import { adminIngress,adminNetworkAllowed } from "./modules/v2/admin/security";
import { createV3CustomerRoutes } from "./modules/v3/customer/routes";

/**
 * Express application factory.
 *
 * The app is built here rather than inside `index.ts` so the end-to-end suite can mount the real
 * middleware stack and the real routers without binding a port or connecting to a database at
 * import time. `index.ts` owns process concerns only: DNS, env loading, listening and the timers.
 */

export function createApp(): Express {
  const app = express();
  app.disable("x-powered-by");
  // Admin is a separate private ingress of the same backend; never expose legacy surfaces there.
  if (getPortalMode() === "admin") app.use(adminIngress);
  if (["admin", "pharmacist", "rider"].includes(getPortalMode())) {
    app.use((req, res, next) => {
      if (req.path.startsWith("/api/v1")) {
        res
          .status(404)
          .json({
            error: { code: "NOT_FOUND", message: "Not found", details: [] },
          });
        return;
      }
      next();
    });
  }

  app.use(requestId);
  app.use(
    helmet({
      contentSecurityPolicy:
        getPortalMode() === "admin"
          ? {
              directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'"],
                connectSrc: ["'self'"],
                frameAncestors: ["'none'"],
                objectSrc: ["'none'"],
              },
            }
          : {
              directives: {
                defaultSrc: ["'self'"],
                connectSrc: ["'self'", "https://api.razorpay.com"],
                frameSrc: ["'self'", "https://api.razorpay.com"],
                scriptSrc: [
                  "'self'",
                  "'unsafe-inline'",
                  "https://checkout.razorpay.com",
                ],
              },
            },
    }),
  );

  app.use(
    cors({
      origin:
        getPortalMode() === "admin"
          ? false
          : process.env.CORS_ORIGIN || "http://localhost:5173",
      credentials: true,
    }),
  );

  app.use(
    express.json({
      limit: getPortalMode() === "admin" ? "1mb" : "12mb",
      verify: (req: any, _res, buf) => {
        req.rawBody = buf; // Preserve raw body for Razorpay webhook signature verification
      },
    }),
  );

  app.use(cookieParser());

  // ─── Health Checks ─────────────────────────────────────────────────────────

  app.get("/healthz", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });

  app.get("/readyz", async (_req, res) => {
    const isMongoReady = mongoose.connection.readyState === 1;
    const isRedisReady = await checkRedisReady();
    if (isMongoReady && isRedisReady) {
      res.status(200).json({ status: "ready", mongo: true, redis: true });
    } else {
      res
        .status(503)
        .json({
          status: "not ready",
          mongo: isMongoReady,
          redis: isRedisReady,
        });
    }
  });

  // ─── API Routes ────────────────────────────────────────────────────────────

  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1/medicines", medicineRouter);
  app.use("/api/v1/pharmacies", pharmacyRouter);
  app.use("/api/v1/inventory", inventoryRouter);
  app.use("/api/v1/cart", cartRouter);
  app.use("/api/v1/orders", orderRouter);
  app.use("/api/v1/delivery", deliveryRouter);
  app.use("/api/v1/payments", paymentRouter);
  app.use("/api/v1/prescriptions", prescriptionRouter);
  // Legacy privileged routes are available only with an explicit local migration switch.
  if (
    process.env.NODE_ENV !== "production" &&
    process.env.ENABLE_LEGACY_ADMIN === "true"
  ) {
    app.use("/api/v1/admin", adminIngress, adminRouter);
    app.use("/api/v1/audit", adminIngress, auditRouter);
  }
  app.use("/api/v1/notifications", notificationRouter);

  // ─── API v2 (portal facades) ───────────────────────────────────────────────
  // The V2 router owns its own error terminal, so the frozen V1 error shape is untouched.
  // `/api/v1` above stays byte-compatible; V2 authorization is never bypassed by it.

  if (getPortalMode()==="admin") app.use("/api/partners/v4",(req,res,next)=>{if(!adminNetworkAllowed(req.socket.remoteAddress)||req.get("Origin")||req.get("Cookie")){res.sendStatus(403);return;}next();},partnerRoutes());
  app.use("/api/v2", createV2Router());

  // ─── API v3 Consumer Companion (additive development contracts & adapters) ───
  if (["all","customer"].includes(getPortalMode())) app.use("/api/v3/customer", createV3CustomerRoutes());

  // ─── Error Handling ────────────────────────────────────────────────────────

  app.use(
    ["admin", "pharmacist"].includes(getPortalMode())
      ? v2ErrorHandler
      : errorHandler,
  );

  return app;
}
