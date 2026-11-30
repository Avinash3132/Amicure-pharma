/**
 * Unpaid-hold expiry utility (`npx tsx scripts/sweep-holds.ts`) — V1-605 rollback helper.
 *
 * Referenced by `docs/RELEASE-MANIFEST.md` §4 rollback Step 3. After a failed or rolled-back
 * deployment, online orders can be left stuck in `PENDING_PAYMENT` holding reserved stock. This
 * runs the same expiry the runtime sweeper runs, once, against the database `MONGODB_URI` points
 * at — releasing the reservation for every hold that has already lapsed.
 *
 * It is deliberately a one-shot runner (not a daemon): it reports exactly what it observed and
 * exits non-zero only on an unrecoverable error, so it is safe to re-run — the transition is
 * gated on the order still being `PENDING_PAYMENT` and still due.
 *
 * Usage:
 *   MONGODB_URI="mongodb://localhost:27017/amicure_pharma" npx tsx scripts/sweep-holds.ts
 *   npx tsx scripts/sweep-holds.ts --uri "mongodb://localhost:27017/amicure_pharma"
 */

import mongoose from "mongoose";

function resolveUri(): string {
  const index = process.argv.indexOf("--uri");
  const uri = index >= 0 ? process.argv[index + 1] : process.env.MONGODB_URI;
  if (!uri) {
    throw new Error(
      "MONGODB_URI is not set. Point it at a running MongoDB (see docker-compose.yml) or pass --uri.",
    );
  }
  return uri;
}

async function main(): Promise<void> {
  const uri = resolveUri();
  await mongoose.connect(uri);

  try {
    const { Order } = await import("../server/src/modules/orders/model");
    const { OrderService } = await import("../server/src/modules/orders/service");

    const dueBefore = await Order.countDocuments({
      status: "PENDING_PAYMENT",
      holdExpiresAt: { $ne: null, $lte: new Date() },
    });

    const expired = await OrderService.expireHolds();

    console.log(
      `sweep-holds: ${dueBefore} due hold(s) found, ${expired} expired and released.`,
    );
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error: unknown) => {
  console.error("sweep-holds failed:", error);
  process.exit(1);
});
