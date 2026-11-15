import { afterEach, describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { User } from "../modules/users/model";
import { authenticate, requirePharmacyScope, requireRoles } from "./auth";

function makeRequest(authorization?: string): Request {
  return {
    header: (name: string) =>
      name.toLowerCase() === "authorization" ? authorization : undefined,
    params: {},
    body: {},
    user: undefined,
  } as unknown as Request;
}

function invoke(
  middleware: (
    req: Request,
    res: Response,
    next: NextFunction,
  ) => void | Promise<void>,
  req: Request,
): Promise<void> {
  return new Promise((resolve, reject) => {
    void middleware(req, {} as Response, (error?: unknown) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.JWT_SECRET;
});

describe("authenticate", () => {
  it("rejects requests without a bearer token", async () => {
    await expect(invoke(authenticate, makeRequest())).rejects.toMatchObject({
      status: 401,
      code: "AUTH_REQUIRED",
    });
  });

  it("rejects invalid and expired tokens", async () => {
    process.env.JWT_SECRET = "test-secret";
    await expect(
      invoke(authenticate, makeRequest("Bearer invalid")),
    ).rejects.toMatchObject({
      status: 401,
      code: "INVALID_TOKEN",
    });
  });

  it("loads the active user and uses the current database role", async () => {
    process.env.JWT_SECRET = "test-secret";
    const userId = new mongoose.Types.ObjectId();
    const pharmacyId = new mongoose.Types.ObjectId();
    const user = {
      _id: userId,
      role: "pharmacy_staff",
      pharmacyId,
      status: "active",
    };
    const query = { select: vi.fn().mockResolvedValue(user) };
    vi.spyOn(User, "findById").mockReturnValue(query as never);
    const req = makeRequest(
      `Bearer ${jwt.sign({ role: "admin" }, process.env.JWT_SECRET, { subject: userId.toString() })}`,
    );

    await invoke(authenticate, req);

    expect(req.user).toEqual({
      userId: userId.toString(),
      role: "pharmacy_staff",
      pharmacyId: pharmacyId.toString(),
    });
  });
});

describe("authorization middleware", () => {
  it("allows only explicitly listed roles", async () => {
    const req = makeRequest();
    req.user = { userId: "u1", role: "customer" };

    await expect(
      invoke(requireRoles("customer"), req),
    ).resolves.toBeUndefined();
    await expect(invoke(requireRoles("admin"), req)).rejects.toMatchObject({
      status: 403,
      code: "FORBIDDEN",
    });
  });

  it("limits pharmacy users to their assigned pharmacy", async () => {
    const req = makeRequest();
    req.params.pharmacyId = "pharmacy-1";
    req.user = {
      userId: "u1",
      role: "pharmacy_staff",
      pharmacyId: "pharmacy-1",
    };

    await expect(
      invoke(
        requirePharmacyScope((request) => request.params.pharmacyId),
        req,
      ),
    ).resolves.toBeUndefined();

    req.params.pharmacyId = "pharmacy-2";
    await expect(
      invoke(
        requirePharmacyScope((request) => request.params.pharmacyId),
        req,
      ),
    ).rejects.toMatchObject({
      status: 403,
      code: "PHARMACY_SCOPE_DENIED",
    });
  });
});
