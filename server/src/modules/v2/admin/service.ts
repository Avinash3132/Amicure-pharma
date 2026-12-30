import mongoose from "mongoose";
import {
  AdminMedicineSchema,
  FLAG_RELEASE_BLOCKERS,
  PortalError,
  type AdminMedicineInput,
  type AdminOverview,
} from "@amicure/shared";
import { Medicine } from "../../medicines/model";
import { Pharmacy } from "../../pharmacies/model";
import { User } from "../../users/model";
import { V2Order, V2Payment } from "../orders/models";
import { AuditRecord } from "../../audit/model";
import { Zone, getZoneFlags } from "../../../config/flags";
import { getDdiDataset } from "../customer/ddi.dataset";
import { getPaymentProvider, providerReadiness } from "../../../providers";
import { hashRequest } from "../../idempotency/service";
import {
  AdminCommand,
  AdminMutationReceipt,
  AdminReconciliation,
  AdminSession,
  AdminAccount,
} from "./models";
import { audit, type Actor } from "./auth";

export const capabilities = [
  {
    id: "catalog",
    label: "Medicine catalog",
    available: true,
    reason: "Shared consumer catalog",
  },
  {
    id: "pharmacies",
    label: "Store governance",
    available: true,
    reason: "Shared pharmacy records",
  },
  {
    id: "orders",
    label: "Order supervision",
    available: true,
    reason: "V2 orders and payment ledger",
  },
  {
    id: "riders",
    label: "Rider governance & dispatch",
    available: false,
    reason: "Delivery Partner module has not been implemented.",
  },
  {
    id: "emergency",
    label: "Emergency sourcing",
    available: false,
    reason:
      "Requires pharmacist confirmation, sourcing services and approved rules.",
  },
  {
    id: "cash",
    label: "Cash settlement",
    available: false,
    reason: "Requires the rider cash ledger; no parallel ledger is created.",
  },
  {
    id: "shortages",
    label: "Shortage intelligence",
    available: false,
    reason: "Requires Pharmacist shortageSignals aggregation.",
  },
  {
    id: "execution",
    label: "Refund & cancellation execution",
    available: false,
    reason:
      "Review requests are recorded; actor-aware domain execution and provider verification remain release gates.",
  },
];
const active = [
  "PENDING_PRESCRIPTION",
  "PENDING_PAYMENT",
  "PLACED",
  "ACCEPTED",
  "PACKED",
  "OUT_FOR_DELIVERY",
];
export const objectId = (id: string) => {
  if (!/^[a-f\d]{24}$/i.test(id))
    throw new PortalError("VALIDATION_ERROR", "Invalid record identifier.");
  return new mongoose.Types.ObjectId(id);
};
const literal = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function overview(): Promise<AdminOverview> {
  const istOffset = 330 * 60_000;
  const since = new Date(
    Math.floor((Date.now() + istOffset) / 86_400_000) * 86_400_000 -
      istOffset -
      13 * 86_400_000,
  );
  const [
    orders,
    activeOrders,
    delivered,
    pendingStores,
    refundDue,
    reviewRequests,
    finance,
    days,
  ] = await Promise.all([
    V2Order.countDocuments(),
    V2Order.countDocuments({ state: { $in: active } }),
    V2Order.countDocuments({ state: "DELIVERED" }),
    Pharmacy.countDocuments({ status: "pending" }),
    V2Order.countDocuments({ refundDuePaise: { $gt: 0 } }),
    AdminCommand.countDocuments({ status: "PENDING_REVIEW" }),
    V2Payment.aggregate([
      {
        $group: {
          _id: null,
          captured: { $sum: "$capturedPaise" },
          refunded: { $sum: "$refundedPaise" },
        },
      },
    ]),
    V2Order.aggregate([
      { $match: { createdAt: { $gte: since } } },
      {
        $group: {
          _id: {
            $dateToString: {
              format: "%Y-%m-%d",
              date: "$createdAt",
              timezone: "Asia/Kolkata",
            },
          },
          count: { $sum: 1 },
        },
      },
    ]),
  ]);
  const money = finance[0] ?? { captured: 0, refunded: 0 };
  const series = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(since.getTime() + i * 86_400_000);
    const day = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(d);
    return { day, orders: days.find((row) => row._id === day)?.count ?? 0 };
  });
  return {
    counts: {
      orders,
      activeOrders,
      delivered,
      pendingStores,
      refundDue,
      reviewRequests,
    },
    finance: {
      capturedPaise: money.captured,
      refundedPaise: money.refunded,
      netPaise: money.captured - money.refunded,
    },
    series,
    capabilities,
    generatedAt: new Date().toISOString(),
  };
}

