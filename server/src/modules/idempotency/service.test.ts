/**
 * V2-C-02: idempotency conventions.
 *
 * A retried mutation must never execute twice. A key reused with a different body is a conflict,
 * not a replay, and a failed attempt must release its claim so the caller can retry.
 */

import type { Request } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findOneAndUpdate: vi.fn(),
  updateOne: vi.fn(),
  deleteOne: vi.fn(),
}));

vi.mock("./model", () => ({
  IdempotencyRecord: mocks,
  IDEMPOTENCY_TTL_SECONDS: 24 * 60 * 60,
}));

import { hashRequest, readIdempotencyKey, withIdempotency } from "./service";

const context = {
  actorId: "64b7f1c2a1d3e4f5a6b7c8d9",
  resource: "order" as const,
  key: "client-key-0001",
  requestHash: "",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.updateOne.mockResolvedValue({ modifiedCount: 1 });
  mocks.deleteOne.mockResolvedValue({ deletedCount: 1 });
});

describe("withIdempotency", () => {
  it("executes the handler once and records the outcome", async () => {
    mocks.findOneAndUpdate.mockResolvedValue(null);
    const handler = vi.fn(async () => ({ statusCode: 201, body: { orderId: "o1" } }));

    const outcome = await withIdempotency({ ...context, requestHash: hashRequest({ a: 1 }) }, handler);

    expect(handler).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ replayed: false, statusCode: 201, body: { orderId: "o1" } });
    expect(mocks.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ key: expect.stringContaining("client-key-0001") }),
      { $set: { state: "COMPLETED", statusCode: 201, responseBody: { orderId: "o1" } } },
    );
  });

  it("replays a completed record without re-running the handler", async () => {
    mocks.findOneAndUpdate.mockResolvedValue({
      requestHash: hashRequest({ a: 1 }),
      state: "COMPLETED",
      statusCode: 201,
      responseBody: { orderId: "o1" },
    });
    const handler = vi.fn();

    const outcome = await withIdempotency({ ...context, requestHash: hashRequest({ a: 1 }) }, handler);

    expect(handler).not.toHaveBeenCalled();
    expect(outcome).toEqual({ replayed: true, statusCode: 201, body: { orderId: "o1" } });
  });

  it("rejects a key reused with a different body", async () => {
    mocks.findOneAndUpdate.mockResolvedValue({
      requestHash: hashRequest({ a: 1 }),
      state: "COMPLETED",
      statusCode: 201,
      responseBody: {},
    });

    await expect(
      withIdempotency({ ...context, requestHash: hashRequest({ a: 2 }) }, vi.fn()),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });

  it("rejects a concurrent retry while the first attempt is in progress", async () => {
    mocks.findOneAndUpdate.mockResolvedValue({
      requestHash: hashRequest({ a: 1 }),
      state: "IN_PROGRESS",
      statusCode: null,
      responseBody: null,
    });

    await expect(
      withIdempotency({ ...context, requestHash: hashRequest({ a: 1 }) }, vi.fn()),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_IN_PROGRESS" });
  });

  it("releases the claim so a failed attempt can be retried", async () => {
    mocks.findOneAndUpdate.mockResolvedValue(null);
    const failure = new Error("downstream unavailable");
    const handler = vi.fn(async () => {
      throw failure;
    });

    await expect(
      withIdempotency({ ...context, requestHash: hashRequest({ a: 1 }) }, handler),
    ).rejects.toBe(failure);
    expect(mocks.deleteOne).toHaveBeenCalledTimes(1);
    expect(mocks.updateOne).not.toHaveBeenCalled();
  });

  it("scopes the stored key to the actor and resource", async () => {
    mocks.findOneAndUpdate.mockResolvedValue(null);
    await withIdempotency({ ...context, requestHash: hashRequest({}) }, async () => ({
      statusCode: 200,
      body: {},
    }));

    const [filter] = mocks.findOneAndUpdate.mock.calls[0];
    expect(filter.key).toBe(`order:${context.actorId}:${context.key}`);
  });
});

describe("hashRequest", () => {
  it("is insensitive to key order but sensitive to values", () => {
    expect(hashRequest({ a: 1, b: 2 })).toBe(hashRequest({ b: 2, a: 1 }));
    expect(hashRequest({ a: 1 })).not.toBe(hashRequest({ a: 2 }));
  });
});

describe("readIdempotencyKey", () => {
  function requestWith(value?: string): Request {
    return { header: () => value } as unknown as Request;
  }

  it("accepts a valid key", () => {
    expect(readIdempotencyKey(requestWith("client-key-0001"))).toBe("client-key-0001");
  });

  it("rejects a missing or short key", () => {
    expect(() => readIdempotencyKey(requestWith(undefined))).toThrowError(/idempotency-key/);
    expect(() => readIdempotencyKey(requestWith("short"))).toThrowError(/idempotency-key/);
  });
});
