/**
 * V2-C-05: order realtime wiring.
 *
 * Two properties, both owned here rather than by the transport:
 *  - the order-room predicate is owner-only for the customer portal and denies every other portal
 *    without consulting the order service;
 *  - a committed document becomes an envelope, and a transport failure never breaks the caller.
 */

import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const transport = vi.hoisted(() => ({
  emitToPortal: vi.fn(),
  setOrderAccessPredicate: vi.fn(),
}));
const dto = vi.hoisted(() => ({ loadOwnedOrder: vi.fn(), toOrderSummaryDto: vi.fn() }));

vi.mock("../../../realtime/server", () => ({
  buildRealtimeEnvelope: (input: { event: string; seq: number; data: unknown; orderId?: string }) => ({
    event: input.event,
    seq: input.seq,
    ts: "2026-01-01T00:00:00.000Z",
    ...(input.orderId ? { orderId: input.orderId } : {}),
    data: input.data,
  }),
  emitToPortal: transport.emitToPortal,
  orderRoom: (orderId: string) => `order:${orderId}`,
  setOrderAccessPredicate: transport.setOrderAccessPredicate,
}));

vi.mock("./dto", () => ({
  loadOwnedOrder: dto.loadOwnedOrder,
  toOrderSummaryDto: dto.toOrderSummaryDto,
}));

vi.mock("../../../utils/logger", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import { PortalError } from "@amicure/shared";
import {
  emitOrderStateChanged,
  emitOrderUpdated,
  emitPaymentUpdated,
  registerOrderRealtimeAccess,
} from "./realtime";

const CUSTOMER_ID = "64b7f1c2a1d3e4f5a6b7c8d9";
const OTHER_CUSTOMER_ID = "64b7f1c2a1d3e4f5a6b7c8da";
const ORDER_ID = "64b7f1c2a1d3e4f5a6b7c8e1";

function orderDoc(): never {
  return {
    _id: new mongoose.Types.ObjectId(ORDER_ID),
    version: 3,
    state: "OUT_FOR_DELIVERY",
  } as never;
}

const CUSTOMER = { userId: CUSTOMER_ID, portal: "customer", role: "customer", sessionId: "s" };
const RIDER = { userId: "64b7f1c2a1d3e4f5a6b7c8ff", portal: "rider", role: "rider", sessionId: "s" };

type Predicate = (
  identity: { userId: string; portal: string; role: string; sessionId: string },
  orderId: string,
) => Promise<boolean>;

beforeEach(() => {
  vi.resetAllMocks();
});

describe("registerOrderRealtimeAccess", () => {
  it("binds an owner-only predicate and denies other portals without a lookup", async () => {
    registerOrderRealtimeAccess();
    const predicate = transport.setOrderAccessPredicate.mock.calls[0][0] as Predicate;

    dto.loadOwnedOrder.mockResolvedValue({});
    await expect(predicate(CUSTOMER, ORDER_ID)).resolves.toBe(true);

    dto.loadOwnedOrder.mockRejectedValue(new PortalError("NOT_FOUND", "This order was not found."));
    await expect(
      predicate({ ...CUSTOMER, userId: OTHER_CUSTOMER_ID }, ORDER_ID),
    ).resolves.toBe(false);

    dto.loadOwnedOrder.mockClear();
    await expect(predicate(RIDER, ORDER_ID)).resolves.toBe(false);
    expect(dto.loadOwnedOrder).not.toHaveBeenCalled();
  });
});

describe("order emits", () => {
  it("emits the state change and the minimized order on the order room", () => {
    dto.toOrderSummaryDto.mockReturnValue({ id: ORDER_ID, version: 3 });

    emitOrderStateChanged(orderDoc());
    expect(transport.emitToPortal).toHaveBeenCalledWith(
      "customer",
      `order:${ORDER_ID}`,
      expect.objectContaining({
        event: "v2:order.state_changed",
        seq: 3,
        data: { orderId: ORDER_ID, state: "OUT_FOR_DELIVERY", version: 3 },
      }),
    );

    emitOrderUpdated(orderDoc());
    expect(transport.emitToPortal).toHaveBeenCalledWith(
      "customer",
      `order:${ORDER_ID}`,
      expect.objectContaining({ event: "v2:order.updated", seq: 3 }),
    );
  });

  it("emits the payment status using the order version as its sequence", () => {
    emitPaymentUpdated(orderDoc(), {
      orderId: ORDER_ID,
      method: "razorpay",
      state: "CAPTURED",
      capturedPaise: 4500,
      refundedPaise: 0,
      confirming: false,
    });

    expect(transport.emitToPortal).toHaveBeenCalledWith(
      "customer",
      `order:${ORDER_ID}`,
      expect.objectContaining({ event: "v2:payment.updated", seq: 3 }),
    );
  });

  it("never lets a transport failure break the caller", () => {
    transport.emitToPortal.mockImplementation(() => {
      throw new Error("socket down");
    });

    expect(() => emitOrderStateChanged(orderDoc())).not.toThrow();
  });
});
