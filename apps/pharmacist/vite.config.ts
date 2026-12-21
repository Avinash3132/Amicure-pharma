import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5174,
    strictPort: true,
    https:
      process.env.PHARMACIST_DEV_TLS_CERT && process.env.PHARMACIST_DEV_TLS_KEY
        ? {
            cert: readFileSync(process.env.PHARMACIST_DEV_TLS_CERT),
            key: readFileSync(process.env.PHARMACIST_DEV_TLS_KEY),
          }
        : undefined,
    proxy: {
      "/api/v2/pharmacist": {
        target: process.env.PHARMACIST_API_TARGET ?? "http://127.0.0.1:4002",
        changeOrigin: false,
      },
    },
  },
  build: { sourcemap: false },
});
