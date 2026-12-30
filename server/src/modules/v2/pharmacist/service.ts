import {
  PortalError,
  PartnerApplicationSchema,
  detectPrescriptionMime,
  MAX_PRESCRIPTION_BYTES,
  PRESCRIPTION_SIGNED_URL_TTL_SECONDS,
} from "@amicure/shared";
import { Pharmacy } from "../../pharmacies/model";
import { Inventory } from "../../inventory/model";
import { Medicine } from "../../medicines/model";
import { AuditRecord } from "../../audit/model";
import { V2Order, V2Prescription } from "../orders/models";
import { getStorageProvider, providerReadiness } from "../../../providers";
import { evaluateDdi } from "../customer/ddi.service";
import {
  PharmacyAccount,
  PharmacySession,
  PartnerApplication,
  ReviewLease,
  ShortageEvent,
  ShortageSignal,
} from "./models";
import { verifyChallenge } from "./auth";
import {
  audit,
  rateLimit,
  clinical,
  digest,
  secret,
  objectId,
  mutate,
  type PharmacyActor,
} from "./common";
import { hashRequest } from "../../idempotency/service";
import { getZoneFlags } from "../../../config/flags";
const literal = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export async function apply(
  input: unknown,
  challengeId: string,
  code: string,
  key: string,
) {
  const parsed = PartnerApplicationSchema.safeParse(input);
  if (!parsed.success)
    throw new PortalError("VALIDATION_ERROR", "Check the application details.");
  const data = parsed.data;
  const pseudo: PharmacyActor = {
    id: digest(data.phone),
    storeId: "application",
    role: "store_staff",
    owner: true,
    correlationId: challengeId,
  };
  return mutate(pseudo, key, "application", data, async (s) => {
    const c = await verifyChallenge(challengeId, code, "application", s);
    if (c.phone !== data.phone)
      throw new PortalError("FORBIDDEN", "Verify the application phone first.");
    const [store] = await Pharmacy.create(
      [
        {
          name: data.name,
          licenseNumber: data.licenseNumber,
          contactNumber: data.phone,
          address: data.address,
          location: {
            type: "Point",
            coordinates: [data.longitude, data.latitude],
          },
          status: "pending",
        },
      ],
      { session: s },
    );
    const [account] = await PharmacyAccount.create(
      [
        {
          phone: data.phone,
          name: data.ownerName,
          storeId: store._id,
          owner: true,
          role: "store_staff",
          pharmacistRegistration: data.pharmacistRegistration,
        },
      ],
      { session: s },
    );
    await PartnerApplication.create(
      [{ storeId: store._id, accountId: account._id }],
      { session: s },
    );
    await audit(
      { ...pseudo, id: String(account._id), storeId: String(store._id) },
      "pharmacy.application_submitted",
      "pharmacy",
      String(store._id),
      "Store application awaits independent approval",
      s,
    );
    return {
      storeId: String(store._id),
      status: "pending",
      message:
        "Application submitted. Sign in to view its status. Store and clinical approvals are separate.",
    };
  });
}
export async function applicationStatus(actor: PharmacyActor) {
  const app = await PartnerApplication.findOne({ storeId: actor.storeId });
  const store = await Pharmacy.findById(actor.storeId);
  const account = await PharmacyAccount.findById(actor.id);
  return {
    status: store!.status,
    licenseNumber: store!.licenseNumber,
    documentUploadedAt: app?.documentUploadedAt ?? null,
    registration: account?.pharmacistRegistration ?? "",
    clinicalApproved: account?.clinicalApproved ?? false,
  };
}
export async function uploadEvidence(
  actor: PharmacyActor,
  input: { contentBase64: string; mimeType: string },
) {
  if (!actor.owner)
    throw new PortalError(
      "FORBIDDEN",
      "Only the store owner can upload verification evidence.",
    );
  const data = Buffer.from(input.contentBase64, "base64"),
    mime = detectPrescriptionMime(data);
  if (
    data.length < 1024 ||
    data.length > MAX_PRESCRIPTION_BYTES ||
    mime !== input.mimeType
  )
    throw new PortalError(
      "VALIDATION_ERROR",
      "Use a valid PDF, PNG or JPEG between 1 KB and 8 MB.",
    );
  const key = `pharmacy-verification/${actor.storeId}/${secret()}`;
  await getStorageProvider().putObject({
    key,
    body: data,
    contentType: input.mimeType,
  });
  await mutate(actor, key, "evidence", { key }, async (s) => {
    await PartnerApplication.updateOne(
      { storeId: actor.storeId },
      {
        $set: {
          documentKey: key,
          documentMime: input.mimeType,
          documentUploadedAt: new Date(),
        },
      },
      { session: s },
    );
    await audit(
      actor,
      "pharmacy.evidence_uploaded",
      "pharmacy",
      actor.storeId,
      undefined,
      s,
    );
    return {};
  });
  return { uploaded: true };
}
export async function invite(
  actor: PharmacyActor,
  input: { name: string; phone: string },
  key: string,
) {
  if (!actor.owner)
    throw new PortalError(
      "FORBIDDEN",
      "Only the store owner can invite staff.",
    );
  let issuedToken: string | undefined;
  const result = await mutate(actor, key, "invite", input, async (s) => {
    const token = secret();
    issuedToken = token;
    let row = await PharmacyAccount.findOne({ phone: input.phone }).session(s);
    if (
      row &&
      (String(row.storeId) !== actor.storeId || row.status !== "invited")
    )
      throw new PortalError(
        "CONFLICT",
        "An account already exists for this number.",
      );
    if (row) {
      row.name = input.name;
      row.inviteHash = digest(token);
      row.inviteExpiresAt = new Date(Date.now() + 86400000);
      row.version++;
      await row.save({ session: s });
    } else {
      [row] = await PharmacyAccount.create(
        [
          {
            ...input,
            storeId: actor.storeId,
            role: "store_staff",
            owner: false,
            status: "invited",
            inviteHash: digest(token),
            inviteExpiresAt: new Date(Date.now() + 86400000),
          },
        ],
        { session: s },
      );
    }
    await audit(
      actor,
      "pharmacy.staff_invited",
      "account",
      String(row._id),
      "Operational staff invitation; no clinical permissions",
      s,
    );
    return { id: String(row._id), expiresInHours: 24 };
  });
  // The single-use secret is returned once, never stored in a receipt or audit.
  const valid =
    issuedToken &&
    (await PharmacyAccount.exists({
      _id: result.id,
      inviteHash: digest(issuedToken),
    }));
  return {
    ...result,
    ...(valid
      ? { token: issuedToken }
      : {
          token: undefined,
          message: "Invitation already created; its link is only shown once.",
        }),
  };
}
export async function acceptInvite(
  token: string,
  challengeId: string,
  code: string,
) {
  await rateLimit(`invite-accept:${challengeId}`, 6);
  const c = await verifyChallenge(challengeId, code, "application");
  const account = await PharmacyAccount.findOneAndUpdate(
    {
      phone: c.phone,
      inviteHash: digest(token),
      inviteExpiresAt: { $gt: new Date() },
      status: "invited",
    },
    {
      $set: { status: "active" },
      $unset: { inviteHash: 1, inviteExpiresAt: 1 },
      $inc: { version: 1 },
    },
    { new: true },
  );
  if (!account)
    throw new PortalError(
      "UNAUTHENTICATED",
      "Invitation is invalid or expired.",
    );
  await audit(
    {
      id: String(account._id),
      storeId: String(account.storeId),
      role: "store_staff",
      owner: false,
      correlationId: challengeId,
    },
    "pharmacy.invitation_accepted",
    "account",
    String(account._id),
  );
  return { accepted: true };
}
export async function staff(actor: PharmacyActor) {
  if (!actor.owner)
    throw new PortalError(
      "FORBIDDEN",
      "Only the store owner can manage staff.",
    );
  const rows = await PharmacyAccount.find({ storeId: actor.storeId })
    .limit(100)
    .select("name role status owner version clinicalApproved");
  return {
    data: rows.map((x) => ({
      id: String(x._id),
      name: x.name,
      role: x.role,
      status: x.status,
      owner: x.owner,
      version: x.version,
      clinicalApproved: x.clinicalApproved,
    })),
  };
}
export async function suspendStaff(
  actor: PharmacyActor,
  id: string,
  input: { version: number; reason: string },
  key: string,
) {
  if (!actor.owner || id === actor.id)
    throw new PortalError(
      "FORBIDDEN",
      "A store owner can suspend other staff only.",
    );
  return mutate(actor, key, `staff:${id}`, input, async (s) => {
    const row = await PharmacyAccount.findOneAndUpdate(
      {
        _id: objectId(id),
        storeId: actor.storeId,
        owner: false,
        version: input.version,
      },
      { $set: { status: "suspended" }, $inc: { version: 1 } },
      { new: true, session: s },
    );
    if (!row)
      throw new PortalError("VERSION_CONFLICT", "Staff record changed.");
    await PharmacySession.updateMany(
      { accountId: id },
      { $set: { revokedAt: new Date() } },
      { session: s },
    );
    await audit(
      actor,
      "pharmacy.staff_suspended",
      "account",
      id,
      input.reason,
      s,
    );
    return { id, status: row.status };
  });
}
export function freshnessPolicy() {
  const hours = Number(process.env.PHARMACY_STALE_HOURS);
  return {
    staleHours: Number.isFinite(hours) && hours > 0 ? hours : null,
    lowStockThreshold: 5,
  };
}
export async function inventory(actor: PharmacyActor, q = "", cursor = "") {
  const meds = q
    ? await Medicine.find({ name: { $regex: literal(q), $options: "i" } })
        .select("_id")
        .limit(200)
        .lean()
    : null;
  const rows = await Inventory.find({
    pharmacyId: actor.storeId,
    ...(meds ? { medicineId: { $in: meds.map((x) => x._id) } } : {}),
    ...(cursor ? { _id: { $gt: objectId(cursor) } } : {}),
  })
    .sort({ _id: 1 })
    .limit(51)
    .populate<any>("medicineId", "name genericName packSize rxRequired status")
    .lean();
  const policy = freshnessPolicy();
  return {
    data: rows
      .slice(0, 50)
      .filter((x) => x.medicineId)
      .map((x) => ({
        id: String(x._id),
        medicineId: String(x.medicineId._id),
        name: x.medicineId.name,
        packSize: x.medicineId.packSize,
        rxRequired: x.medicineId.rxRequired,
        onHandQty: x.stockQuantity,
        reservedQty: x.reservedQuantity,
        availableQty: x.stockQuantity - x.reservedQuantity,
        pricePaise: Math.round(x.price * 100),
        version: x.__v ?? 0,
        lastVerifiedAt: x.lastVerifiedAt ?? null,
        stale:
          !x.lastVerifiedAt ||
          (policy.staleHours !== null &&
            Date.now() - new Date(x.lastVerifiedAt).getTime() >
              policy.staleHours * 3600000),
      })),
    nextCursor: rows.length > 50 ? String(rows[49]._id) : null,
    policy,
  };
}
export async function editInventory(
  actor: PharmacyActor,
  input: any,
  key: string,
) {
  return mutate(
    actor,
    key,
    `inventory:${input.medicineId}`,
    input,
    async (s) => {
      if (
        !(await Medicine.exists({
          _id: objectId(input.medicineId),
          status: "active",
          isTestData: { $ne: true },
        }).session(s))
      )
        throw new PortalError("NOT_FOUND", "Active medicine not found.");
      const existing = await Inventory.findOne({
        pharmacyId: actor.storeId,
        medicineId: input.medicineId,
      }).session(s);
      let row;
      if (existing) {
        if (input.version === undefined || existing.__v !== input.version)
          throw new PortalError(
            "VERSION_CONFLICT",
            "Stock changed. Refresh first.",
          );
        row = await Inventory.findOneAndUpdate(
          {
            _id: existing._id,
            __v: input.version,
            $expr: { $lte: ["$reservedQuantity", input.onHandQty] },
          },
          {
            $set: {
              stockQuantity: input.onHandQty,
              price: input.pricePaise / 100,
              status: input.onHandQty ? "in_stock" : "out_of_stock",
            },
            $inc: { __v: 1 },
          },
          { new: true, session: s },
        );
        if (!row)
          throw new PortalError(
            "STOCK_BELOW_RESERVED",
            "On-hand stock cannot fall below reserved stock.",
          );
      } else {
        if (input.version !== undefined)
          throw new PortalError(
            "VERSION_CONFLICT",
            "Stock record no longer exists.",
          );
        [row] = await Inventory.create(
          [
            {
              pharmacyId: actor.storeId,
              medicineId: input.medicineId,
              stockQuantity: input.onHandQty,
              reservedQuantity: 0,
              price: input.pricePaise / 100,
              status: input.onHandQty ? "in_stock" : "out_of_stock",
            },
          ],
          { session: s },
        );
      }
      await audit(
        actor,
        "pharmacy.inventory_edited",
        "inventory",
        String(row._id),
        input.reason,
        s,
      );
      return { id: String(row._id), version: row.__v };
    },
  );
}
export async function confirmStock(
  actor: PharmacyActor,
  id: string,
  input: { version: number; reason: string },
  key: string,
) {
  return mutate(actor, key, `verify:${id}`, input, async (s) => {
    const row = await Inventory.findOneAndUpdate(
      { _id: objectId(id), pharmacyId: actor.storeId, __v: input.version },
      { $set: { lastVerifiedAt: new Date() }, $inc: { __v: 1 } },
      { new: true, session: s },
    );
    if (!row)
      throw new PortalError(
        "VERSION_CONFLICT",
        "Stock changed. Refresh first.",
      );
    await audit(
      actor,
      "pharmacy.stock_confirmed",
      "inventory",
      id,
      input.reason,
      s,
    );
    return { verifiedAt: row.lastVerifiedAt, version: row.__v };
  });
}
export function orderDto(row: any) {
  return {
    id: String(row._id),
    state: row.state,
    paymentState: row.paymentState,
    paymentMethod: row.paymentMethod,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    totalPaise: row.totals.payablePaise,
    requiresPrescription: row.requiresPrescription,
    prescriptionId: row.prescriptionId ? String(row.prescriptionId) : null,
    itemCount: row.items.length,
    allowedActions:
      row.state === "PLACED"
        ? ["accept", "reject"]
        : row.state === "ACCEPTED"
          ? ["pack", "reject"]
          : [],
  };
}
export async function orders(
  actor: PharmacyActor,
  state?: string,
  cursor?: string,
) {
  const rows = await V2Order.find({
    storeId: actor.storeId,
    ...(state ? { state } : {}),
    ...(cursor ? { _id: { $gt: objectId(cursor) } } : {}),
  })
    .sort({ _id: 1 })
    .limit(51)
    .select(
      "_id state paymentState paymentMethod version createdAt updatedAt totals requiresPrescription prescriptionId items",
    );
  return {
    data: rows.slice(0, 50).map(orderDto),
    nextCursor: rows.length > 50 ? String(rows[49]._id) : null,
  };
}
export async function detail(actor: PharmacyActor, id: string) {
  const row = await V2Order.findOne({
    _id: objectId(id),
    storeId: actor.storeId,
  });
  if (!row) throw new PortalError("NOT_FOUND", "Order not found.");
  const dto: any = {
    ...orderDto(row),
    items: row.items.map((x) => ({
      medicineId: String(x.medicineId),
      name: x.name,
      quantity: x.quantity,
      unitPaise: x.unitPaise,
      linePaise: x.linePaise,
      rxRequired: x.rxRequired,
    })),
    slot: row.slot,
    timeline: row.timeline.map((x) => ({ state: x.state, at: x.at })),
    deliveryState: row.deliveryState,
    refundDuePaise: row.refundDuePaise,
  };
  if (actor.role === "pharmacist") {
    dto.ddi = evaluateDdi(row.items.map((x) => String(x.medicineId)));
    if (row.prescriptionId) {
      const p = await V2Prescription.findById(row.prescriptionId).select(
        "status reviewedAt rejectionReason",
      );
      dto.prescription = p
        ? {
            id: String(p._id),
            status: p.status,
            reviewedAt: p.reviewedAt,
            rejectionReason: p.rejectionReason,
          }
        : null;
    }
  }
  return dto;
}
export async function claimReview(
  actor: PharmacyActor,
  id: string,
  version: number,
) {
  clinical(actor);
  const order = await V2Order.findOne({
    _id: objectId(id),
    storeId: actor.storeId,
    version,
    state: "PENDING_PRESCRIPTION",
    holdExpiresAt: { $gt: new Date() },
  });
  if (!order?.prescriptionId)
    throw new PortalError(
      "VERSION_CONFLICT",
      "Order changed, expired or has no prescription.",
    );
  const token = secret(),
    expiresAt = new Date(Date.now() + 300000);
  try {
    const row = await ReviewLease.findOneAndUpdate(
      {
        _id: order.prescriptionId,
        $or: [{ expiresAt: { $lte: new Date() } }, { actorId: actor.id }],
      },
      {
        $set: {
          storeId: actor.storeId,
          actorId: actor.id,
          orderVersion: version,
          tokenHash: digest(token),
          expiresAt,
        },
        $unset: { viewedAt: 1 },
      },
      { upsert: true, new: true },
    );
    await audit(
      actor,
      "pharmacy.review_claimed",
      "prescription",
      String(row._id),
    );
    return { leaseToken: token, expiresAt, prescriptionId: String(row._id) };
  } catch (e: any) {
    if (e.code === 11000)
      throw new PortalError(
        "CONFLICT",
        "Another pharmacist currently holds this review.",
      );
    throw e;
  }
}
export async function viewPrescription(
  actor: PharmacyActor,
  id: string,
  token: string,
) {
  clinical(actor);
  const lease = await ReviewLease.findOne({
    _id: objectId(id),
    storeId: actor.storeId,
    actorId: actor.id,
    tokenHash: digest(token),
    expiresAt: { $gt: new Date() },
  });
  const p = await V2Prescription.findById(id);
  if (
    !lease ||
    !p ||
    !(await V2Order.exists({
      _id: p.orderId,
      storeId: actor.storeId,
      prescriptionId: id,
      version: lease.orderVersion,
      state: "PENDING_PRESCRIPTION",
    }))
  )
    throw new PortalError(
      "FORBIDDEN",
      "Claim the current prescription review first.",
    );
  const url = await getStorageProvider().createSignedDownloadUrl({
    key: p.storageKey,
    expiresInSeconds: PRESCRIPTION_SIGNED_URL_TTL_SECONDS,
  });
  await audit(actor, "pharmacy.prescription_viewed", "prescription", id);
  const changed = await ReviewLease.updateOne(
    {
      _id: id,
      actorId: actor.id,
      tokenHash: digest(token),
      expiresAt: { $gt: new Date() },
    },
    { $set: { viewedAt: new Date() } },
  );
  if (!changed.modifiedCount)
    throw new PortalError("CONFLICT", "Review lease changed.");
  return {
    url,
    mimeType: p.mimeType,
    expiresAt: new Date(
      Date.now() + PRESCRIPTION_SIGNED_URL_TTL_SECONDS * 1000,
    ),
  };
}
export async function overview(actor: PharmacyActor) {
  const counts = await V2Order.aggregate([
    { $match: { storeId: objectId(actor.storeId) } },
    { $group: { _id: "$state", count: { $sum: 1 } } },
  ]);
  const stock = await Inventory.aggregate([
    { $match: { pharmacyId: objectId(actor.storeId) } },
    {
      $group: {
        _id: null,
        items: { $sum: 1 },
        low: {
          $sum: {
            $cond: [
              {
                $lte: [
                  { $subtract: ["$stockQuantity", "$reservedQuantity"] },
                  5,
                ],
              },
              1,
              0,
            ],
          },
        },
        unverified: {
          $sum: {
            $cond: [
              { $eq: [{ $ifNull: ["$lastVerifiedAt", null] }, null] },
              1,
              0,
            ],
          },
        },
      },
    },
  ]);
  return {
    counts: Object.fromEntries(counts.map((x) => [x._id, x.count])),
    inventory: stock[0] ?? { items: 0, low: 0, unverified: 0 },
    updatedAt: new Date(),
    policy: freshnessPolicy(),
  };
}
export async function history(actor: PharmacyActor) {
  const accountIds = await PharmacyAccount.find({ storeId: actor.storeId })
    .select("_id")
    .lean();
  const rows = await AuditRecord.find({
    portal: "pharmacist",
    actorId: { $in: accountIds.map((x) => String(x._id)) },
  })
    .sort({ _id: -1 })
    .limit(100)
    .select("action resource resourceId actorRole at reason");
  return { data: rows };
}
export async function recordShortage(
  actor: PharmacyActor,
  medicineIds: string[],
  key: string,
  kind: "STOCK_CONFLICT" | "STOCK_REJECTION",
) {
  const store = await Pharmacy.findById(actor.storeId);
  const zoneId = store!.address.zipCode;
  const bucket = new Date(Math.floor(Date.now() / 3600000) * 3600000);
  for (const id of medicineIds)
    await ShortageEvent.updateOne(
      { _id: digest(`${actor.storeId}:${key}:${id}:${kind}`) },
      {
        $setOnInsert: {
          storeId: actor.storeId,
          zoneId,
          medicineId: id,
          kind,
          bucket,
          at: new Date(),
        },
      },
      { upsert: true },
    );
}
export async function aggregateShortages() {
  const since = new Date(Date.now() - 31 * 86400000);
  const rows = await ShortageEvent.aggregate([
    { $match: { bucket: { $gte: since } } },
    {
      $group: {
        _id: {
          storeId: "$storeId",
          medicineId: "$medicineId",
          bucket: "$bucket",
        },
        zoneId: { $first: "$zoneId" },
        count: { $sum: 1 },
      },
    },
  ]);
  for (const row of rows)
    await ShortageSignal.updateOne(
      row._id,
      {
        $set: {
          ...row._id,
          zoneId: row.zoneId,
          computedAt: new Date(),
        },
        $max: { count: row.count },
      },
      { upsert: true },
    );
  return { buckets: rows.length };
}
export async function shortages(actor: PharmacyActor) {
  const store = await Pharmacy.findById(actor.storeId);
  const flags = await getZoneFlags(store!.address.zipCode);
  if (!flags.flags.FLAG_SHORTAGE)
    throw new PortalError(
      "FLAG_DISABLED",
      "Shortage analytics await an approved rollout and thresholds.",
    );
  return {
    data: await ShortageSignal.find({
      storeId: actor.storeId,
      bucket: { $gte: new Date(Date.now() - 7 * 86400000) },
    })
      .sort({ bucket: -1 })
      .limit(500)
      .select("medicineId bucket count"),
  };
}
export function readiness() {
  return {
    providers: providerReadiness(),
    capabilities: [
      { id: "inventory", label: "Inventory & freshness", available: true },
      { id: "review", label: "Prescription review", available: true },
      { id: "fulfilment", label: "Accept & pack", available: true },
      {
        id: "emergency",
        label: "Emergency sourcing",
        available: false,
        reason:
          "Guide-defined reasons, deadlines, legal review and rider orchestration are unavailable.",
      },
      {
        id: "handover",
        label: "Rider pickup & ETA",
        available: false,
        reason:
          "Delivery partner codes and dispatch have not been implemented.",
      },
      {
        id: "refunds",
        label: "Refund execution",
        available: false,
        reason:
          "Rejection records refund due; finance execution needs its owning integration.",
      },
      {
        id: "shortage",
        label: "Shortage analytics rollout",
        available: false,
        reason:
          "Operational event aggregation exists; no consumer search feed or approved rollout policy.",
      },
    ],
    transport: "REST polling",
    policy: freshnessPolicy(),
  };
}
export const basketHash = (items: any[]) =>
  hashRequest(
    items
      .map((x) => ({ medicineId: String(x.medicineId), quantity: x.quantity }))
      .sort((a, b) => a.medicineId.localeCompare(b.medicineId)),
  );