export async function page(
  model: any,
  filter: any,
  query: { cursor?: string; limit?: number },
  projection: string,
) {
  const limit = Math.min(100, Math.max(1, query.limit ?? 25));
  const scoped = query.cursor
    ? { $and: [filter, { _id: { $lt: objectId(query.cursor) } }] }
    : filter;
  const [rows, total] = await Promise.all([
    model
      .find(scoped)
      .select(projection)
      .sort({ _id: -1 })
      .limit(limit + 1)
      .lean(),
    model.countDocuments(filter),
  ]);
  const hasMore = rows.length > limit;
  return {
    data: rows.slice(0, limit),
    meta: {
      total,
      hasMore,
      nextCursor: hasMore ? String(rows[limit - 1]._id) : null,
    },
  };
}
export function searchFilter(q?: string) {
  return q ? { name: { $regex: literal(q), $options: "i" } } : {};
}
export function orderFilter(state?: string, exception?: string, q?: string) {
  return {
    ...(state ? { state } : {}),
    ...(q ? { _id: objectId(q) } : {}),
    ...(exception === "refund_due" ? { refundDuePaise: { $gt: 0 } } : {}),
    ...(exception === "stuck"
      ? {
          state: { $in: active },
          updatedAt: { $lt: new Date(Date.now() - 15 * 60_000) },
        }
      : {}),
  };
}
export const ORDER_PROJECTION =
  "_id storeName state paymentState deliveryState totals version createdAt updatedAt refundDuePaise";
export const PAYMENT_PROJECTION =
  "_id orderId method state amountPaise capturedPaise refundedPaise createdAt updatedAt";

export async function orderDetail(id: string, actor: Actor) {
  const row = await V2Order.findById(objectId(id))
    .select(
      `${ORDER_PROJECTION} items timeline slot storeId requiresPrescription`,
    )
    .lean();
  if (!row) throw new PortalError("NOT_FOUND", "Order not found.");
  await audit(actor, "admin.order_viewed", id);
  const [payment, history, requests] = await Promise.all([
    V2Payment.findOne({ orderId: id })
      .select(`${PAYMENT_PROJECTION} refunds`)
      .lean(),
    AuditRecord.find({ resourceId: id })
      .select("action at actorRole reason")
      .sort({ at: -1 })
      .limit(100)
      .lean(),
    AdminCommand.find({ orderId: id })
      .select("kind reason status amountPaise createdAt")
      .sort({ createdAt: -1 })
      .limit(50)
      .lean(),
  ]);
  return { ...row, payment, audit: history, requests };
}

