import dotenv from "dotenv";
import mongoose from "mongoose";
import { healthCapabilities, healthId, healthReason } from "@amicure/shared";
import { AdminAccount } from "../server/src/modules/v2/admin/models";
import { GovernanceLog } from "../server/src/modules/v3/foundation/models";
import { userInfo } from "node:os";
async function main() {
  dotenv.config({ path: process.env.ADMIN_ENV_FILE ?? ".env.admin" });
  const [account, raw, reason] = process.argv.slice(2);
  const caps = raw === "none" ? [] : [...new Set((raw ?? "").split(","))];
  if (
    !healthId.safeParse(account).success ||
    !healthReason.safeParse(reason).success ||
    caps.some((c) => !healthCapabilities.some((v) => v === c))
  )
    throw Error(
      "Usage: admin:health-access -- ACCOUNT_ID capabilities_csv_or_none 'change reason'",
    );
  if (!process.env.MONGODB_URI)
    throw Error("Shared replica-set MONGODB_URI is required.");
  await mongoose.connect(process.env.MONGODB_URI);
  try {
    await mongoose.connection.transaction(async (session) => {
      const current = await AdminAccount.findOne({
        _id: account,
        status: "active",
      }).session(session);
      if (!current) throw Error("Active administrator not found.");
      await AdminAccount.updateOne(
        { _id: current._id },
        { $set: { healthCapabilities: caps }, $inc: { version: 1 } },
        { session },
      );
      await GovernanceLog.create(
        [
          {
            actor: "operator:" + userInfo().username,
            resource: account,
            operation: "capabilities:" + caps.join(","),
            reason,
          },
        ],
        { session },
      );
    });
    console.log("Healthcare permissions updated.");
  } finally {
    await mongoose.disconnect();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
