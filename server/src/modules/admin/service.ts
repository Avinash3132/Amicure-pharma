import mongoose from "mongoose";
import { Order, type IOrder, type V1ExceptionType } from "../orders/model";
import { Payment, type IPayment } from "../payments/model";
import { Pharmacy } from "../pharmacies/model";
import { AuditRecord } from "../audit/model";
import { OrderService } from "../orders/service";
import { PaymentService } from "../payments/service";
import { recordAudit } from "../audit/service";

/**
 * V1 admin console service (Phase 9 / V1-801).
 *
 * Every read here is unscoped by design — an admin sees the whole platform — but every write
 * goes through the order or payment service, so the invariants (reservation release, refund
 * within capture, append-only audit) are enforced in exactly one place.
 *
 * `stuck_order` is *derived*, not stored: an active order whose last lifecycle change is older
 * than the threshold. Storing it would make it stale the moment it is written.
 */

/** An order that has not progressed within this window is operationally stuck. */
export const STUCK_ORDER_MINUTES = 15;

export const ADMIN_RESOLVE_ACTIONS = [
  "manual_refund",
  "order_cancellation",
  "contact_pharmacy",
  "force_retry_webhook",
] as const;
export type AdminResolveAction = (typeof ADMIN_RESOLVE_ACTIONS)[number];

const ACTIVE_STATUSES = [
  "PENDING_PRESCRIPTION",
  "PENDING_PAYMENT",
  "PLACED",
  "ACCEPTED",
  "PACKED",
  "OUT_FOR_DELIVERY",
] as const;

const TERMINAL_STATUSES = ["DELIVERED", "REJECTED", "CANCELLED", "EXPIRED"] as const;

const EXCEPTION_FILTERS = [
  "all",
  "payment_mismatch",
  "stuck_order",
  "rejected_prescription",
  "none",
] as const;
export type ExceptionFilter = (typeof EXCEPTION_FILTERS)[number];

function fail(status: number, code: string, message: string): Error & { status: number; code: string } {
  return Object.assign(new Error(message), { status, code, details: {} });
}

function isStuck(order: Pick<IOrder, "status" | "updatedAt">, now: number): boolean {
  if (!(ACTIVE_STATUSES as readonly string[]).includes(order.status)) return false;
  return now - new Date(order.updatedAt).getTime() > STUCK_ORDER_MINUTES * 60 * 1000;
}

export interface PlatformKpis {
  totalOrders: number;
  activeOrders: number;
  completedOrders: number;
  exceptionsCount: number;
  totalRevenue: number;
  totalPharmacies: number;
  verifiedPharmacies: number;
  pendingPharmacies: number;
  pendingPrescriptions: number;
}

export interface AdminOrderDto {
  _id: string;
  customerId: string;
  pharmacyId: string;
  pharmacyName?: string;
  items: Array<{
    medicineId: string;
    name: string;
    quantity: number;
    pricePerUnit: number;
    rxRequired: boolean;
    ddiCovered: boolean;
  }>;
  subtotal: number;
  deliveryFee: number;
  total: number;
  paymentMethod: "razorpay" | "cod";
  paymentStatus: string;
  status: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  exceptions: string[];
  exceptionDetails?: string;
  payment: {
    _id: string;
    status: string;
    amount: number;
    method: string;
    razorpayPaymentId?: string;
    razorpayOrderId?: string;
  } | null;
  prescription: { _id: string; status: string; reason?: string } | null;
  statusHistory: Array<{ status: string; changedAt: string; changedBy?: string; reason?: string }>;
}

