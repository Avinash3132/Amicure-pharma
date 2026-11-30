import mongoose from "mongoose";
import { Order, V1_ORDER_STATES, type IOrder, type V1OrderState } from "./model";
import { Medicine } from "../medicines/model";
import { Inventory } from "../inventory/model";
import { Pharmacy } from "../pharmacies/model";
import { User } from "../users/model";
import { inventoryService } from "../inventory/service";
import { refundOrderIfCaptured, PaymentService } from "../payments/service";
import { logger } from "../../utils/logger";

/**
 * V1 order service (Phase 8/9).
 *
 * Reservation is delegated to `InventoryService.reserveStock` / `releaseStock` — the single
 * atomic reservation primitive — so this path never keeps its own stock counter. The
 * `reservation` array on the order records exactly what was taken, which is what makes a
 * cancel / reject / re-route release the correct quantities.
 */

/** Cash-on-delivery ceiling; per Phase 8 spec an order above this must be paid online. */
export const COD_LIMIT_RUPEES = 5000;
/** Payment hold window for an online order awaiting capture. */
export const PAYMENT_HOLD_MINUTES = 15;

/** Rupee base for an order that will be collected online. Razorpay bills in paise. */
export function toPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

function fail(
  status: number,
  code: string,
  message: string,
  details: unknown = {},
): Error & { status: number; code: string; details: unknown } {
  return Object.assign(new Error(message), { status, code, details });
}

const ORDER_TRANSITIONS: Readonly<Record<V1OrderState, readonly V1OrderState[]>> = {
  PENDING_PRESCRIPTION: ["PENDING_PAYMENT", "PLACED", "REJECTED", "CANCELLED", "EXPIRED"],
  PENDING_PAYMENT: ["PLACED", "CANCELLED", "EXPIRED"],
  PLACED: ["ACCEPTED", "REJECTED", "CANCELLED"],
  ACCEPTED: ["PACKED", "REJECTED", "CANCELLED"],
  PACKED: ["OUT_FOR_DELIVERY"],
  OUT_FOR_DELIVERY: ["DELIVERED"],
  DELIVERED: [],
  REJECTED: [],
  CANCELLED: [],
  EXPIRED: [],
};

export function canTransition(from: V1OrderState, to: V1OrderState): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}

export interface CreateOrderInput {
  userId: string;
  pharmacyId: string;
  items: Array<{ medicineId: string; quantity: number }>;
  address: { line1: string; line2?: string; city: string; state: string; pinCode: string };
  slot: { type: "scheduled" | "2-hour"; windowStart: string; windowEnd: string };
  paymentMethod: "cod" | "razorpay";
  hasRx?: boolean;
  deliverySlotId?: string;
}

export interface OrderActor {
  userId: string;
  role: "customer" | "pharmacy_staff" | "pharmacist" | "admin";
  pharmacyId?: string;
}

export interface OrderDto {
  _id: string;
  status: V1OrderState;
  subtotal: number;
  deliveryFee: number;
  total: number;
  version: number;
  paymentMethod: "cod" | "razorpay";
  paymentStatus: string;
  hasRx: boolean;
  items: Array<{
    medicineId: string;
    name: string;
    quantity: number;
    pricePerUnit: number;
    rxRequired: boolean;
    ddiCovered: boolean;
  }>;
  pharmacyId: { _id: string; name: string; licenceNo: string; pinCode: string } | null;
  address: { line1: string; line2?: string | null; city: string; state: string; pinCode: string };
  slot: { type: "scheduled" | "2-hour"; windowStart: string; windowEnd: string };
  statusHistory: Array<{ status: string; changedAt: string; reason?: string | null }>;
  createdAt: string;
  updatedAt: string;
  customerPhone?: string;
}

export class OrderService {
  /**
   * Validate every line, reserve its stock atomically, then persist the order.
   *
   * Reservation happens before the order document exists, so a partial failure releases the
   * lines already taken. The `reservation` array is persisted so a later cancel can release
   * exactly what was taken, even if the order is re-priced.
   */
  static async createOrder(input: CreateOrderInput): Promise<IOrder> {
    if (!mongoose.isValidObjectId(input.pharmacyId)) {
      throw fail(400, "VALIDATION_ERROR", "A valid pharmacyId is required.");
    }
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw fail(400, "VALIDATION_ERROR", "Cart cannot be empty.");
    }

