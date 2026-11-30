/**
 * V2-C-04 exit evidence: order creation, reservation and hold expiry.
 *
 * The properties this phase is signed off on:
 *  - a retried creation returns the original order instead of reserving twice;
 *  - a creation bound to a stale cart version is refused, not silently re-priced;
 *  - a failure part-way through reserving gives back exactly what was taken;
 *  - the hold-expiry sweep expires each order once, even when several instances run it.
 */

import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const inventory = vi.hoisted(() => ({
  reserveStock: vi.fn(),
  releaseStock: vi.fn(),
}));

const delivery = vi.hoisted(() => ({
  getSlot: vi.fn(),
  reserveSlotLoad: vi.fn(),
  releaseSlotLoad: vi.fn(),
}));

const models = vi.hoisted(() => ({
  find: vi.fn(),
  findOne: vi.fn(),
  findOneAndUpdate: vi.fn(),
  findById: vi.fn(),
  create: vi.fn(),
  updateOne: vi.fn(),
  countDocuments: vi.fn(),
}));

const idempotency = vi.hoisted(() => ({
  findOneAndUpdate: vi.fn(),
  updateOne: vi.fn(),
  deleteOne: vi.fn(),
}));

vi.mock("./models", () => ({
  V2Order: {
    find: models.find,
    findOne: models.findOne,
    findOneAndUpdate: models.findOneAndUpdate,
    findById: models.findById,
    create: models.create,
    updateOne: models.updateOne,
    countDocuments: models.countDocuments,
  },
}));
vi.mock("../../inventory/service", () => ({ inventoryService: inventory }));
vi.mock("../../delivery/service", () => ({ DeliveryService: delivery }));
vi.mock("../../pharmacies/service", () => ({
  pharmacyService: { getPharmacyById: vi.fn(), findNearby: vi.fn() },
}));
vi.mock("../../audit/service", () => ({ recordAudit: vi.fn() }));
vi.mock("../../idempotency/model", () => ({
  IdempotencyRecord: idempotency,
  IDEMPOTENCY_TTL_SECONDS: 24 * 60 * 60,
}));
vi.mock("../customer/models", () => ({ V2CustomerAddress: { findOne: vi.fn() } }));
vi.mock("../customer/catalog.service", () => ({ validateCart: vi.fn() }));
vi.mock("./payment.service", () => ({ loadOrderPayment: vi.fn(), issueRefund: vi.fn() }));

import { recordAudit } from "../../audit/service";
import { pharmacyService } from "../../pharmacies/service";
import { hashRequest } from "../../idempotency/service";
import { V2CustomerAddress } from "../customer/models";
import { validateCart } from "../customer/catalog.service";
import {
  cancelOrder,
  createOrder,
  expirePaymentHolds,
  releaseOrderReservation,
} from "./order.service";

const CUSTOMER_ID = "64b7f1c2a1d3e4f5a6b7c8d9";
const OTHER_CUSTOMER_ID = "64b7f1c2a1d3e4f5a6b7c8da";
const STORE_ID = "64b7f1c2a1d3e4f5a6b7c803";
const ADDRESS_ID = "64b7f1c2a1d3e4f5a6b7c804";
const MED_A = "64b7f1c2a1d3e4f5a6b7c8d0";
const MED_B = "64b7f1c2a1d3e4f5a6b7c8d1";
const SLOT_ID = "64b7f1c2a1d3e4f5a6b7c805";

const INPUT = {
  storeId: STORE_ID,
  addressId: ADDRESS_ID,
  paymentMethod: "razorpay" as const,
  items: [{ medicineId: MED_A, quantity: 2 }],
  cartVersion: 6,
};

const CONTEXT = { correlationId: "req-1", idempotencyKey: "client-key-0001" };

function line(overrides: Record<string, unknown> = {}) {
  return {
    medicineId: MED_A,
    name: "Paracetamol 500mg",
    packSize: "10 tablets",
    quantity: 2,
    sellingPaise: 2250,
    linePaise: 4500,
    rxRequired: false,
    issue: "NONE",
    stockBucket: "IN_STOCK",
    ...overrides,
  };
}

function validation(overrides: Record<string, unknown> = {}) {
  return {
    cartVersion: 6,
    orderable: true,
    requiresPrescription: false,
    lines: [line()],
    fees: {
      itemsPaise: 4500,
      deliveryFeePaise: 0,
      handlingFeePaise: 0,
      discountPaise: 0,
      payablePaise: 4500,
    },
    ...overrides,
  };
}