export interface AdminOrdersPage {
  data: AdminOrderDto[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

export class AdminService {
  /** Platform KPIs for the admin dashboard. */
  static async getKpis(): Promise<PlatformKpis> {
    const now = Date.now();
    const stuckCutoff = new Date(now - STUCK_ORDER_MINUTES * 60 * 1000);

    const [
      totalOrders,
      activeOrders,
      completedOrders,
      stuckActive,
      persistedExceptions,
      totalPharmacies,
      verifiedPharmacies,
      pendingPharmacies,
      pendingPrescriptions,
    ] = await Promise.all([
      Order.countDocuments({}),
      Order.countDocuments({ status: { $in: ACTIVE_STATUSES } }),
      Order.countDocuments({ status: "DELIVERED" }),
      Order.countDocuments({
        status: { $in: ACTIVE_STATUSES },
        updatedAt: { $lt: stuckCutoff },
      }),
      Order.countDocuments({ exceptions: { $exists: true, $ne: [] } }),
      Pharmacy.countDocuments({}),
      Pharmacy.countDocuments({ status: "active" }),
      Pharmacy.countDocuments({ status: "pending" }),
      Order.countDocuments({ status: "PENDING_PRESCRIPTION" }),
    ]);

    // Revenue is money actually received: an online capture or a collected COD remittance. An
    // order in PENDING_PAYMENT contributes nothing.
    const revenueRows = await Order.find({
      paymentStatus: { $in: ["CAPTURED", "COD_COLLECTED"] },
    }).select("total");

    const totalRevenue = Math.round(
      revenueRows.reduce((sum, row) => sum + (row.total ?? 0), 0) * 100,
    ) / 100;

    return {
      totalOrders,
      activeOrders,
      completedOrders,
      exceptionsCount: persistedExceptions + stuckActive,
      totalRevenue,
      totalPharmacies,
      verifiedPharmacies,
      pendingPharmacies,
      pendingPrescriptions,
    };
  }

  /** Paginated order list with the admin console's exception filters. */
  static async listOrders(params: {
    exceptionType?: string;
    status?: string;
    pharmacyId?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<AdminOrdersPage> {
    const page = Math.max(1, Math.floor(params.page ?? 1));
    const limit = Math.min(100, Math.max(1, Math.floor(params.limit ?? 20)));
    const now = Date.now();
    const stuckCutoff = new Date(now - STUCK_ORDER_MINUTES * 60 * 1000);

    const filter: Record<string, unknown> = {};
    if (params.status) filter.status = params.status;
    if (params.pharmacyId && mongoose.isValidObjectId(params.pharmacyId)) {
      filter.pharmacyId = new mongoose.Types.ObjectId(params.pharmacyId);
    }
    if (params.search) {
      if (mongoose.isValidObjectId(params.search)) {
        const id = new mongoose.Types.ObjectId(params.search);
        filter.$or = [{ _id: id }, { userId: id }];
      } else {
        // A free-text search that cannot match an id still has to filter something out.
        return { data: [], meta: { total: 0, page, limit, totalPages: 0 } };
      }
    }

    const exceptionType = (params.exceptionType ?? "all") as ExceptionFilter;
    if (exceptionType === "payment_mismatch" || exceptionType === "rejected_prescription") {
      filter.exceptions = exceptionType;
    } else if (exceptionType === "none") {
      filter.exceptions = { $exists: true, $size: 0 };
    }

    if (exceptionType === "stuck_order") {
      filter.status = { $in: ACTIVE_STATUSES };
      filter.updatedAt = { $lt: stuckCutoff };
      if (params.status) filter.status = params.status;
    }

    const [total, orders] = await Promise.all([
      Order.countDocuments(filter),
      Order.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
    ]);

    const data = await Promise.all(orders.map((order) => this.toAdminOrderDto(order, now)));
    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  /** Full inspection detail: the order, its payment, its pharmacy and its audit trail. */
  static async getOrderDetail(orderId: string): Promise<
    | (AdminOrderDto & {
        pharmacy: {
          _id: string;
          name: string;
          licenceNo: string;
          status: string;
          contactNumber: string;
          pinCode: string;
        } | null;
        customerPhone?: string;
        auditTrail: Array<{
          action: string;
          actorId: string | null;
          actorRole: string;
          reason: string | null;
          at: string;
        }>;
      })
    | null
  > {
    if (!mongoose.isValidObjectId(orderId)) return null;
    const order = await Order.findById(orderId);
    if (!order) return null;

    const now = Date.now();
    const [dto, pharmacy, auditRows] = await Promise.all([
      this.toAdminOrderDto(order, now),
      Pharmacy.findById(order.pharmacyId).select(
        "_id name licenseNumber status contactNumber address",
      ),
      AuditRecord.find({ resource: "order", resourceId: order._id.toString() })
        .sort({ at: -1 })
        .limit(200),
    ]);

    const customer = await OrderService.toOrderDto(order);

    return {
      ...dto,
      pharmacy: pharmacy
        ? {
            _id: pharmacy._id.toString(),
            name: pharmacy.name,
            licenceNo: pharmacy.licenseNumber,
            status: pharmacy.status,
            contactNumber: pharmacy.contactNumber,
            pinCode: pharmacy.address.zipCode,
          }
        : null,
      ...(customer.customerPhone ? { customerPhone: customer.customerPhone } : {}),
      auditTrail: auditRows.map((row) => ({
        action: row.action,
        actorId: row.actorId,
        actorRole: row.actorRole,
        reason: row.reason,
        at: new Date(row.at).toISOString(),
      })),
    };
  }

  /**
   * Administrative remediation.
   *
   * `order_cancellation` and `manual_refund` reuse the order / payment services so a manual
   * action obeys the same reservation-release and refund-within-capture rules as an automatic
   * one. `contact_pharmacy` records an off-platform contact. `force_retry_webhook` re-queries
   * the provider for the stored payment and applies the answer, which is the honest meaning of
   * "retry" when the raw webhook payload is deliberately not persisted.
   */
  static async resolveException(
    orderId: string,
    actor: { userId: string; role: string },
    input: { action: string; notes?: string },
  ): Promise<{ action: string; order: AdminOrderDto; result: string }> {
    if (!mongoose.isValidObjectId(orderId)) {
      throw fail(400, "VALIDATION_ERROR", "A valid order id is required.");
    }
    if (!(ADMIN_RESOLVE_ACTIONS as readonly string[]).includes(input.action)) {
      throw fail(
        400,
        "VALIDATION_ERROR",
        `action must be one of: ${ADMIN_RESOLVE_ACTIONS.join(", ")}.`,
      );
    }
    if (typeof input.notes !== "string" || input.notes.trim().length < 5) {
      throw fail(400, "VALIDATION_ERROR", "notes are required for statutory justification.");
    }

    const order = await Order.findById(orderId);
    if (!order) throw fail(404, "ORDER_NOT_FOUND", "Order not found.");

    const action = input.action as AdminResolveAction;
    let result = "recorded";

    if (action === "order_cancellation") {
      const cancelled = await OrderService.cancelOrder(
        orderId,
        { userId: actor.userId, role: "admin" },
        input.notes,
      );
      await Order.updateOne({ _id: cancelled._id }, { $set: { exceptions: [], exceptionDetails: null } });
      result = "cancelled";
    } else if (action === "manual_refund") {
      const refunded = await PaymentService.refundOrderIfCaptured(order, input.notes, actor.userId);
      result = refunded ? "refunded" : "nothing_to_refund";
      if (refunded) {
        await Order.updateOne({ _id: order._id }, { $set: { exceptions: [], exceptionDetails: null } });
      }
    } else if (action === "force_retry_webhook") {
      const sync = await PaymentService.syncPaymentFromProvider(orderId);
      result = sync.applied ? "captured" : `no_change:${sync.status}`;
      if (sync.applied) {
        await Order.updateOne({ _id: order._id }, { $set: { exceptions: [], exceptionDetails: null } });
      }
    }

    await recordAudit({
      portal: "admin",
      actorId: actor.userId,
      actorRole: actor.role,
      action: "admin.action",
      resource: "order",
      resourceId: orderId,
      reason: input.notes,
      correlationId: orderId,
      meta: { resolveAction: action, result },
    });

    const fresh = (await Order.findById(orderId)) ?? order;
    return { action, order: await this.toAdminOrderDto(fresh, Date.now()), result };
  }

  /** Projects an order into the admin console shape, including its exception list. */
  static async toAdminOrderDto(order: IOrder, now = Date.now()): Promise<AdminOrderDto> {
    const [pharmacy, payment] = await Promise.all([
      Pharmacy.findById(order.pharmacyId).select("_id name"),
      Payment.findOne({ orderId: order._id }),
    ]);

    const exceptions = new Set<V1ExceptionType | string>(
      (order.exceptions ?? []) as V1ExceptionType[],
    );
    if (isStuck(order, now)) exceptions.add("stuck_order");

    return {
      _id: order._id.toString(),
      customerId: order.userId.toString(),
      pharmacyId: order.pharmacyId.toString(),
      ...(pharmacy ? { pharmacyName: pharmacy.name } : {}),
      items: order.items.map((item) => ({
        medicineId: item.medicineId.toString(),
        name: item.name,
        quantity: item.quantity,
        pricePerUnit: item.pricePerUnit,
        rxRequired: item.rxRequired,
        ddiCovered: item.ddiCovered,
      })),
      subtotal: order.subtotal,
      deliveryFee: order.deliveryFee,
      total: order.total,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      status: order.status,
      version: order.version,
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
      exceptions: [...exceptions],
      ...(order.exceptionDetails ? { exceptionDetails: order.exceptionDetails } : {}),
      payment: payment ? this.toPaymentDto(payment) : null,
      prescription: null,
      statusHistory: order.statusHistory.map((entry) => ({
        status: entry.status,
        changedAt: new Date(entry.changedAt).toISOString(),
        ...(entry.changedBy ? { changedBy: entry.changedBy } : {}),
        ...(entry.reason ? { reason: entry.reason } : {}),
      })),
    };
  }

  private static toPaymentDto(payment: IPayment): AdminOrderDto["payment"] {
    return {
      _id: payment._id.toString(),
      status: payment.status,
      amount: payment.amount,
      method: payment.method,
      ...(payment.razorpayPaymentId ? { razorpayPaymentId: payment.razorpayPaymentId } : {}),
      ...(payment.razorpayOrderId ? { razorpayOrderId: payment.razorpayOrderId } : {}),
    };
  }

  static isActiveStatus(status: string): boolean {
    return (ACTIVE_STATUSES as readonly string[]).includes(status);
  }

  static isTerminalStatus(status: string): boolean {
    return (TERMINAL_STATUSES as readonly string[]).includes(status);
  }

  static isExceptionFilter(value: string): value is ExceptionFilter {
    return (EXCEPTION_FILTERS as readonly string[]).includes(value);
  }
}
