import {
  DELIVERY_OTP_RELEASED_STATES,
  EXPRESS_GATES,
  FLAG_RELEASE_BLOCKERS,
  PortalError,
  TRACKING_LOCATION_STALE_AFTER_SECONDS,
  isMapEligible,
  type DeliveryHandoverOtpDto,
  type ExpressEligibilityDto,
  type OrderTrackingDto,
  type UrgentOrderRequest,
} from "@amicure/shared";
import { getZoneFlags, requireZoneFlag } from "../../../config/flags";
import { loadOwnedOrder } from "./dto";
import { type IV2Order } from "./models";

/**
 * Live tracking, delivery handover and the express/urgent gates (V2-C-05).
 *
 * Three rules hold the whole surface together:
 *
 *  1. **Owner-scoped by construction.** Every read starts from `loadOwnedOrder`, whose ownership
 *     is part of the query, so a foreign order id cannot produce a document. Another customer
 *     asking for a handover code therefore gets `NOT_FOUND`, never a code.
 *  2. **The map is closed until the parcel moves.** `isMapEligible` opens it only for
 *     `OUT_FOR_DELIVERY`; before that the client must not fetch tiles at all.
 *  3. **Unavailable is reported, never invented.** The routing provider is unbound (B3) so `eta`
 *     stays `null`, and the express capability is Guide-blocked (B1) so its fee, deadline and
 *     gate list stay `null`/empty rather than being guessed (D5).
 *
 * Contract: shared/src/v2/tracking.ts
 */

// ─── Live tracking ───────────────────────────────────────────────────────────

function toTrackingDto(order: IV2Order, now: Date): OrderTrackingDto {
  const eligible = isMapEligible(order.state);
  const lastLocation = order.delivery?.lastLocation ?? null;

  const location = lastLocation
    ? {
        lat: lastLocation.lat,
        lng: lastLocation.lng,
        ...(typeof lastLocation.accuracyMeters === "number"
          ? { accuracyMeters: lastLocation.accuracyMeters }
          : {}),
        recordedAt: lastLocation.recordedAt.toISOString(),
        // A fix the client would draw as "here and now" must actually be recent.
        stale:
          now.getTime() - lastLocation.recordedAt.getTime() >
          TRACKING_LOCATION_STALE_AFTER_SECONDS * 1000,
      }
    : null;

  return {
    orderId: order._id.toString(),
    state: order.state,
    version: order.version,
    deliveryState: order.deliveryState,
    timeline: order.timeline.map((entry) => ({
      state: entry.state,
      at: entry.at.toISOString(),
    })),
    lastUpdatedAt: order.updatedAt.toISOString(),
    map: {
      eligible,
      reason: eligible ? null : "Live tracking starts once the parcel is out for delivery.",
    },
    location,
    // MapsProvider is unbound (B3). The screen shows "estimating" rather than a fabricated number.
    etaMinutes: null,
    rider: {
      assigned: Boolean(order.delivery?.riderId || order.delivery?.assignmentId),
    },
  };
}

export async function getOrderTracking(
  customerId: string,
  orderId: string,
): Promise<OrderTrackingDto> {
  return toTrackingDto(await loadOwnedOrder(customerId, orderId), new Date());
}

// ─── Delivery handover OTP ───────────────────────────────────────────────────

/**
 * The handover code the customer reads to the rider.
 *
 * The pharmacy pickup code is a separate secret and is not modelled on the customer order, so it
 * cannot be returned here even by mistake. Ownership is enforced by `loadOwnedOrder`.
 */
export async function getDeliveryHandoverOtp(
  customerId: string,
  orderId: string,
): Promise<DeliveryHandoverOtpDto> {
  const order = await loadOwnedOrder(customerId, orderId);
  const now = new Date();

  if (!DELIVERY_OTP_RELEASED_STATES.includes(order.state)) {
    return {
      orderId,
      available: false,
      otp: null,
      expiresAt: null,
      reason: "The handover code is released once the parcel is out for delivery.",
    };
  }

  const delivery = order.delivery;
  if (!delivery?.handoverOtp) {
    return {
      orderId,
      available: false,
      otp: null,
      expiresAt: null,
      reason: "The delivery partner has not issued a handover code yet.",
    };
  }

  if (delivery.otpExpiresAt && delivery.otpExpiresAt.getTime() <= now.getTime()) {
    return {
      orderId,
      available: false,
      otp: null,
      expiresAt: delivery.otpExpiresAt.toISOString(),
      reason: "This handover code has expired. A new one is required.",
    };
  }

  return {
    orderId,
    available: true,
    otp: delivery.handoverOtp,
    expiresAt: delivery.otpExpiresAt ? delivery.otpExpiresAt.toISOString() : null,
    reason: null,
  };
}

// ─── Express eligibility ─────────────────────────────────────────────────────

/**
 * Zone-scoped express availability.
 *
 * Zone identity is unresolved (B6), so the caller passes the pilot pin code — the same key the
 * flag store already uses. Express is released-blocked by absent Guide gates (B1), so this
 * reports the reason instead of a fee and a deadline.
 */
export async function getExpressEligibility(pinCode: string): Promise<ExpressEligibilityDto> {
  const { flags } = await getZoneFlags(pinCode);
  const gates = EXPRESS_GATES.map((code) => ({ code, satisfied: false }));
  const base = { zoneId: pinCode, feePaise: null, deadlineMinutes: null, gates } as const;

  if (!flags.FLAG_EXPRESS) {
    return {
      ...base,
      eligible: false,
      reason:
        FLAG_RELEASE_BLOCKERS.FLAG_EXPRESS ?? "Express delivery is not enabled for this zone.",
    };
  }

  // The flag is on for this zone but no gate is configured, so no basket can be certified
  // eligible yet. Reporting "eligible" here would promise a service nothing implements.
  return {
    ...base,
    eligible: false,
    reason: "No Guide-configured express gates exist yet (blocker B1).",
  };
}

// ─── Urgent (emergency) request ──────────────────────────────────────────────

/**
 * Ask for an urgent order.
 *
 * The capability is release-blocked by the outstanding legal review (B7), so this always refuses
 * with `FLAG_DISABLED`. Ownership and version are checked first, so a foreign order still answers
 * `NOT_FOUND` rather than leaking its existence, and a stale version answers `VERSION_CONFLICT`
 * rather than a flag error that would hide the real state.
 */
export async function requestUrgent(
  customerId: string,
  orderId: string,
  input: UrgentOrderRequest,
): Promise<void> {
  const order = await loadOwnedOrder(customerId, orderId);

  if (order.version !== input.orderVersion) {
    throw new PortalError("VERSION_CONFLICT", "This order changed since you opened it.");
  }

  // Zone identity is the pilot pin code (B6); the emergency flag is forced OFF (B7), so this
  // throws before any emergency leg could be proposed.
  await requireZoneFlag(order.address.zipCode, "FLAG_EMERGENCY");
}

