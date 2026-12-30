import dotenv from "dotenv";
import mongoose from "mongoose";
import { processNextOcr } from "../server/src/modules/v3/foundation/ports";
import { localOcrProcessor } from "../server/src/modules/v3/foundation/ocr-processor";
import { getStorageProvider } from "../server/src/providers";
async function main() {
  dotenv.config({ path: process.env.ADMIN_ENV_FILE ?? ".env.admin" });
  if (!process.env.MONGODB_URI || !process.env.HEALTH_OCR_PYTHON)
    throw new Error(
      "Configure shared MongoDB, a private storage adapter and the OCR Python environment.",
    );
  getStorageProvider();
  await mongoose.connect(process.env.MONGODB_URI);
  let stop = false;
  process.once("SIGINT", () => {
    stop = true;
  });
  process.once("SIGTERM", () => {
    stop = true;
  });
  try {
    while (!stop) {
      const found = await processNextOcr(localOcrProcessor);
      if (!found) await new Promise((r) => setTimeout(r, 2000));
    }
  } finally {
    await mongoose.disconnect();
  }
}
main().catch(() => {
  console.error(
    "OCR worker is unavailable. Check storage, rollout and runtime configuration.",
  );
  process.exitCode = 1;
});
