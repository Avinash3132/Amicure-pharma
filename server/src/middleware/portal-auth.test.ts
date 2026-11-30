/**
 * V2-C-02: capability enforcement.
 *
 * The clinical boundary is the one that matters: `store_staff` may hold a pharmacist-portal
 * session but must never be able to review, approve or reject a prescription, acknowledge a DDI
 * finding, or confirm an emergency exception.
 */

import type { NextFunction, Request, Response } from "express";
import { describe, expect, it } from "vitest";
import { PortalError, type V2Role } from "@amicure/shared";
import { requireCapability } from "./portal-auth";

function run(role: V2Role, capability: Parameters<typeof requireCapability>[0]): Promise<void> {
  const req = {
    portalIdentity: { userId: "u1", role, portal: "pharmacist", sessionId: "s1" },
  } as unknown as Request;

  return new Promise((resolve, reject) => {
    requireCapability(capability)(
      req,
      {} as Response,
      ((error?: unknown) => (error ? reject(error) : resolve())) as NextFunction,
    );
  });
}

describe("requireCapability", () => {
  it("requires an authenticated identity", async () => {
    await expect(
      new Promise<void>((resolve, reject) => {
        requireCapability("inventory.read.store")(
          {} as Request,
          {} as Response,
          ((error?: unknown) => (error ? reject(error) : resolve())) as NextFunction,
        );
      }),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });

  it("denies clinical capabilities to store_staff", async () => {
    for (const capability of [
      "prescription.review",
      "prescription.approve",
      "prescription.reject",
      "ddi.acknowledge",
      "emergency.confirm",
    ] as const) {
      await expect(run("store_staff", capability)).rejects.toBeInstanceOf(PortalError);
    }
  });

  it("denies clinical capabilities to a customer session", async () => {
    await expect(run("customer", "prescription.approve")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("allows operational capabilities to store_staff", async () => {
    await expect(run("store_staff", "inventory.edit.store")).resolves.toBeUndefined();
  });

  it("allows clinical capabilities to a pharmacist", async () => {
    await expect(run("pharmacist", "prescription.approve")).resolves.toBeUndefined();
  });

  it("denies clinical capabilities to an admin or super_admin session", async () => {
    await expect(run("admin", "prescription.approve")).rejects.toBeInstanceOf(PortalError);
    await expect(run("super_admin", "prescription.approve")).rejects.toBeInstanceOf(PortalError);
  });

  it("allows flag configuration only to super_admin", async () => {
    await expect(run("super_admin", "zone.flags.configure")).resolves.toBeUndefined();
    await expect(run("admin", "zone.flags.configure")).rejects.toBeInstanceOf(PortalError);
  });
});
