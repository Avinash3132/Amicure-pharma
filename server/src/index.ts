import dotenv from "dotenv";
import mongoose from "mongoose";
import { createApp } from "./app";
import { logger } from "./utils/logger";
import { startHoldSweeper } from "./modules/v2/orders/hold-sweeper";
import { startReminderSweeper } from "./modules/v2/customer/reminder-sweeper";
import { startPaymentReconciliationSweeper } from "./modules/payments/sweeper";
import { startHoldExpirySweeper } from "./modules/orders/sweeper";
import { registerOrderRealtimeAccess } from "./modules/v2/orders/realtime";
import { attachRealtime } from "./realtime/server";
import { assertProvidersConfiguredInProduction } from "./providers";
import { registerRazorpayProviderIfConfigured } from "./providers/razorpay";
import { registerMapsProviderIfConfigured } from "./providers/maps";
import dns from "node:dns";
import { pharmacyOrigin } from "./modules/v2/pharmacist/auth";
import { getPortalMode } from "./config/portal";
import { assertAdminConfiguration } from "./modules/v2/admin/security";

dotenv.config();

try {
  dns.setServers(["8.8.8.8", "1.1.1.1"]);
} catch {
  // Ignore DNS server override error
}

const port = process.env.PORT || 3000;

// ─── Startup ─────────────────────────────────────────────────────────────────

const start = async () => {
  try {
    assertAdminConfiguration();
    if (getPortalMode() === "pharmacist") pharmacyOrigin();
    // Bind the payment provider before the readiness check: registering the adapter is what
    // makes `assertProvidersConfiguredInProduction` meaningful in a production boot.
    const paymentBound = registerRazorpayProviderIfConfigured();
    if (!paymentBound) {
      logger.warn(
        "Razorpay is not configured (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET); online payment endpoints will answer PROVIDER_NOT_CONFIGURED.",
      );
    }

    const mapsBound = registerMapsProviderIfConfigured();
    if (!mapsBound) {
      logger.warn(
        "Google Maps is not configured (GOOGLE_MAPS_API_KEY); nearby pharmacy lookups will fall back to Haversine ETA.",
      );
    }

    // Fail fast in production when a provider the release depends on is not configured.
    if (getPortalMode() !== "admin") assertProvidersConfiguredInProduction();

    await mongoose.connect(process.env.MONGODB_URI!);
    logger.info("Connected to MongoDB");

    const app = createApp();
    const httpServer = app.listen(
      Number(port),
      getPortalMode() === "admin"
        ? (process.env.ADMIN_BIND_HOST ?? "127.0.0.1")
        : getPortalMode() === "pharmacist"
          ? (process.env.PHARMACIST_BIND_HOST ?? "127.0.0.1")
          : "0.0.0.0",
      () => {
        logger.info(
          `Amicure Pharma server listening at http://localhost:${port}`,
        );
      },
    );

    // Realtime shares the HTTP server; namespaces are registered per served portal.
    if (getPortalMode() !== "admin") attachRealtime(httpServer);

    // Order-room access is deny-all until the order module binds its ownership predicate.
    registerOrderRealtimeAccess();

    // V2 payment holds end on a timer; the sweep is client-agnostic and safe to run concurrently.
    if (["admin", "pharmacist"].includes(getPortalMode())) return; // Public/domain workers have their existing owner process.
    startHoldSweeper();

    // V2 reminders fire on a timer; the durable fire key makes concurrent sweeps send once.
    startReminderSweeper();

    // Payment reconciliation is a daily, read-only comparison of the two ledgers.
    startPaymentReconciliationSweeper();

    // V1 unpaid holds expire on a timer, returning reserved stock; the conditional update is
    // idempotent, so every instance may run this without double-releasing.
    startHoldExpirySweeper();
  } catch (error) {
    logger.error("Failed to start server", error);
    process.exit(1);
  }
};

start();
