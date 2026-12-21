import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { AdminInviteSchema } from "@amicure/shared";
import { inviteAdmin } from "../server/src/modules/v2/admin/auth";
import { ADMIN_MODELS } from "../server/src/modules/v2/admin/models";
import {
  assertAdminConfiguration,
  adminOrigin,
} from "../server/src/modules/v2/admin/security";
import { AuditRecord } from "../server/src/modules/audit/model";

dotenv.config({ path: process.env.ADMIN_ENV_FILE ?? ".env.admin" });
process.env.PORTAL_MODE = "admin";
async function main() {
  assertAdminConfiguration();
  const [, , email, ...name] = process.argv;
  const input = AdminInviteSchema.parse({
    email,
    name: name.join(" "),
    role: "super_admin",
  });
  if (!process.env.MONGODB_URI)
    throw new Error(
      "Set MONGODB_URI in .env.admin to the shared replica-set database.",
    );
  await mongoose.connect(process.env.MONGODB_URI);
  await Promise.all(
    [...ADMIN_MODELS, AuditRecord].map((model) => model.init()),
  );
  const result = await inviteAdmin(
    input,
    {
      userId: "bootstrap-cli",
      role: "super_admin",
      correlationId: randomUUID(),
    },
    true,
  );
  // Intentionally shown once to the authorized operator; never send to application logs.
  process.stdout.write(
    `First super admin invited. This link expires in 24 hours. Treat it as a credential:\n${adminOrigin()}/#enroll=${result.enrollmentToken}\n`,
  );
}
main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