    const pharmacy = await Pharmacy.findById(input.pharmacyId).select("_id status");
    if (!pharmacy) {
      throw fail(404, "PHARMACY_NOT_FOUND", "The selected pharmacy was not found.");
    }
    if (pharmacy.status !== "active") {
      throw fail(409, "PHARMACY_UNAVAILABLE", "The selected pharmacy is not accepting orders.");
    }

    const reserved: Array<{ medicineId: string; quantity: number }> = [];

    try {
      const items: IOrder["items"] = [];
      let subtotal = 0;

      for (const line of input.items) {
        if (!mongoose.isValidObjectId(line.medicineId)) {
          throw fail(400, "VALIDATION_ERROR", "A valid medicineId is required.");
        }
        if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) {
          throw fail(400, "VALIDATION_ERROR", "Quantity must be a positive whole number.");
        }

        const medicine = await Medicine.findById(line.medicineId).select(
          "_id name status rxRequired ddiCovered sellingPrice",
        );
        if (!medicine) {
          throw fail(404, "MEDICINE_NOT_FOUND", `Medicine not found: ${line.medicineId}`);
        }
        if (medicine.status !== "active") {
          throw fail(409, "MEDICINE_RETIRED", `Medicine is not active: ${medicine.name}`);
        }

        const inventory = await Inventory.findOne({
          pharmacyId: input.pharmacyId,
          medicineId: line.medicineId,
        }).select("price");
        if (!inventory) {
          throw fail(
            409,
            "OUT_OF_STOCK",
            `${medicine.name} is not stocked by this pharmacy.`,
          );
        }

        const reservation = await inventoryService.reserveStock(
          input.pharmacyId,
          line.medicineId,
          line.quantity,
        );
        if (!reservation) {
          throw fail(
            409,
            "OUT_OF_STOCK",
            `Only limited stock of ${medicine.name} is available.`,
          );
        }
        reserved.push({ medicineId: line.medicineId, quantity: line.quantity });

        const pricePerUnit = inventory.price;
        items.push({
          medicineId: medicine._id,
          name: medicine.name,
          quantity: line.quantity,
          pricePerUnit,
          rxRequired: Boolean(medicine.rxRequired),
          ddiCovered: Boolean(medicine.ddiCovered),
        });
        subtotal += pricePerUnit * line.quantity;
      }

      // Round to paise precision so floating point noise never leaks into a stored total.
      subtotal = Math.round(subtotal * 100) / 100;
      // Delivery-fee policy is Guide-sourced (blocker B1) and is not invented: it is zero here.
      const deliveryFee = 0;
      const total = Math.round((subtotal + deliveryFee) * 100) / 100;

      if (input.paymentMethod === "cod" && total > COD_LIMIT_RUPEES) {
        throw fail(
          400,
          "COD_LIMIT_EXCEEDED",
          `Cash on delivery is only available up to ₹${COD_LIMIT_RUPEES}. Please pay online.`,
        );
      }

      // The Rx gate is a regulatory control (V1-403 / V1-505), so it is derived from the
      // catalogue, not trusted from the client: a cart containing a Schedule H line always
      // starts at the prescription gate even if the client omits `hasRx`. A client can add the
      // gate, never remove it.
      const hasRx = Boolean(input.hasRx) || items.some((item) => item.rxRequired);
      const status: V1OrderState = hasRx
        ? "PENDING_PRESCRIPTION"
        : input.paymentMethod === "razorpay"
          ? "PENDING_PAYMENT"
          : "PLACED";
      const paymentStatus: IOrder["paymentStatus"] = hasRx
        ? "NONE"
        : input.paymentMethod === "razorpay"
          ? "PENDING"
          : "COD_PENDING";

      const now = new Date();
      const order = await Order.create({
        userId: input.userId,
        pharmacyId: input.pharmacyId,
        items,
        subtotal,
        deliveryFee,
        total,
        status,
        paymentMethod: input.paymentMethod,
        paymentStatus,
        hasRx,
        version: 1,
        statusHistory: [{ status, changedAt: now, changedBy: input.userId, reason: null }],
        reservation: reserved,
        slot: input.slot,
        address: input.address,
        deliverySlotId: input.deliverySlotId ?? null,
        holdExpiresAt:
          status === "PENDING_PAYMENT"
            ? new Date(now.getTime() + PAYMENT_HOLD_MINUTES * 60 * 1000)
            : null,
      });

