/** Explicit additive migration. Dry-run by default; never imports global or clinical authority. */
import dotenv from "dotenv";
import { readFileSync } from "node:fs";
import mongoose from "mongoose";
import { z } from "zod";
import { User } from "../server/src/modules/users/model";
import { Pharmacy } from "../server/src/modules/pharmacies/model";
import {
  PharmacyAccount,
  PartnerApplication,
} from "../server/src/modules/v2/pharmacist/models";
import { AuditRecord } from "../server/src/modules/audit/model";
dotenv.config({ path: ".env.pharmacist" });
const mapping = z
  .array(
    z
      .object({
        legacyUserId: z.string().regex(/^[a-f\d]{24}$/i),
        storeId: z.string().regex(/^[a-f\d]{24}$/i),
        owner: z.boolean(),
        pharmacistRegistration: z.string().max(100).default(""),
      })
      .strict(),
  )
  .max(500);
async function main() {
  const path = process.argv[2];
  if (!path)
    throw new Error(
      "Usage: node --import tsx scripts/migrate-pharmacy-accounts.ts reviewed-mapping.json [--apply]",
    );
  const rows = mapping.parse(JSON.parse(readFileSync(path, "utf8")));
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI required");
  await mongoose.connect(process.env.MONGODB_URI);
  try {
    await Promise.all([
      PharmacyAccount.init(),
      PartnerApplication.init(),
      AuditRecord.init(),
    ]);
    for (const m of rows) {
      const user = await User.findById(m.legacyUserId),
        store = await Pharmacy.findById(m.storeId);
      if (
        !user ||
        user.status !== "active" ||
        !["pharmacist", "pharmacy_staff"].includes(user.role) ||
        String(user.pharmacyId) !== m.storeId ||
        !store ||
        store.status === "suspended" ||
        !/^\+91[6-9]\d{9}$/.test(user.phone)
      )
        throw new Error(
          `Mapping ${m.legacyUserId} does not have an active, explicit store assignment and normalized phone. No global scope is migrated.`,
        );
      const existing = await PharmacyAccount.findOne({ phone: user.phone });
      if (existing) {
        if (
          String(existing._id) !== m.legacyUserId ||
          String(existing.storeId) !== m.storeId
        )
          throw new Error(
            `Conflicting account ${m.legacyUserId}; reconcile manually.`,
          );
        console.log(`${m.legacyUserId}: already migrated; unchanged`);
        continue;
      }
      if (!process.argv.includes("--apply")) {
        console.log(
          `${m.legacyUserId}: ready; operational staff only; owner=${m.owner}`,
        );
        continue;
      }
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          await PharmacyAccount.create(
            [
              {
                _id: user._id,
                phone: user.phone,
                name: user.name ?? "Store member",
                storeId: store._id,
                role: "store_staff",
                owner: m.owner,
                clinicalApproved: false,
                pharmacistRegistration: m.pharmacistRegistration,
              },
            ],
            { session },
          );
          if (m.owner)
            await PartnerApplication.updateOne(
              { storeId: store._id },
              { $setOnInsert: { accountId: user._id } },
              { upsert: true, session },
            );
          await AuditRecord.create(
            [
              {
                portal: "pharmacist",
                actorId: "migration",
                actorRole: "system",
                action: "pharmacy.account_migrated",
                resource: "account",
                resourceId: String(user._id),
                reason: "Explicit reviewed mapping; clinical access withheld",
                correlationId: "pharmacist-additive-migration",
                at: new Date(),
              },
            ],
            { session },
          );
        });
      } finally {
        await session.endSession();
      }
      console.log(
        `${m.legacyUserId}: migrated; independent clinical approval required`,
      );
    }
  } finally {
    await mongoose.disconnect();
  }
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : "Migration failed");
  process.exitCode = 1;
});
