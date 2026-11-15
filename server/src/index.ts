import express from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import dotenv from "dotenv";
import mongoose from "mongoose";
import { logger } from "./utils/logger";
import { errorHandler } from "./middleware/error-handler";
import { requestId } from "./middleware/request-id";
import authRouter from "./modules/auth/routes";
import medicineRouter from "./modules/medicines/routes";
import pharmacyRouter from "./modules/pharmacies/routes";
import inventoryRouter from "./modules/inventory/routes";
import orderRouter from "./modules/orders/routes";
import deliveryRouter from "./modules/delivery/routes";
import { checkRedisReady } from "./lib/redis";
import dns from "node:dns";

dotenv.config();

try {
  dns.setServers(["8.8.8.8", "1.1.1.1"]);
} catch {
  // Ignore DNS server override error
}

const app = express();
const port = process.env.PORT || 3000;

// ─── Middleware ──────────────────────────────────────────────────────────────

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
    verify: (req: any, res, buf) => {
      req.rawBody = buf; // Preserve raw body for Razorpay webhook signature verification
    },
  }),
);

app.use(cookieParser());

// ─── Health Checks ───────────────────────────────────────────────────────────

app.get("/healthz", (req, res) => {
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

// ─── API Routes ──────────────────────────────────────────────────────────────

app.use("/api/v1/auth", authRouter);
app.use("/api/v1/medicines", medicineRouter);
app.use("/api/v1/pharmacies", pharmacyRouter);
app.use("/api/v1/inventory", inventoryRouter);
app.use("/api/v1/orders", orderRouter);
app.use("/api/v1/delivery", deliveryRouter);

// ─── Error Handling ──────────────────────────────────────────────────────────

app.use(errorHandler);

// ─── Startup ─────────────────────────────────────────────────────────────────

const start = async () => {
  try {
    await mongoose.connect(process.env.MONGODB_URI!);
    logger.info("Connected to MongoDB");

    app.listen(port, () => {
      logger.info(
        `Amicure Pharma server listening at http://localhost:${port}`,
      );
    });
  } catch (error) {
    logger.error("Failed to start server", error);
    process.exit(1);
  }
};

start();