      // Give the ledger a row for every order, so the admin console and reconciliation see one
      // payment record per order from the moment it exists — including a COD order.
      await PaymentService.ensurePaymentRecordForOrder(order);

      return order;
    } catch (error) {
      // Release everything this attempt took, newest first, so a failed order reserves nothing.
      await this.releaseReservations(input.pharmacyId, reserved);
      throw error;
    }
  }

  /** Best-effort release used on failure and cancellation; never throws. */
  static async releaseReservations(
    pharmacyId: string,
    reservation: Array<{ medicineId: mongoose.Types.ObjectId | string; quantity: number }>,
  ): Promise<void> {
    for (const line of reservation) {
      try {
        await inventoryService.releaseStock(
          pharmacyId,
          line.medicineId.toString(),
          line.quantity,
        );
      } catch (error) {
        logger.error(
          { err: error, medicineId: line.medicineId.toString(), quantity: line.quantity },
          "Failed to release stock reservation",
        );
      }
    }
  }

  /**
   * Best-effort commit used on packing; never throws.
   *
   * Packing dispenses the medicine, so the reservation becomes a sale: `commitStock` moves the
   * units off the shelf. The order keeps its `reservation` record for the audit trail, so the
   * counters and the ledger stay reconcilable.
   */
  static async commitReservations(
    pharmacyId: string,
    reservation: Array<{ medicineId: mongoose.Types.ObjectId | string; quantity: number }>,
  ): Promise<void> {
    for (const line of reservation) {
      try {
        await inventoryService.commitStock(
          pharmacyId,
          line.medicineId.toString(),
          line.quantity,
        );
      } catch (error) {
        logger.error(
          { err: error, medicineId: line.medicineId.toString(), quantity: line.quantity },
          "Failed to commit stock reservation",
        );
      }
    }
  }

  /**
   * Expire online orders whose payment hold has lapsed, releasing the stock they reserved
   * (Phase 7 / V1-605).
   *
   * The hold is enforced lazily at capture time too — `PaymentService` refuses a confirm after
   * `holdExpiresAt` — but nothing else returns the reserved units to the shelf, so an abandoned
   * online order would hold stock indefinitely. This is that release.
   *
   * Concurrency safety comes from the conditional update: the state change is gated on the order
   * still being `PENDING_PAYMENT` *and* still due, so of two racing sweeps exactly one wins and
   * releases. The loser matches no document and skips the release.
   */
  static async expireHolds(now: Date = new Date()): Promise<number> {
    const due = await Order.find({
      status: "PENDING_PAYMENT",
      holdExpiresAt: { $ne: null, $lte: now },
    }).select("_id");

    let expired = 0;
    for (const candidate of due) {
      const updated = await Order.findOneAndUpdate(
        {
          _id: candidate._id,
          status: "PENDING_PAYMENT",
          holdExpiresAt: { $ne: null, $lte: now },
        },
        {
          $set: { status: "EXPIRED", holdExpiresAt: null, cancelReason: "payment_hold_expired" },
          $inc: { version: 1 },
          $push: {
            statusHistory: {
              status: "EXPIRED",
              changedAt: now,
              changedBy: null,
              reason: "payment_hold_expired",
            },
          },
        },
        { new: true },
      );
      // Null means another sweep already transitioned this order; it owns the release.
      if (!updated) continue;

      await this.releaseReservations(updated.pharmacyId.toString(), updated.reservation);
      expired += 1;
    }

    return expired;
  }

  /** Role-scoped list: a customer sees their own, staff see their pharmacy, admin sees all. */
  static async listOrders(
    actor: OrderActor,
    options: { status?: string; limit?: number } = {},
  ): Promise<IOrder[]> {
    const filter: Record<string, unknown> = {};
    if (actor.role === "customer") {
      filter.userId = actor.userId;
    } else if (actor.role !== "admin") {
      if (!actor.pharmacyId) return [];
      filter.pharmacyId = actor.pharmacyId;
    }
    if (options.status) filter.status = options.status;

    const query = Order.find(filter).sort({ createdAt: -1 });
    if (options.limit && options.limit > 0) query.limit(Math.min(options.limit, 200));
    return query;
  }

  static async getOrderById(orderId: string): Promise<IOrder | null> {
    if (!mongoose.isValidObjectId(orderId)) return null;
    return Order.findById(orderId);
  }

  /** Owner (or admin) scoped read used by the customer order detail path. */
  static async getOrderForActor(orderId: string, actor: OrderActor): Promise<IOrder | null> {
    const order = await this.getOrderById(orderId);
    if (!order) return null;
    if (actor.role === "admin") return order;
    if (actor.role === "customer") {
      return order.userId.toString() === actor.userId ? order : null;
    }
    return actor.pharmacyId && order.pharmacyId.toString() === actor.pharmacyId ? order : null;
  }

  /**
   * Cancel an order: release stock and refund a captured online payment. Terminal states are
   * refused so a cancel cannot silently undo a delivered order.
   */
  static async cancelOrder(
    orderId: string,
    actor: OrderActor,
    reason: string | undefined,
  ): Promise<IOrder> {
    const order = await this.getOrderForActor(orderId, actor);
    if (!order) throw fail(404, "ORDER_NOT_FOUND", "Order not found.");
    if (!canTransition(order.status, "CANCELLED")) {
      throw fail(
        409,
        "STATE_TRANSITION_INVALID",
        `An order in ${order.status} cannot be cancelled.`,
      );
    }

    await this.releaseReservations(order.pharmacyId.toString(), order.reservation);

    order.status = "CANCELLED";
    order.cancelReason = reason ?? null;
    order.version += 1;
    order.statusHistory.push({
      status: "CANCELLED",
      changedAt: new Date(),
      changedBy: actor.userId,
      reason: reason ?? null,
    });
    await order.save();

    // A captured online payment is refunded through the payments module (single provider path).
    await refundOrderIfCaptured(order, reason ?? "order_cancelled", actor.userId);

    return order;
  }

  /**
   * Pharmacy console lifecycle transition with optimistic locking.
   *
   * The supplied `version` is the one the staff member saw; a mismatch means someone else
   * already acted, so the transition is refused rather than applied twice.
   */
  static async applyConsoleTransition(
    orderId: string,
    actor: OrderActor,
    action: "accept" | "reject" | "pack" | "dispatch" | "deliver",
    payload: { version?: number; reason?: string; codCollected?: boolean } = {},
  ): Promise<IOrder> {
    const order = await this.getOrderForActor(orderId, actor);
    if (!order) throw fail(404, "ORDER_NOT_FOUND", "Order not found.");
    if (actor.role !== "admin" && actor.role === "customer") {
      throw fail(403, "FORBIDDEN", "Customers cannot run console actions.");
    }

    if (payload.version !== undefined && payload.version !== order.version) {
      throw fail(
        409,
        "ORDER_VERSION_CONFLICT",
        "This order was updated by another team member. Refresh the queue and retry.",
      );
    }

    const next: V1OrderState =
      action === "accept"
        ? "ACCEPTED"
        : action === "reject"
          ? "REJECTED"
          : action === "pack"
            ? "PACKED"
            : action === "dispatch"
              ? "OUT_FOR_DELIVERY"
              : "DELIVERED";

    if (!canTransition(order.status, next)) {
      throw fail(
        409,
        "STATE_TRANSITION_INVALID",
        `An order in ${order.status} cannot move to ${next}.`,
      );
    }

    const now = new Date();
    if (next === "REJECTED") {
      await this.releaseReservations(order.pharmacyId.toString(), order.reservation);
    }
    if (next === "PACKED") {
      // Packing dispenses the medicine: the reservation becomes a sale (FR-INV-04).
      await this.commitReservations(order.pharmacyId.toString(), order.reservation);
    }
    if (next === "DELIVERED" && order.paymentMethod === "cod" && payload.codCollected) {
      order.paymentStatus = "COD_COLLECTED";
    }

    order.status = next;
    order.version += 1;
    order.statusHistory.push({
      status: next,
      changedAt: now,
      changedBy: actor.userId,
      reason: payload.reason ?? null,
    });
    await order.save();

    if (next === "REJECTED") {
      await refundOrderIfCaptured(order, payload.reason ?? "order_rejected", actor.userId);
    }
    if (next === "DELIVERED" && order.paymentStatus === "COD_COLLECTED") {
      // Mirror the cash collection onto the payment ledger.
      await PaymentService.markCodCollected(order._id.toString());
    }

    return order;
  }

  /**
   * Candidate pharmacies in the customer's zone that can satisfy the order's lines in full.
   *
   * Ranking is full-stock-match first, then lowest recalculated total. No distance or ETA is
   * fabricated: the maps provider is unbound (blocker B3), so the delivery window is echoed
   * from the order's own slot.
   */
  static async rerouteOptions(orderId: string, actor: OrderActor): Promise<{
    order: IOrder;
    currentPharmacy: { _id: string; name: string; licenceNo: string } | null;
    options: Array<{
      pharmacyId: string;
      pharmacyName: string;
      licenceNo: string;
      pinCode: string;
      fullStockMatch: boolean;
      availableItemsCount: number;
      totalItemsCount: number;
      recalculatedTotal: number;
      priceDifference: number;
      estimatedDeliveryWindow: string;
    }>;
  }> {
    const order = await this.getOrderForActor(orderId, actor);
    if (!order) throw fail(404, "ORDER_NOT_FOUND", "Order not found.");

    const current = await Pharmacy.findById(order.pharmacyId).select(
      "_id name licenseNumber",
    );
    const currentPharmacy = current
      ? { _id: current._id.toString(), name: current.name, licenceNo: current.licenseNumber }
      : null;

    const candidates = await Pharmacy.find({
      _id: { $ne: order.pharmacyId },
      status: "active",
    })
      .select("_id name licenseNumber address")
      .limit(50);

    const totalItemsCount = order.items.length;
    const options = [];

    for (const pharmacy of candidates) {
      let recalculatedTotal = 0;
      let availableItemsCount = 0;

      for (const item of order.items) {
        const inventory = await Inventory.findOne({
          pharmacyId: pharmacy._id,
          medicineId: item.medicineId,
        }).select("price stockQuantity reservedQuantity status");
        const available =
          inventory && inventory.status !== "discontinued"
            ? inventory.stockQuantity - inventory.reservedQuantity
            : 0;
        if (inventory && available >= item.quantity) {
          availableItemsCount += 1;
          recalculatedTotal += inventory.price * item.quantity;
        }
      }

      recalculatedTotal = Math.round(recalculatedTotal * 100) / 100;
      options.push({
        pharmacyId: pharmacy._id.toString(),
        pharmacyName: pharmacy.name,
        licenceNo: pharmacy.licenseNumber,
        pinCode: pharmacy.address.zipCode,
        fullStockMatch: availableItemsCount === totalItemsCount,
        availableItemsCount,
        totalItemsCount,
        recalculatedTotal,
        priceDifference: Math.round((recalculatedTotal - order.total) * 100) / 100,
        estimatedDeliveryWindow: `${order.slot.windowStart} – ${order.slot.windowEnd}`,
      });
    }

    options.sort((a, b) => {
      if (a.fullStockMatch !== b.fullStockMatch) return a.fullStockMatch ? -1 : 1;
      return a.recalculatedTotal - b.recalculatedTotal;
    });

    return { order, currentPharmacy, options };
  }

  /**
   * Move the order to a different pharmacy under an optimistic lock: release the old
   * reservation, reserve at the target, re-price, and record the RE_ROUTED transition.
   */
  static async reroute(
    orderId: string,
    actor: OrderActor,
    input: { targetPharmacyId: string; version: number },
  ): Promise<IOrder> {
    const order = await this.getOrderForActor(orderId, actor);
    if (!order) throw fail(404, "ORDER_NOT_FOUND", "Order not found.");
    if (order.version !== input.version) {
      throw fail(
        409,
        "ORDER_VERSION_CONFLICT",
        "This order changed since you opened it. Reload before re-routing.",
      );
    }
    if (!mongoose.isValidObjectId(input.targetPharmacyId)) {
      throw fail(400, "VALIDATION_ERROR", "A valid targetPharmacyId is required.");
    }
    if (input.targetPharmacyId === order.pharmacyId.toString()) {
      throw fail(409, "INVALID_REROUTE", "The order is already assigned to this pharmacy.");
    }

    const target = await Pharmacy.findById(input.targetPharmacyId).select("_id status");
    if (!target) throw fail(404, "PHARMACY_NOT_FOUND", "The target pharmacy was not found.");
    if (target.status !== "active") {
      throw fail(409, "PHARMACY_UNAVAILABLE", "The target pharmacy is not accepting orders.");
    }

    // Reserve at the target first; only release the old reservation once every line fits.
    const reserved: Array<{ medicineId: string; quantity: number }> = [];
    let newSubtotal = 0;
    const newItems: IOrder["items"] = [];

    try {
      for (const item of order.items) {
        const inventory = await Inventory.findOne({
          pharmacyId: input.targetPharmacyId,
          medicineId: item.medicineId,
        }).select("price");
        if (!inventory) {
          throw fail(409, "OUT_OF_STOCK", `${item.name} is not stocked by the target pharmacy.`);
        }
        const reservation = await inventoryService.reserveStock(
          input.targetPharmacyId,
          item.medicineId.toString(),
          item.quantity,
        );
        if (!reservation) {
          throw fail(409, "OUT_OF_STOCK", `${item.name} is out of stock at the target pharmacy.`);
        }
        reserved.push({ medicineId: item.medicineId.toString(), quantity: item.quantity });
        newItems.push({
          medicineId: item.medicineId,
          name: item.name,
          quantity: item.quantity,
          pricePerUnit: inventory.price,
          rxRequired: item.rxRequired,
          ddiCovered: item.ddiCovered,
        });
        newSubtotal += inventory.price * item.quantity;
      }
    } catch (error) {
      await this.releaseReservations(input.targetPharmacyId, reserved);
      throw error;
    }

    // Target is secured: release the previous pharmacy's reservation and commit the move.
    await this.releaseReservations(order.pharmacyId.toString(), order.reservation);

    newSubtotal = Math.round(newSubtotal * 100) / 100;
    order.items = newItems;
    order.pharmacyId = new mongoose.Types.ObjectId(input.targetPharmacyId);
    order.subtotal = newSubtotal;
    order.total = Math.round((newSubtotal + order.deliveryFee) * 100) / 100;
    order.reservation = reserved.map((line) => ({
      medicineId: new mongoose.Types.ObjectId(line.medicineId),
      quantity: line.quantity,
    }));
    order.version += 1;
    order.statusHistory.push({
      status: order.status,
      changedAt: new Date(),
      changedBy: actor.userId,
      reason: "RE_ROUTED",
    });
    await order.save();

    // Online payment must be re-authorized against the new amount; flag it as an exception.
    if (order.paymentMethod === "razorpay" && order.paymentStatus === "CAPTURED") {
      order.exceptions = Array.from(new Set([...order.exceptions, "payment_mismatch"]));
      order.exceptionDetails =
        "Order re-routed after capture; re-authorise or refund the difference.";
      await order.save();
    }

    return order;
  }

  /** Project an order for the customer / pharmacy console surfaces. */
  static async toOrderDto(order: IOrder): Promise<OrderDto> {
    const pharmacy = await Pharmacy.findById(order.pharmacyId).select(
      "_id name licenseNumber address",
    );
    const user = await User.findById(order.userId).select("phone");

    return {
      _id: order._id.toString(),
      status: order.status,
      subtotal: order.subtotal,
      deliveryFee: order.deliveryFee,
      total: order.total,
      version: order.version,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      hasRx: order.hasRx,
      items: order.items.map((item) => ({
        medicineId: item.medicineId.toString(),
        name: item.name,
        quantity: item.quantity,
        pricePerUnit: item.pricePerUnit,
        rxRequired: item.rxRequired,
        ddiCovered: item.ddiCovered,
      })),
      pharmacyId: pharmacy
        ? {
            _id: pharmacy._id.toString(),
            name: pharmacy.name,
            licenceNo: pharmacy.licenseNumber,
            pinCode: pharmacy.address.zipCode,
          }
        : null,
      address: {
        line1: order.address.line1,
        line2: order.address.line2 ?? null,
        city: order.address.city,
        state: order.address.state,
        pinCode: order.address.pinCode,
      },
      slot: order.slot,
      statusHistory: order.statusHistory.map((entry) => ({
        status: entry.status,
        changedAt: entry.changedAt.toISOString(),
        reason: entry.reason ?? null,
      })),
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
      ...(user ? { customerPhone: user.phone } : {}),
    };
  }

  static isKnownState(value: string): value is V1OrderState {
    return (V1_ORDER_STATES as readonly string[]).includes(value);
  }
}
