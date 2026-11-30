import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "path";

// ─── Dev-only auth mock ───────────────────────────────────────────────────────
// Serves the documented auth contract locally so the OTP flow works without the
// Express API. Its tokens are deliberately fake (`dev-access-<ts>`), so it can
// only ever be used standalone: when the real API is running it must step aside,
// otherwise every authenticated request is rejected with 401/500. Set
// `VITE_DEV_AUTH_MOCK=off` (see client/.env.local) to send `/api/v1/auth/*`
// through the `/api` proxy to the server instead. It is `apply: "serve"` only and
// never ships in a production build.

const OTP_TTL_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;

interface DevOtpRecord {
  code: string;
  expiresAt: number;
  attempts: number;
}

const devOtps = new Map<string, DevOtpRecord>();

interface DemoMedicineRecord {
  medicineId: string;
  name: string;
  genericName?: string;
  composition?: string[];
  manufacturer?: string;
  packSize?: string;
  mrp?: number;
  sellingPrice?: number;
  rxRequired: boolean;
  ddiCovered: boolean;
  isTestData: boolean;
}

const demoMedicineRecords = JSON.parse(
  readFileSync(path.resolve(__dirname, "../data/medicines.demo.json"), "utf8")
) as DemoMedicineRecord[];
const demoMedicines = demoMedicineRecords.map((medicine) => ({
  ...medicine,
  _id: medicine.medicineId,
  status: "active" as const,
  imageUrl: "/medicine-images/generic-pill.jpg",
  imageAlt: "Illustrative photo of generic pills, not actual product packaging",
  imageAttribution: "Unsplash",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
}));

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk: string | Buffer) => {
      raw += chunk;
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw) as Record<string, unknown>);
      } catch {
        resolve({});
      }
    });
    req.on("error", () => resolve({}));
  });
}

function devAuthMock(): Plugin {
  return {
    name: "amicure:dev-auth-mock",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = req.url?.split("?")[0] ?? "";
        if (!pathname.startsWith("/api/v1/auth/") || req.method !== "POST") {
          return next();
        }

        void (async () => {
          const body = await readJsonBody(req);
          const phone = typeof body.phone === "string" ? body.phone : "";
          const otp = typeof body.otp === "string" ? body.otp : "";

          if (pathname === "/api/v1/auth/request-otp") {
            if (!/^\+91[6-9]\d{9}$/.test(phone)) {
              return sendJson(res, 400, {
                error: { message: "Enter a valid 10-digit Indian mobile number." },
              });
            }

            const code = String(Math.floor(100000 + Math.random() * 900000));
            devOtps.set(phone, { code, expiresAt: Date.now() + OTP_TTL_MS, attempts: 0 });
            server.config.logger.info(`[dev-auth-mock] OTP for ${phone} is ${code}`);

            return sendJson(res, 200, {
              success: true,
              message: "OTP generated and sent successfully.",
              devOtp: code,
            });
          }

          if (pathname === "/api/v1/auth/verify-otp") {
            const record = devOtps.get(phone);

            if (!record) {
              return sendJson(res, 400, {
                error: { message: "Request a new OTP to continue." },
              });
            }
            if (Date.now() > record.expiresAt) {
              devOtps.delete(phone);
              return sendJson(res, 400, {
                error: { message: "This OTP has expired. Please request a new code." },
              });
            }
            if (record.attempts >= MAX_ATTEMPTS) {
              return sendJson(res, 429, {
                error: { message: "Too many failed attempts. Locked for 15 minutes." },
              });
            }
            if (record.code !== otp) {
              record.attempts += 1;
              return sendJson(res, 400, {
                error: { message: "Incorrect OTP. Please try again." },
              });
            }

            devOtps.delete(phone);
            return sendJson(res, 200, {
              success: true,
              accessToken: `dev-access-${Date.now()}`,
              refreshToken: `dev-refresh-${Date.now()}`,
              user: {
                id: `dev-${phone.replace(/\D/g, "")}`,
                phone,
                role: "customer",
              },
            });
          }

          if (pathname === "/api/v1/auth/refresh") {
            return sendJson(res, 401, { error: { message: "No active session." } });
          }

          if (pathname === "/api/v1/auth/logout") {
            return sendJson(res, 200, { success: true });
          }

          return next();
        })().catch((error: unknown) => {
          server.config.logger.error(`[dev-auth-mock] ${String(error)}`);
          if (!res.headersSent) {
            sendJson(res, 500, { error: { message: "Mock auth handler failed." } });
          }
        });
      });
    },
  };
}

function devMedicineMock(): Plugin {
  return {
    name: "amicure:dev-medicine-mock",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.method !== "GET") return next();

        const requestUrl = new URL(req.url ?? "/", "http://localhost");
        const { pathname, searchParams } = requestUrl;
        const medicineId = pathname.match(/^\/api\/v1\/medicines\/([^/]+)$/)?.[1];

        if (pathname !== "/api/v1/medicines" && !medicineId) return next();

        if (pathname === "/api/v1/medicines") {
          const rawLimit = searchParams.get("limit");
          const limit = rawLimit === null ? 20 : Number(rawLimit);
          const cursor = searchParams.get("cursor") ?? "0";
          const offset = Number(cursor);
          const rxRequired = searchParams.get("rxRequired");
          const query = (searchParams.get("q") ?? "").trim().toLocaleLowerCase();

          if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
            return sendJson(res, 400, { error: { message: "Limit must be between 1 and 100." } });
          }
          if (!Number.isInteger(offset) || offset < 0) {
            return sendJson(res, 400, { error: { message: "Invalid demo catalog cursor." } });
          }
          if (rxRequired !== null && rxRequired !== "true" && rxRequired !== "false") {
            return sendJson(res, 400, { error: { message: "Invalid prescription filter." } });
          }

          const filtered = demoMedicines.filter((medicine) => {
            const matchesQuery =
              !query ||
              [
                medicine.name,
                medicine.genericName,
                medicine.manufacturer,
                ...(medicine.composition ?? []),
              ]
                .filter((value): value is string => Boolean(value))
                .some((value) => value.toLowerCase().includes(query));
            const matchesRx =
              rxRequired === null || medicine.rxRequired === (rxRequired === "true");
            return matchesQuery && matchesRx;
          });
          const data = filtered.slice(offset, offset + limit);
          const hasMore = offset + data.length < filtered.length;

          return sendJson(res, 200, {
            data,
            meta: {
              nextCursor: hasMore ? String(offset + data.length) : null,
              hasMore,
              total: filtered.length,
            },
          });
        }

        const medicine = demoMedicines.find((item) => item._id === medicineId);
        if (!medicine) {
          return sendJson(res, 404, { error: { message: "Medicine not found." } });
        }
        return sendJson(res, 200, { data: medicine });
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const authMockDisabled =
    (process.env.VITE_DEV_AUTH_MOCK ?? env.VITE_DEV_AUTH_MOCK) === "off";

  return {
    plugins: [
      react(),
      ...(authMockDisabled ? [] : [devAuthMock(), devMedicineMock()]),
    ],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    server: {
      port: 5173,
      proxy: {
        "/api": {
          target: "http://localhost:3000",
          changeOrigin: false,
        },
        "/socket.io": {
          target: "http://localhost:3000",
          ws: true,
          changeOrigin: false,
        },
      },
    },
  };
});
