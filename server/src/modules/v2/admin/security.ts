import { BlockList, isIP } from "node:net";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { PortalError } from "@amicure/shared";
import { getPortalMode } from "../../../config/portal";
import { AdminAttempt } from "./models";

const derive = (value: string, salt: string): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scrypt(
      value,
      salt,
      64,
      { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const randomToken = () => randomBytes(32).toString("base64url");

function encryptionKey(): Buffer {
  const raw = process.env.ADMIN_ENCRYPTION_KEY;
  if (!raw || !/^[a-fA-F0-9]{64}$/.test(raw))
    throw new PortalError(
      "PROVIDER_NOT_CONFIGURED",
      "Admin encryption key is not configured.",
    );
  return Buffer.from(raw, "hex");
}
export function encrypt(value: string): string {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data]
    .map((x) => x.toString("base64url"))
    .join(".");
}
export function decrypt(value: string): string {
  const [iv, tag, data] = value
    .split(".")
    .map((x) => Buffer.from(x, "base64url"));
  const cipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(data), cipher.final()]).toString("utf8");
}
export async function hashPassword(value: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const hash = (await derive(value, salt)) as Buffer;
  return `${salt}:${hash.toString("hex")}`;
}
export async function verifyPassword(
  value: string,
  stored?: string,
): Promise<boolean> {
  const [salt, encoded] = (stored ?? "missing:00").split(":");
  const actual = (await derive(value, salt)) as Buffer;
  const expected = Buffer.from(encoded, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function adminOrigin(): string {
  const value = process.env.ADMIN_ORIGIN ?? "http://localhost:5176";
  const url = new URL(value);
  if (
    url.origin !== value ||
    (process.env.NODE_ENV === "production" && url.protocol !== "https:")
  ) {
    throw new Error("ADMIN_ORIGIN must be an origin (HTTPS in production)");
  }
  return value;
}

export function adminNetworkAllowed(address: string | undefined): boolean {
  if (!address) return false;
  const ip = address.startsWith("::ffff:") ? address.slice(7) : address;
  const family = isIP(ip);
  if (!family) return false;
  const configured = process.env.ADMIN_ALLOWED_CIDRS;
  if (!configured && process.env.NODE_ENV === "production") return false;
  const block = new BlockList();
  for (const cidr of (configured ?? "127.0.0.1/32,::1/128").split(",")) {
    const [network, bits] = cidr.trim().split("/");
    const type = isIP(network);
    if (!type) return false;
    try {
      block.addSubnet(
        network,
        Number(bits ?? (type === 4 ? 32 : 128)),
        type === 4 ? "ipv4" : "ipv6",
      );
    } catch {
      return false;
    }
  }
  return block.check(ip, family === 4 ? "ipv4" : "ipv6");
}

export function assertAdminConfiguration(): void {
  if (getPortalMode() !== "admin") return;
  encryptionKey();
  adminOrigin();
  if (process.env.NODE_ENV === "production") {
    if (
      !process.env.ADMIN_ALLOWED_CIDRS ||
      process.env.ADMIN_PRIVATE_INGRESS !== "confirmed"
    ) {
      throw new Error(
        "Private admin ingress and explicit peer CIDRs must be configured",
      );
    }
    if (
      !process.env.V2_JWT_KEY_ADMIN ||
      process.env.V2_JWT_KEY_ADMIN.length < 32 ||
      !process.env.V2_JWT_KID_ADMIN
    ) {
      throw new Error(
        "An independent admin signing key and key id must be configured",
      );
    }
  }
}

export function adminIngress(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  const mode = getPortalMode();
  if (
    (mode !== "admin" &&
      !(mode === "all" && process.env.NODE_ENV !== "production")) ||
    !adminNetworkAllowed(req.socket.remoteAddress) ||
    (process.env.NODE_ENV === "production" &&
      process.env.ADMIN_PRIVATE_INGRESS !== "confirmed")
  ) {
    next(new PortalError("NOT_FOUND", "This endpoint is not available."));
    return;
  }
  const origin = req.header("origin");
  if (
    (origin && origin !== adminOrigin()) ||
    (!["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      origin !== adminOrigin())
  ) {
    next(new PortalError("FORBIDDEN", "Use the private admin origin."));
    return;
  }
  if (req.header("sec-fetch-site") === "cross-site") {
    next(
      new PortalError("FORBIDDEN", "Cross-site requests are not permitted."),
    );
    return;
  }
  next();
}

// Shared Mongo counter survives restarts and multiple admin instances. No raw IP/email stored.
export async function rateLimit(
  subject: string,
  limit = 10,
  windowMs = 15 * 60_000,
): Promise<void> {
  const window = Math.floor(Date.now() / windowMs);
  const _id = digest(`${subject}:${window}`);
  const row = await AdminAttempt.findOneAndUpdate(
    { _id },
    {
      $inc: { count: 1 },
      $setOnInsert: { expiresAt: new Date((window + 1) * windowMs) },
    },
    { upsert: true, new: true },
  );
  if (row.count > limit)
    throw new PortalError(
      "RATE_LIMITED",
      "Too many attempts. Try again later.",
    );
}