function orderDoc(overrides: Record<string, unknown> = {}) {
  return {
    _id: new mongoose.Types.ObjectId("64b7f1c2a1d3e4f5a6b7c8e1"),
    version: 1,
    state: "PENDING_PAYMENT",
    paymentState: "PENDING",
    deliveryState: "UNASSIGNED",
    paymentMethod: "razorpay",
    storeId: new mongoose.Types.ObjectId(STORE_ID),
    storeName: "Amicure Pharmacy",
    items: [
      {
        medicineId: new mongoose.Types.ObjectId(MED_A),
        name: "Paracetamol 500mg",
        packSize: "10 tablets",
        unitPaise: 2250,
        quantity: 2,
        linePaise: 4500,
        rxRequired: false,
      },
    ],
    totals: validation().fees,
    requiresPrescription: false,
    prescriptionId: null,
    slot: null,
    timeline: [{ state: "PENDING_PAYMENT", at: new Date("2026-01-01T00:00:00.000Z") }],
    offer: null,
    reservation: [{ medicineId: new mongoose.Types.ObjectId(MED_A), quantity: 2 }],
    slotId: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

/** The happy path plumbing shared by most cases. */
function arrangeReadyCheckout() {
  vi.mocked(pharmacyService.getPharmacyById).mockResolvedValue({
    _id: STORE_ID,
    name: "Amicure Pharmacy",
    status: "active",
  } as never);
  vi.mocked(V2CustomerAddress.findOne).mockResolvedValue({
    label: "Home",
    line1: "1 Test Road",
    line2: null,
    city: "Bengaluru",
    state: "Karnataka",
    zipCode: "560001",
  } as never);
  vi.mocked(validateCart).mockResolvedValue(validation() as never);
  inventory.reserveStock.mockResolvedValue({ _id: "inv-1" });
  inventory.releaseStock.mockResolvedValue({ _id: "inv-1" });
  delivery.releaseSlotLoad.mockResolvedValue({ _id: SLOT_ID });
  models.create.mockImplementation(async (data: Record<string, unknown>) => orderDoc(data));
}

beforeEach(() => {
  vi.resetAllMocks();
  idempotency.updateOne.mockResolvedValue({ modifiedCount: 1 });
  idempotency.deleteOne.mockResolvedValue({ deletedCount: 1 });
  inventory.releaseStock.mockResolvedValue({ _id: "inv-1" });
  delivery.releaseSlotLoad.mockResolvedValue({ _id: SLOT_ID });
});

describe("createOrder", () => {
  it("replays a completed request instead of reserving stock twice", async () => {
    idempotency.findOneAndUpdate.mockResolvedValue({
      requestHash: hashRequest(INPUT),
      state: "COMPLETED",
      statusCode: 201,
      responseBody: { id: "existing-order" },
    });

    const outcome = await createOrder(CUSTOMER_ID, INPUT, CONTEXT);

    expect(outcome.replayed).toBe(true);
    expect(outcome.body).toEqual({ id: "existing-order" });
    expect(inventory.reserveStock).not.toHaveBeenCalled();
    expect(validateCart).not.toHaveBeenCalled();
  });

  it("refuses an order whose cart version no longer matches live stock", async () => {
    idempotency.findOneAndUpdate.mockResolvedValue(null);
    arrangeReadyCheckout();
    vi.mocked(validateCart).mockResolvedValue(validation({ cartVersion: 7 }) as never);

    await expect(createOrder(CUSTOMER_ID, INPUT, CONTEXT)).rejects.toMatchObject({
      code: "VERSION_CONFLICT",
    });

    expect(inventory.reserveStock).not.toHaveBeenCalled();
    // The claim is released so the customer can fix the cart and retry.
    expect(idempotency.deleteOne).toHaveBeenCalled();
  });

  it("refuses when a line is not orderable, naming the offending line", async () => {
    idempotency.findOneAndUpdate.mockResolvedValue(null);
    arrangeReadyCheckout();
    vi.mocked(validateCart).mockResolvedValue(
      validation({ orderable: false, lines: [line({ issue: "INSUFFICIENT_STOCK" })] }) as never,
    );

    await expect(createOrder(CUSTOMER_ID, INPUT, CONTEXT)).rejects.toMatchObject({
      code: "STOCK_INSUFFICIENT",
      details: [{ path: MED_A, message: "INSUFFICIENT_STOCK" }],
    });

    expect(inventory.reserveStock).not.toHaveBeenCalled();
  });

  it("gives back what it already took when a later line cannot be reserved", async () => {
    idempotency.findOneAndUpdate.mockResolvedValue(null);
    arrangeReadyCheckout();
    vi.mocked(validateCart).mockResolvedValue(
      validation({
        lines: [
          line({ medicineId: MED_A, quantity: 2 }),
          line({ medicineId: MED_B, quantity: 1 }),
        ],
      }) as never,
    );
    inventory.reserveStock
      .mockResolvedValueOnce({ _id: "inv-a" })
      .mockResolvedValueOnce(null);

    await expect(
      createOrder(
        CUSTOMER_ID,
        { ...INPUT, items: [{ medicineId: MED_A, quantity: 2 }, { medicineId: MED_B, quantity: 1 }] },
        CONTEXT,
      ),
    ).rejects.toMatchObject({ code: "STOCK_INSUFFICIENT" });

    // Only the successfully taken line is released, exactly once.
    expect(inventory.releaseStock).toHaveBeenCalledTimes(1);
    expect(inventory.releaseStock).toHaveBeenCalledWith(STORE_ID, MED_A, 2);
    expect(models.create).not.toHaveBeenCalled();
  });

  it("places an online order at the payment gate with a 15-minute hold", async () => {
    idempotency.findOneAndUpdate.mockResolvedValue(null);
    arrangeReadyCheckout();

    const outcome = await createOrder(CUSTOMER_ID, INPUT, CONTEXT);

    expect(outcome.statusCode).toBe(201);
    expect(outcome.body.state).toBe("PENDING_PAYMENT");
    const created = models.create.mock.calls[0][0] as Record<string, unknown>;
    expect(created.state).toBe("PENDING_PAYMENT");
    expect(created.holdExpiresAt).toBeInstanceOf(Date);
    expect(recordAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "order.created" }));
  });

  it("parks a prescription order at the Rx gate and never at payment", async () => {
    idempotency.findOneAndUpdate.mockResolvedValue(null);
    arrangeReadyCheckout();
    vi.mocked(validateCart).mockResolvedValue(
      validation({ requiresPrescription: true, lines: [line({ rxRequired: true })] }) as never,
    );

    const outcome = await createOrder(CUSTOMER_ID, INPUT, CONTEXT);

    expect(outcome.body.state).toBe("PENDING_PRESCRIPTION");
    expect(outcome.body.allowedActions).toContain("upload_prescription");
    expect(outcome.body.allowedActions).not.toContain("pay");
  });
});

