import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5176,
    strictPort: true,
    https:
      process.env.ADMIN_DEV_TLS_CERT && process.env.ADMIN_DEV_TLS_KEY
        ? {
            cert: readFileSync(process.env.ADMIN_DEV_TLS_CERT),
            key: readFileSync(process.env.ADMIN_DEV_TLS_KEY),
          }
        : undefined,
    proxy: {
      "/api/v2/admin": {
        target: process.env.ADMIN_API_TARGET ?? "http://127.0.0.1:4001",
        changeOrigin: false,
      },
    },
  },
  preview: { host: "127.0.0.1", port: 4176 },
  build: { sourcemap: false },
});
