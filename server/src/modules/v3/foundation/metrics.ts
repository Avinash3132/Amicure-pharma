import { V2Order } from "../../v2/orders/models";
import { PharmacyAccount } from "../../v2/pharmacist/models";
import { healthLocales } from "@amicure/shared";
import {
  Consultation,
  HealthMetric,
  Handoff,
  OcrJob,
  SignedReview,
  RxRevision,
  CallbackReceipt,
} from "./models";
// Distinct source IDs are enforced by a database index. Missing telemetry never becomes a passing zero.
export async function metrics(
  days: number,
  conversionDays: number,
  now = new Date(),
) {
  const ms = 86400000,
    from = new Date(+now - days * ms),
    mature = new Date(+now - conversionDays * ms),
    cohortFrom = new Date(+mature - days * ms);
  const window = { $gte: from, $lt: now };
  const [
    cohort,
    observations,
    safety,
    dispatch,
    handoffs,
    reviewTimes,
    ocr,
    noShows,
    failed,
    callbackFailures,
    bypasses,
    deflections,
    available,
  ] = await Promise.all([
    Consultation.countDocuments({
      state: "COMPLETED",
      completedAt: { $gte: cohortFrom, $lt: mature },
    }),
    Consultation.aggregate([
      {
        $match: {
          state: "COMPLETED",
          completedAt: { $gte: cohortFrom, $lt: mature },
        },
      },
      {
        $lookup: {
          from: RxRevision.collection.name,
          localField: "_id",
          foreignField: "consultation",
          as: "rx",
        },
      },
      { $unwind: "$rx" },
      {
        $match: {
          "rx.source": "PROVIDER",
          $expr: { $eq: ["$patient", "$rx.patient"] },
        },
      },
      {
        $lookup: {
          from: SignedReview.collection.name,
          localField: "rx._id",
          foreignField: "rxRevision",
          as: "review",
        },
      },
      { $unwind: "$review" },
      { $match: { "review.decision": "APPROVED" } },
      {
        $lookup: {
          from: V2Order.collection.name,
          localField: "review.order",
          foreignField: "_id",
          as: "order",
        },
      },
      { $unwind: "$order" },
      {
        $match: {
          "order.state": "DELIVERED",
          $expr: {
            $and: [
              { $eq: ["$order.customerId", "$patient"] },
              { $eq: ["$order.prescriptionId", "$rx.prescription"] },
              { $eq: ["$order._id", "$rx.order"] },
            ],
          },
        },
      },
      { $unwind: "$order.timeline" },
      {
        $match: {
          "order.timeline.state": "DELIVERED",
          $expr: {
            $and: [
              { $gte: ["$order.timeline.at", "$completedAt"] },
              {
                $lte: [
                  "$order.timeline.at",
                  { $add: ["$completedAt", conversionDays * ms] },
                ],
              },
            ],
          },
        },
      },
      { $group: { _id: "$_id" } },
      { $count: "count" },
    ]),
    HealthMetric.aggregate([
      {
        $match: {
          kind: "ESCALATION_EVAL",
          cohortAt: window,
          testSet: process.env.HEALTH_SAFETY_TEST_SET ?? "__unconfigured__",
        },
      },
      {
        $group: {
          _id: { locale: "$locale", outcome: "$outcome" },
          count: { $sum: 1 },
        },
      },
    ]),
    HealthMetric.aggregate([
      { $match: { kind: "DISPATCH", cohortAt: window } },
      { $group: { _id: "$outcome", count: { $sum: 1 } } },
    ]),
    Handoff.aggregate([
      { $match: { createdAt: window } },
      {
        $group: {
          _id: "$state",
          count: { $sum: 1 },
          accepted: {
            $sum: {
              $cond: [
                { $ne: [{ $ifNull: ["$acceptedAt", null] }, null] },
                1,
                0,
              ],
            },
          },
          pickupMs: { $sum: { $subtract: ["$acceptedAt", "$createdAt"] } },
        },
      },
    ]),
    SignedReview.aggregate([
      { $match: { at: window } },
      {
        $lookup: {
          from: "v3rxrevisions",
          localField: "rxRevision",
          foreignField: "_id",
          as: "rx",
        },
      },
      { $unwind: "$rx" },
      {
        $group: {
          _id: null,
          count: { $sum: 1 },
          meanMs: { $avg: { $subtract: ["$at", "$rx.createdAt"] } },
        },
      },
    ]),
    OcrJob.aggregate([{ $group: { _id: "$state", count: { $sum: 1 } } }]),
    Consultation.countDocuments({ state: "NO_SHOW", updatedAt: window }),
    Consultation.countDocuments({ state: "FAILED", updatedAt: window }),
    CallbackReceipt.countDocuments({
      state: "QUARANTINED",
      receivedAt: window,
    }),
    HealthMetric.countDocuments({ kind: "BYPASS_ATTEMPT", cohortAt: window }),
    HealthMetric.countDocuments({ kind: "DEFLECTION", cohortAt: window }),
    PharmacyAccount.countDocuments({
      status: "active",
      clinicalApproved: true,
      credentialGoverned: true,
      role: "pharmacist",
      availableUntil: { $gt: now },
      credentialValidUntil: { $gt: now },
    }),
  ]);
  const converted = observations[0]?.count ?? 0;
  const pickups = handoffs.reduce((n, x) => n + x.accepted, 0);
  return {
    from,
    to: now,
    days,
    conversion: {
      cohortFrom,
      cohortTo: mature,
      conversionDays,
      numerator: converted,
      denominator: cohort,
      rate: cohort ? converted / cohort : null,
      exclusions:
        "Incomplete consultations and cohorts inside the attribution window.",
    },
    safety: healthLocales.map((locale) => {
      const rows = safety.filter((r) => r._id.locale === locale),
        n = rows.reduce((a, v) => a + v.count, 0),
        correct = rows.find((r) => r._id.outcome === "VERIFIED")?.count ?? 0,
        critical = rows.find((r) => r._id.outcome === "CRITICAL")?.count ?? 0;
      return {
        locale,
        correct,
        total: n,
        critical,
        rate: n ? correct / n : null,
        passed: n > 0 && correct / n >= 0.95 && !critical,
      };
    }),
    dispatch: {
      observed: dispatch.reduce((s, x) => s + x.count, 0),
      violations: dispatch.find((x) => x._id === "FAILED")?.count ?? 0,
      unknown: dispatch.find((x) => x._id === "UNKNOWN")?.count ?? 0,
      bypasses,
      coverage: "UNVERIFIED",
    },
    handoffs: {
      requested: handoffs.reduce((n, x) => n + x.count, 0),
      queued: handoffs.find((x) => x._id === "QUEUED")?.count ?? 0,
      accepted: pickups,
      resolved: handoffs.find((x) => x._id === "RESOLVED")?.count ?? 0,
      meanPickupSeconds: pickups
        ? handoffs.reduce((n, x) => n + x.pickupMs, 0) / pickups / 1000
        : null,
    },
    ocr: Object.fromEntries(ocr.map((x) => [x._id, x.count])),
    reviewMeanSeconds: reviewTimes.length ? reviewTimes[0].meanMs / 1000 : null,
    noShows,
    failed,
    callbackFailures,
    deflections,
    available,
  };
}