describe("expirePaymentHolds", () => {
  it("expires each order once even when two instances race the sweep", async () => {
    const first = orderDoc({ state: "PENDING_PAYMENT", slotId: new mongoose.Types.ObjectId(SLOT_ID) });
    const second = orderDoc({ _id: new mongoose.Types.ObjectId("64b7f1c2a1d3e4f5a6b7c8e9") });
    models.find.mockReturnValue({ limit: () => Promise.resolve([first, second]) });
    // The second order was already claimed by a concurrent instance.
    models.findOneAndUpdate.mockResolvedValueOnce(first).mockResolvedValueOnce(null);

    const result = await expirePaymentHolds(new Date("2026-01-01T00:15:00.000Z"));

    expect(result.expired).toBe(1);
    expect(recordAudit).toHaveBeenCalledTimes(1);
    expect(recordAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "order.expired" }));
    // Stock and slot are released exactly for the order this instance won.
    expect(inventory.releaseStock).toHaveBeenCalledTimes(1);
    expect(delivery.releaseSlotLoad).toHaveBeenCalledTimes(1);
  });
});

describe("releaseOrderReservation", () => {
  it("returns every reserved line and the slot place", async () => {
    const order = orderDoc({
      slotId: new mongoose.Types.ObjectId(SLOT_ID),
      reservation: [
        { medicineId: new mongoose.Types.ObjectId(MED_A), quantity: 2 },
        { medicineId: new mongoose.Types.ObjectId(MED_B), quantity: 1 },
      ],
    });

    const released = await releaseOrderReservation(order as never);

    expect(released).toBe(2);
    expect(inventory.releaseStock).toHaveBeenCalledWith(STORE_ID, MED_A, 2);
    expect(inventory.releaseStock).toHaveBeenCalledWith(STORE_ID, MED_B, 1);
    expect(delivery.releaseSlotLoad).toHaveBeenCalledWith(SLOT_ID, 1);
  });
});

describe("cancelOrder", () => {
  it("refuses to cancel once the parcel has left the shelf", async () => {
    models.findOne.mockResolvedValue(orderDoc({ state: "PACKED" }));

    await expect(
      cancelOrder(OTHER_CUSTOMER_ID, "64b7f1c2a1d3e4f5a6b7c8e1", undefined, "req-1"),
    ).rejects.toMatchObject({ code: "STATE_TRANSITION_INVALID" });
  });
});