// Durable idempotency receipt, mutation and audit commit together. Failed transactions have no effects.
export async function mutate<T>(
  actor: Actor,
  key: string,
  scope: string,
  body: unknown,
  action: (session: mongoose.ClientSession) => Promise<T>,
): Promise<T> {
  const id = `${actor.userId}:${scope}:${key}`,
    hash = hashRequest(body);
  const session = await mongoose.startSession();
  let result: T;
  try {
    await session.withTransaction(async () => {
      const previous = await AdminMutationReceipt.findById(id).session(session);
      if (previous) {
        if (previous.hash !== hash)
          throw new PortalError(
            "IDEMPOTENCY_CONFLICT",
            "This key belongs to a different request.",
          );
        result = previous.result as T;
        return;
      }
      result = await action(session);
      await AdminMutationReceipt.create([{ _id: id, hash, result }], {
        session,
      });
    });
    return result!;
  } catch (error: any) {
    if (error?.code === 11000) {
      const previous = await AdminMutationReceipt.findById(id);
      if (previous?.hash === hash) return previous.result as T;
      throw new PortalError(
        "CONFLICT",
        "This record was already changed. Refresh and retry.",
      );
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

function medicineFields(input: AdminMedicineInput) {
  if (input.ddiCovered && !getDdiDataset().meta.licensed)
    throw new PortalError(
      "CONFLICT",
      "Bind a licensed DDI dataset before marking coverage.",
    );
  const { mrpPaise, provenance, ...fields } = input;
  return { ...fields, mrp: mrpPaise / 100, adminProvenance: provenance };
}
export function validateImport(rows: unknown[]) {
  if (!rows.length || rows.length > 500)
    throw new PortalError(
      "VALIDATION_ERROR",
      "Import 1 to 500 rows at a time.",
    );
  const seen = new Set<string>();
  return rows.map((row, i) => {
    const parsed = AdminMedicineSchema.safeParse(row);
    const errors: string[] = [];
    if (!parsed.success)
      errors.push(
        ...parsed.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`),
      );
    if (parsed.success) {
      const key =
        `${parsed.data.name}|${parsed.data.manufacturer}|${parsed.data.packSize}`.toLowerCase();
      if (seen.has(key)) errors.push("Duplicate medicine in this import.");
      seen.add(key);
      if (parsed.data.ddiCovered && !getDdiDataset().meta.licensed)
        errors.push("Licensed DDI dataset is not bound.");
    }
    return { row: i + 1, errors, valid: errors.length === 0 };
  });
}
export async function saveMedicine(
  id: string | undefined,
  input: AdminMedicineInput,
  version: number | undefined,
  actor: Actor,
  session: mongoose.ClientSession,
) {
  const fields = medicineFields(input);
  let row;
  if (id) {
    row = await Medicine.findOneAndUpdate(
      { _id: objectId(id), __v: version },
      { $set: fields, $inc: { __v: 1 } },
      { new: true, session, runValidators: true },
    );
    if (!row)
      throw new PortalError(
        "VERSION_CONFLICT",
        "Medicine changed. Refresh first.",
      );
  } else {
    // Serialize new identities so two different idempotency keys cannot create duplicates.
    await AdminMutationReceipt.updateOne(
      { _id: "catalog-create-lock" },
      { $set: { hash: "catalog" }, $inc: { revision: 1 } },
      { upsert: true, session },
    );
    if (
      await Medicine.exists({
        name: { $regex: `^${literal(fields.name)}$`, $options: "i" },
        manufacturer: fields.manufacturer,
        packSize: fields.packSize,
      }).session(session)
    ) {
      throw new PortalError(
        "CONFLICT",
        "This medicine already exists; edit the existing record.",
      );
    }
    [row] = await Medicine.create([fields], { session });
  }
  await audit(
    actor,
    id ? "admin.medicine_updated" : "admin.medicine_created",
    String(row._id),
    input.provenance,
    session,
  );
  return { id: String(row._id), version: row.__v };
}
export async function changePharmacy(
  id: string,
  input: {
    status: string;
    version: number;
    reason: string;
    licenceVerified?: boolean;
  },
  actor: Actor,
  session: mongoose.ClientSession,
) {
  if (input.status === "active" && !input.licenceVerified)
    throw new PortalError(
      "VALIDATION_ERROR",
      "Confirm human licence verification before approval.",
    );
  const row = await Pharmacy.findOneAndUpdate(
    { _id: objectId(id), __v: input.version },
    { $set: { status: input.status }, $inc: { __v: 1 } },
    { new: true, session },
  );
  if (!row)
    throw new PortalError("VERSION_CONFLICT", "Store changed. Refresh first.");
  if (input.status === "suspended") {
    await User.updateMany(
      { pharmacyId: row._id, role: { $in: ["pharmacy_staff", "pharmacist"] } },
      { $set: { status: "suspended", suspensionReason: "Store suspended" } },
      { session },
    );
  }
  await audit(
    actor,
    `admin.pharmacy_${input.status}`,
    id,
    input.reason,
    session,
  );
  return {
    id,
    status: row.status,
    version: row.__v,
    note: "Individual staff reactivation is a separate reviewed action.",
  };
}
export async function setFlags(
  id: string,
  input: { version: number; flags: Record<string, boolean>; reason: string },
  actor: Actor,
  session: mongoose.ClientSession,
) {
  if (actor.role !== "super_admin")
    throw new PortalError(
      "FORBIDDEN",
      "Only super admins can change zone flags.",
    );
  for (const [flag, enabled] of Object.entries(input.flags)) {
    const reason = (FLAG_RELEASE_BLOCKERS as Record<string, string>)[flag];
    if (enabled && reason) throw new PortalError("FLAG_DISABLED", reason);
  }
  const row = await Zone.findOneAndUpdate(
    { _id: objectId(id), __v: input.version },
    { $set: { flagOverrides: input.flags }, $inc: { __v: 1 } },
    { new: true, session },
  );
  if (!row)
    throw new PortalError("VERSION_CONFLICT", "Zone changed. Refresh first.");
  await audit(actor, "admin.zone_flags_changed", id, input.reason, session);
  return { id, version: row.__v };
}
export async function zones() {
  const rows = await Zone.find().lean();
  return Promise.all(
    rows.map(async (row) => ({
      id: String(row._id),
      name: row.name,
      zoneId: row.zoneId,
      version: row.__v,
      ...(await getZoneFlags(row.zoneId)),
      blockers: FLAG_RELEASE_BLOCKERS,
    })),
  );
}
export async function createRequest(
  orderId: string,
  input: {
    kind: string;
    reason: string;
    version: number;
    amountPaise?: number;
  },
  actor: Actor,
  key: string,
  session: mongoose.ClientSession,
) {
  const order = await V2Order.findById(objectId(orderId)).session(session);
  if (!order) throw new PortalError("NOT_FOUND", "Order not found.");
  if (order.version !== input.version)
    throw new PortalError("VERSION_CONFLICT", "Order changed. Refresh first.");
  if (input.kind === "REFUND") {
    const payment = await V2Payment.findOne({ orderId }).session(session);
    if (
      !payment ||
      !input.amountPaise ||
      input.amountPaise > payment.capturedPaise - payment.refundedPaise
    )
      throw new PortalError(
        "REFUND_EXCEEDS_CAPTURE",
        "Requested refund exceeds the remaining captured payment.",
      );
  }
  if (
    input.kind === "CANCEL" &&
    !["PENDING_PRESCRIPTION", "PENDING_PAYMENT", "PLACED", "ACCEPTED"].includes(
      order.state,
    )
  ) {
    throw new PortalError(
      "STATE_TRANSITION_INVALID",
      "Packed or terminal orders cannot be cancelled here.",
    );
  }
  const [row] = await AdminCommand.create(
    [
      {
        ...input,
        orderId,
        actorId: actor.userId,
        orderVersion: input.version,
        key: `${actor.userId}:${orderId}:${key}`,
        requestHash: hashRequest(input),
      },
    ],
    { session },
  );
  await audit(actor, "admin.review_requested", orderId, input.reason, session);
  return {
    id: String(row._id),
    status: row.status,
    executed: false,
    message: "Recorded for review. The order and payment have not changed.",
  };
}
export async function reconcile(id: string, actor: Actor) {
  const row = await V2Payment.findById(objectId(id));
  if (!row?.providerPaymentId)
    throw new PortalError(
      "PROVIDER_NOT_CONFIGURED",
      "No provider payment is available to compare.",
    );
  const snapshot = await getPaymentProvider().fetchPayment(
    row.providerPaymentId,
  );
  const matches =
    row.amountPaise === snapshot.amountPaise &&
    row.state.toLowerCase() === snapshot.status;
  await audit(actor, "admin.payment_compared", id);
  const report = await AdminReconciliation.create({
    paymentId: id,
    actorId: actor.userId,
    ledgerState: row.state,
    providerState: snapshot.status,
    ledgerPaise: row.amountPaise,
    providerPaise: snapshot.amountPaise,
    matches,
  });
  return {
    id: String(report._id),
    matches,
    ledgerState: row.state,
    providerState: snapshot.status,
    ledgerPaise: row.amountPaise,
    providerPaise: snapshot.amountPaise,
    at: report.at,
  };
}
export async function setAccountStatus(
  id: string,
  input: { status: string; version: number; reason: string },
  actor: Actor,
  session: mongoose.ClientSession,
) {
  if (actor.role !== "super_admin" || actor.userId === id)
    throw new PortalError(
      "FORBIDDEN",
      "A different super admin must manage this account.",
    );
  const row = await AdminAccount.findOneAndUpdate(
    { _id: objectId(id), version: input.version, status: { $ne: "invited" } },
    { $set: { status: input.status }, $inc: { version: 1 } },
    { new: true, session },
  );
  if (!row)
    throw new PortalError(
      "VERSION_CONFLICT",
      "Account changed or is not enrolled.",
    );
  // Always preserve at least one other active super admin; transaction write-skew prevented by
  // a global governance receipt updated on every privileged status change.
  await AdminMutationReceipt.updateOne(
    { _id: "governance-lock" },
    { $set: { hash: "governance" }, $inc: { revision: 1 } },
    { upsert: true, session },
  );
  if (
    !(await AdminAccount.countDocuments({
      role: "super_admin",
      status: "active",
    }).session(session))
  )
    throw new PortalError(
      "FORBIDDEN",
      "At least one active super admin is required.",
    );
  await AdminSession.updateMany(
    { accountId: id },
    { $set: { revokedAt: new Date() } },
    { session },
  );
  await audit(actor, "admin.account_status_changed", id, input.reason, session);
  return { id, status: row.status, version: row.version };
}
export function csvCell(value: unknown): string {
  let text = String(value ?? "");
  if (/^[\s]*[=+@\-\t\r\n]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
export function readiness() {
  return {
    capabilities,
    providers: providerReadiness(),
    ddi: getDdiDataset().meta,
    liveDispatch: false,
    privateIngressConfigured: process.env.ADMIN_PRIVATE_INGRESS === "confirmed",
    pilotReady: false,
    limitations: [
      "No independent penetration test or production ingress verification has been performed.",
      "Refund/cancellation review requests require an owning domain execution adapter.",
      "External provider approvals, retention policy and real-device release evidence remain human gates.",
    ],
  };
}
