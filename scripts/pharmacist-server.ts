import dotenv from "dotenv";
dotenv.config({ path: process.env.PHARMACIST_ENV_FILE ?? ".env.pharmacist" });
process.env.PORTAL_MODE = "pharmacist";
process.env.PORT ??= "4002";
void import("../server/src/index");
