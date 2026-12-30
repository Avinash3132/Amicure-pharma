import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        resolve({});
      }
    });
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

function riderDevAuthMock(): Plugin {
  let mockRider = {
    id: "dev-rider-001",
    phone: "98******10",
    fullName: null as string | null,
    vehicleType: null as "TWO_WHEELER" | "BICYCLE" | null,
    vehicleNumber: null as string | null,
    zone: "211001",
    status: "pending" as "pending" | "approved" | "suspended",
    suspensionReason: null as string | null,
    consentLocation: false,
    applicationSubmittedAt: null as string | null,
    documentsCount: 0,
  };

  return {
    name: "rider-dev-auth-mock",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (process.env.VITE_DEV_AUTH_MOCK !== "on") {
          next();
          return;
        }
        const url = req.url?.split("?")[0] ?? "";
        if (!url.startsWith("/api/v2/rider")) {
          next();
          return;
        }

        if (req.method === "POST" && url === "/api/v2/rider/auth/request-otp") {
          const body = await readJsonBody(req);
          const phone = String(body.phone ?? "");
          if (!/^[6-9]\d{9}$/.test(phone)) {
            sendJson(res, 400, { ok: false, error: { code: "VALIDATION_ERROR", message: "Enter a valid 10-digit Indian mobile number" } });
            return;
          }
          console.log(`[rider-dev-mock] OTP for ${phone}: 123456`);
          sendJson(res, 200, { ok: true, data: { resendInSeconds: 60, expiresInSeconds: 300 } });
          return;
        }

        if (req.method === "POST" && url === "/api/v2/rider/auth/verify-otp") {
          const body = await readJsonBody(req);
          if (String(body.otp ?? "") !== "123456") {
            sendJson(res, 401, { ok: false, error: { code: "UNAUTHENTICATED", message: "Invalid OTP. Use 123456 in dev mode." } });
            return;
          }
          sendJson(res, 200, {
            ok: true,
            data: { accessToken: "dev-rider-token", expiresInSeconds: 900, rider: mockRider },
          });
          return;
        }

        if (req.method === "POST" && url === "/api/v2/rider/auth/refresh") {
          sendJson(res, 200, {
            ok: true,
            data: { accessToken: "dev-rider-token", expiresInSeconds: 900, rider: mockRider },
          });
          return;
        }

        if (req.method === "POST" && url === "/api/v2/rider/auth/logout") {
          sendJson(res, 200, { ok: true, data: { loggedOut: true } });
          return;
        }

        if (req.method === "GET" && url === "/api/v2/rider/me") {
          sendJson(res, 200, { ok: true, data: mockRider });
          return;
        }

        if (req.method === "POST" && url === "/api/v2/rider/application") {
          const body = await readJsonBody(req);
          mockRider = {
            ...mockRider,
            fullName: String(body.fullName ?? "Dev Rider"),
            vehicleType: (body.vehicleType as "TWO_WHEELER" | "BICYCLE") ?? "TWO_WHEELER",
            vehicleNumber: String(body.vehicleNumber ?? "UP70AB1234").toUpperCase(),
            zone: String(body.zone ?? "211001"),
            applicationSubmittedAt: new Date().toISOString(),
            documentsCount: Array.isArray(body.documents) ? body.documents.length : 1,
          };
          sendJson(res, 201, { ok: true, data: mockRider });
          return;
        }

        if (req.method === "PATCH" && url === "/api/v2/rider/consent/location") {
          const body = await readJsonBody(req);
          mockRider = { ...mockRider, consentLocation: Boolean(body.consentLocation) };
          sendJson(res, 200, { ok: true, data: mockRider });
          return;
        }

        if (req.method === "GET" && url === "/api/v2/rider/deliveries") {
          sendJson(res, 200, { ok: true, data: { active: null, queue: [] } });
          return;
        }

        if (req.method === "GET" && url === "/api/v2/rider/history") {
          sendJson(res, 200, { ok: true, data: { items: [], total: 0 } });
          return;
        }

        if (req.method === "GET" && url === "/api/v2/rider/cash/summary") {
          sendJson(res, 200, { ok: true, data: { cashInHandPaise: 0, currency: "INR", entries: [] } });
          return;
        }

        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), riderDevAuthMock()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  server: {
    port: 5175,
    strictPort: true,
    proxy: {
      "/api": {
        target: process.env.RIDER_API_TARGET ?? "http://127.0.0.1:3000",
        changeOrigin: false,
      },
      "/socket.io": {
        target: process.env.RIDER_API_TARGET ?? "http://127.0.0.1:3000",
        changeOrigin: false,
        ws: true,
      },
    },
  },
});
