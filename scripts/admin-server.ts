import dotenv from "dotenv";
dotenv.config({ path: process.env.ADMIN_ENV_FILE ?? ".env.admin" });
process.env.PORTAL_MODE = "admin";
process.env.PORT ??= "4001";
void import("../server/src/index");
