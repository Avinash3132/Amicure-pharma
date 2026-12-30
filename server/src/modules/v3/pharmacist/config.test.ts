import express from "express";
import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import { createClinicalRoutes } from "./routes";
const store = "aaaaaaaaaaaaaaaaaaaaaaaa";
afterEach(() => {
  vi.unstubAllEnvs();
});
it.each([
  ["production", "development-demo", store],
  ["development", "disabled", store],
  ["development", "sandbox", store],
  ["development", "production", store],
  ["development", "development-demo", ""],
])(
  "keeps unconfigured clinical services closed (%s / %s / %s)",
  async (environment, mode, trainingStore) => {
    vi.stubEnv("NODE_ENV", environment);
    vi.stubEnv("PHARMACIST_V3_MODE", mode);
    vi.stubEnv("PHARMACIST_V3_DEMO_STORE", trainingStore);
    const app = express();
    app.use((_req, res, next) => {
      res.locals.actor = { id: "fixture", storeId: store, role: "pharmacist" };
      next();
    });
    app.use(createClinicalRoutes());
    expect((await request(app).get("/status").expect(200)).body.available).toBe(
      false,
    );
    await request(app).get("/reviews").expect(503);
  },
);
