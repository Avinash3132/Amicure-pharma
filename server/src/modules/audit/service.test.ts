/**
 * V2-C-02: audit writer.
 *
 * Two guarantees are tested here: secrets never reach the collection, and a failing audit write
 * never fails the request that produced it.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
}));

vi.mock("./model", () => ({
  AuditRecord: mocks,
}));

import { recordAudit } from "./service";

const base = {
  portal: "customer" as const,
  actorId: "64b7f1c2a1d3e4f5a6b7c8d9",
  actorRole: "customer",
  action: "order.created" as const,
  resource: "order" as const,
  correlationId: "req-1",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.create.mockResolvedValue({});
});

describe("recordAudit", () => {
  it("persists the correlation id and portal", async () => {
    await recordAudit({ ...base, resourceId: "64b7f1c2a1d3e4f5a6b7c8da", reason: "customer checkout" });

    expect(mocks.create).toHaveBeenCalledTimes(1);
    const [record] = mocks.create.mock.calls[0];
    expect(record).toMatchObject({
      portal: "customer",
      action: "order.created",
      resource: "order",
      correlationId: "req-1",
      resourceId: "64b7f1c2a1d3e4f5a6b7c8da",
      reason: "customer checkout",
    });
    expect(record.at).toBeInstanceOf(Date);
  });

  it("redacts sensitive keys from meta", async () => {
    await recordAudit({
      ...base,
      meta: { otp: "123456", refreshToken: "abc", nested: { phone: "+919999999999", safe: "ok" } },
    });

    const [record] = mocks.create.mock.calls[0];
    expect(record.meta.otp).toBe("[redacted]");
    expect(record.meta.refreshToken).toBe("[redacted]");
    expect(record.meta.nested.phone).toBe("[redacted]");
    expect(record.meta.nested.safe).toBe("ok");
  });

  it("caps the free-text reason", async () => {
    await recordAudit({ ...base, reason: "x".repeat(900) });

    const [record] = mocks.create.mock.calls[0];
    expect(record.reason).toHaveLength(500);
  });

  it("never fails the caller when the write fails", async () => {
    mocks.create.mockRejectedValue(new Error("mongo down"));

    await expect(recordAudit(base)).resolves.toBeUndefined();
  });
});
