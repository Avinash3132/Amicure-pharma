import express, { type Express } from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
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

/**
 * Express application factory.
 *
 * The app is built here rather than inside `index.ts` so the end-to-end suite can mount the real
 * middleware stack and the real routers without binding a port or connecting to a database at
 * import time. `index.ts` owns process concerns only: DNS, env loading, listening and the timers.
 */

export function createApp(): Express {
  const app = express();

  app.use(requestId);
  app.use(
    helmet({
      contentSecurityPolicy: {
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
      origin: process.env.CORS_ORIGIN || "http://localhost:5173",
      credentials: true,
    }),
  );

  app.use(
    express.json({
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
        .json({ status: "not ready", mongo: isMongoReady, redis: isRedisReady });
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
  app.use("/api/v1/admin", adminRouter);
  app.use("/api/v1/audit", auditRouter);
  app.use("/api/v1/notifications", notificationRouter);

  // ─── API v2 (portal facades) ───────────────────────────────────────────────
  // The V2 router owns its own error terminal, so the frozen V1 error shape is untouched.
  // `/api/v1` above stays byte-compatible; V2 authorization is never bypassed by it.

  app.use("/api/v2", createV2Router());

  // ─── Error Handling ────────────────────────────────────────────────────────

  app.use(errorHandler);

  return app;
}
