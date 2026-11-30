# V2 Consumer — Phase 5 Report: Live Tracking, Express Eligibility and Urgent Orders

**Base commit:** `b375353bc808f6a1ad1335b35ffbf3c9a192bb9e` (2026-11-15), working tree (uncommitted).
**Date:** 2026-11-20
**Plan:** `docs/v2/PLAN-CONSUMER.md` §3 Phase 5
**Design impact:** none. No frozen page, route, component or token changed (D1/D2 honoured).
Reuse-only wiring: the facade answers the routes `ROUTE-MAP.md` §4.1 already lists for V2-C-05, and
the existing `OrderStatusStepper` is fed the values it already renders — the client is untouched.

---

## 1. Objective

Turn the working Phase 4 order/payment core into a trackable one: register the realtime order-room
ownership predicate that Phase 4 deliberately left deny-all, emit the committed order/payment
changes on the order room, and expose the owner-scoped tracking read, the owner-only delivery
handover code, zone-scoped express eligibility and the urgent-order request.

Every one of those surfaces is bound by the same two rules as the rest of the V2 track: an
owner-scoped read can only ever produce the owner's data, and an unavailable capability is reported
as unavailable rather than filled in with an invented value (D5). The routing provider is unbound
(B3) so there is no ETA; the Guide is absent (B1) so there are no express gates, fees or deadlines;
the emergency legal review is outstanding (B7) so the urgent path always refuses.

## 2. Delivered

### 2.1 Additive shared contract — `shared/src/v2/tracking.ts`

Exported from the frozen barrel (`shared/src/v2/index.ts`). It is additive: no Phase 2/3/4 schema,
DTO or constant was redefined, and `V2_CONTRACT_VERSION` remains `v2-phase2`.

| Contents | Notes |
|---|---|
| `TRACKING_LOCATION_STALE_AFTER_SECONDS = 120` | Client freshness bound (not a Guide threshold) |
| `ORDER_MAP_ELIGIBLE_STATES = ["OUT_FOR_DELIVERY"]` + `isMapEligible(state)` | The map is opened only once the parcel has actually moved |
| `TrackingLocationDtoSchema` | `lat`/`lng` bounded to the globe, optional `accuracyMeters`, `recordedAt`, computed `stale` |
| `OrderTrackingDtoSchema` | `orderId`, `state`, `version`, `deliveryState`, `timeline[]`, `lastUpdatedAt`, `map {eligible, reason}`, `location` (nullable), `etaMinutes` (nullable), `rider {assigned}` |
| `DELIVERY_OTP_RELEASED_STATES = ["OUT_FOR_DELIVERY"]` | The handover code is released only from dispatch |
| `DeliveryHandoverOtpDtoSchema` | `available`, `otp` (nullable), `expiresAt` (nullable), `reason` (nullable) |
| `ExpressEligibilityQuerySchema` | Zone key is the pilot pin code (B6), 4..10 chars |
| `EXPRESS_GATES: readonly string[] = []` | Published **empty** until the Guide defines them (B1) |
| `ExpressEligibilityDtoSchema` | `zoneId`, `eligible`, `feePaise` (nullable), `deadlineMinutes` (nullable), `gates[]`, `reason` |
| `URGENT_REASONS: readonly {code,label}[] = []` | Guide-defined reason vocabulary is absent (B1) |
| `UrgentOrderRequestSchema` | `orderVersion` (positive int) + optional `reason` bounded by `ORDER_REASON_MAX_LENGTH` |

Two shapes are deliberately **absent**: the pharmacy pickup code is not modelled anywhere on the
consumer surface, so no consumer projection can leak it; and the express/urgent fee, deadline, gate
and reason values stay empty/null rather than being guessed.

### 2.2 Order model — delivery facts on the consumer order (`server/src/modules/v2/orders/models.ts`)

`IV2OrderDelivery` + `V2OrderDeliverySchema` were added to `IV2Order`, and a `delivery` field
(default `null`) to `V2OrderSchema`:

```
delivery: {
  assignmentId, riderId,
  handoverOtp,          // the customer → rider code
  otpExpiresAt,
  lastLocation: { lat, lng, accuracyMeters?, recordedAt } | null
} | null
```

These are facts the **delivery-partner side** will write once the Rider portal exists; the consumer
side only reads them. `handoverOtp` is the customer→rider code only — the pharmacy pickup code is a
different secret and is intentionally not modelled on the customer order at all. `lastLocation` is
the REST-authoritative last known fix, which is what makes polling recovery work after a realtime
gap (`REALTIME_GAP_POLICY`).

### 2.3 Tracking / express / urgent service — `server/src/modules/v2/orders/tracking.service.ts`

| Function | Behaviour |
|---|---|
| `getOrderTracking(customerId, orderId)` | `loadOwnedOrder` → `OrderTrackingDto`. The map is `eligible` only for `OUT_FOR_DELIVERY` (`isMapEligible`); `location` is `null` until a fix is published; the fix's `stale` flag is computed against the 120-second bound; `etaMinutes` is **always `null`** (MapsProvider unbound, B3); `rider.assigned` reflects a rider/assignment id |
| `getDeliveryHandoverOtp(customerId, orderId)` | Owner-scoped. Before `OUT_FOR_DELIVERY` → `{available:false, reason:"…released once the parcel is out for delivery."}`; released but not issued → `available:false`; expired → `available:false` with `expiresAt`; otherwise `{available:true, otp, expiresAt}` |
| `getExpressEligibility(pinCode)` | `getZoneFlags(pinCode)`. Flag off → ineligible with the `FLAG_RELEASE_BLOCKERS.FLAG_EXPRESS` reason; flag on but no gate configured → **still ineligible** with "No Guide-configured express gates exist yet (blocker B1)." `feePaise`/`deadlineMinutes` are always `null` and `gates` is `EXPRESS_GATES` |
| `requestUrgent(customerId, orderId, input)` | `loadOwnedOrder` (foreign id → `NOT_FOUND`) → version check (`VERSION_CONFLICT`) → `requireZoneFlag(order.address.zipCode, "FLAG_EMERGENCY")`, which throws `FLAG_DISABLED` because the flag is release-blocked (B7). Order of checks matters: a foreign order answers `NOT_FOUND` and a stale version answers `VERSION_CONFLICT` rather than being masked by a flag error |

The order-of-checks in `requestUrgent` is the point: "not yours", "you are looking at an old
screen" and "this capability is switched off" are three different facts and must stay distinct.

### 2.4 Realtime wiring — `server/src/modules/v2/orders/realtime.ts`

Two responsibilities, both kept out of the order/payment services:

- **Ownership predicate.** `registerOrderRealtimeAccess()` binds `setOrderAccessPredicate` so a
  socket can only join `order:<id>` when `loadOwnedOrder` succeeds for that actor. Any other portal
  is denied and the order service is never consulted. The transport still ships deny-all; this is
  the module that fills the slot.
- **Post-commit emission.** `emitOrderUpdated`, `emitOrderStateChanged` and `emitPaymentUpdated`
  build the frozen envelope and emit to the customer order room. `seq` is the order's `version`,
  which already increments on every guarded write, so ordering cannot regress. A transport failure
  is logged and swallowed (`logger.warn`) — a realtime hiccup is a monitoring problem and REST stays
  authoritative, exactly like the audit writer.

`registerOrderRealtimeAccess()` is called in `server/src/index.ts` immediately after
`attachRealtime(httpServer)`.

### 2.5 Post-commit emissions added to the existing services

| File | Emits added |
|---|---|
| `orders/order.service.ts` | `createOrderInternal` → `emitOrderUpdated`; `cancelOrder`, `rejectOrder`, `expirePaymentHolds`, `confirmReroute`, `consentPartial` → `emitOrderStateChanged` + `emitOrderUpdated` (expiry/refund paths emit the state change where a state changed) |
| `orders/payment.service.ts` | `handleRazorpayWebhook` (only when the outcome is `APPLIED`) → `emitPaymentUpdated` with the **reloaded** order so the emitted `seq` is the committed version; `issueRefund` → `emitPaymentUpdated` |
| `orders/payment.service.ts` | `getPaymentStatus` and the emit now share one `toPaymentStatusDto(order, payment)` builder, so the socket payload and the polled read can never disagree |

### 2.6 Facade wiring — `server/src/modules/v2/customer/routes.ts`

Four handlers appended to the existing customer facade (before `return router;`). Still one router
tree, one auth mechanism.

| Method | Path | Auth | Capability |
|---|---|---|---|
| `GET` | `/orders/:id/tracking` | bearer | `order.read.own` |
| `GET` | `/orders/:id/delivery-otp` | bearer | `order.read.own` |
| `GET` | `/express/eligibility` | bearer | `order.create` |
| `POST` | `/orders/:id/urgent` | bearer | `order.read.own` (202) |

Notes:

- The urgent request is gated by `order.read.own`, the same capability the other order-scoped
  customer mutations use; it is a request against an existing own order, not a new order.
- The handover-code endpoint is owner-scoped by construction — another customer asking for the same
  order id gets `NOT_FOUND`, never a code.

## 3. Contract documents updated

| Document | Change |
|---|---|
| `docs/v2/ROUTE-MAP.md` | the four V2-C-05 rows in §4.1 → `IMPLEMENTED`; `/customer` namespace status updated |
| `docs/v2/SHARED-BACKEND-CONTRACT.md` | §5 realtime note updated — the order-room predicate is now **registered** (Phase 5), not deny-all; §6 `maps` row records that Phase 5 keeps ETA honest while the provider is unbound |
| `docs/v2/DEPENDENCIES.md` | §4 realtime rows (predicate → `IMPLEMENTED`, emissions added), §3 live-tracking/express/urgent rows, §1 customer facade row; `Last updated` → Phase 5 |
| `docs/API.md` | new **§15 API v2 — Consumer Live Tracking, Express and Urgent (Phase 5)**; §14 "Not yet available" narrowed to Phase 6/7 |
| `docs/PROGRESS.md` | Phase 5 row → `✅ COMPLETE` with the measured results and the carried blockers |

## 4. Verification

| Gate | Command | Result |
|---|---|---|
| Lint | `npm run lint` | PASS — 0 errors, monorepo |
| Types | `npm run typecheck` | PASS — client, server, shared |
| Tests (server) | `npx vitest run server` | PASS — **173 / 173** across 22 files |
| Tests (shared) | `npm run test:shared` | PASS — **15 / 15** across 3 files |
| Tests (client) | `npm run test:client` | PASS — 27 / 27 across 5 files |
| Build (server) | `npm run build:server` | PASS |

Server tests before Phase 5: **151** across 19 files. After: **173** across 22 files (+22, +3 files).
Shared tests before: **8** across 2 files. After: **15** across 3 files (+7, +1 file).

New/updated suites:

| Suite | Tests | What it pins |
|---|---|---|
| `shared/src/v2/tracking.test.ts` | 7 | map eligibility is `OUT_FOR_DELIVERY`-only and a fresh fix is not stale; out-of-globe coordinates are rejected; the tracking DTO is honest while the map is closed (all-null); `DELIVERY_OTP_RELEASED_STATES`; the express query is keyed by pin code and `EXPRESS_GATES === []`; the urgent request is bound to an order version and `URGENT_REASONS === []` |
| `server/src/modules/v2/orders/tracking.service.test.ts` | 12 | the map stays closed (and `location`/`etaMinutes` stay null) before dispatch and opens only at `OUT_FOR_DELIVERY`; a fix older than the bound is `stale`; the handover code is withheld before dispatch, released after, and withheld again once expired; a foreign customer gets `NOT_FOUND`; express reports the blocker when the flag is off and still refuses when the flag is on with no gate (B1); `requestUrgent` returns `NOT_FOUND` for a foreign order and `VERSION_CONFLICT` for a stale version **without** consulting the flag, then `FLAG_DISABLED` when the flag is evaluated |
| `server/src/modules/v2/orders/realtime.test.ts` | 4 | the bound predicate allows the owner, denies a foreign order and denies another portal without a lookup; `v2:order.state_changed`/`v2:order.updated`/`v2:payment.updated` carry the order room and `seq = version`; a transport failure never throws out of an emit |
| `server/src/modules/v2/customer/routes.tracking.test.ts` | 6 | unauthenticated tracking → 401 with the service untouched; `?pinCode=` missing → 400 `VALIDATION_ERROR`; a missing `orderVersion` on urgent → 400; a well-formed urgent request → 202 and reaches the service; the tracking/express reads pass through the service result |

### 4.1 Exit evidence from the plan

| # | Exit evidence (PLAN §3 Phase 5) | Status | Evidence |
|---|---|---|---|
| 1 | Sequence gaps and out-of-order events | PASS (server half) | `realtime.test.ts` pins that every emit carries the order room and `seq` = the order's `version`, which increments on every guarded write, so a later event can never carry a smaller sequence. Client-side gap recovery is the frozen `REALTIME_GAP_POLICY` (`refetch_and_poll`, `restIsAuthoritative`) — Phase 2 transport, not re-implemented here |
| 2 | Map visibility | PASS | `tracking.service.test.ts` — the map is closed (and the client is told why) before dispatch and opens only at `OUT_FOR_DELIVERY`; the map stays closed in every earlier state |
| 3 | Another customer requesting an OTP | PASS | `tracking.service.test.ts` — a foreign order id yields `NOT_FOUND`; `realtime.test.ts` — the same predicate denies a foreign order room |
| 4 | Stale GPS | PASS | `tracking.service.test.ts` — a fix older than `TRACKING_LOCATION_STALE_AFTER_SECONDS` is reported `stale: true`; a fresh fix is `stale: false` |
| 5 | Every configured express gate | **NOT APPLICABLE (B1)** | `EXPRESS_GATES` is empty because the Guide is absent (B1). There is no configured gate to exercise, so the test pins the **empty** gate list and the ineligible result rather than a fictional gate. Recorded, not fabricated |
| 6 | Rejection of customer self-confirmation | PASS | `tracking.service.test.ts` — the emergency/urgent path always refuses (`FLAG_DISABLED`, B7), so a customer cannot self-confirm an emergency; the handover code is a **read** endpoint only, so a customer cannot mark their own order delivered |

**Not run / not claimed** (and not reported as passing):

- Any DB-backed exercise. No Docker, MongoDB or Redis is available in this environment (recorded in
  Phases 1–4), so every Phase 5 suite is unit-level with mocked models — see D6.
- A real end-to-end realtime run (a real socket joining `order:<id>` over the Redis adapter). The
  predicate and the emits are pinned at the module boundary; the transport itself is covered by the
  Phase 2 `realtime/server.test.ts`.
- A real ETA or map render: `MapsProvider` stays unbound (B3), so `etaMinutes` is asserted to be
  `null` rather than produced.
- A real rider writing `delivery.lastLocation` / `handoverOtp`: the Rider portal does not exist, so
  those fields are exercised with fixtures.
- Express and emergency **enabled** end to end: both are release-blocked (B1 for express gates, B7
  for emergency), so only the refusing paths are asserted.

## 5. Deviations from the plan

1. **The `delivery` facts live on the consumer order.** The Rider portal does not exist yet, so
   Phase 5 models the delivery facts the consumer reads as fields the rider portal will later write.
   This is documented on `IV2OrderDelivery`; it keeps the consumer read owner-scoped without
   inventing a rider-side collection that no ticket owns.
2. **The zone key for express is the pilot pin code.** Zone identity is still unresolved (B6), and
   the flag store already keys on the pin code, so express eligibility reuses it rather than
   introducing a second zone concept.
3. **`requestUrgent` refuses by design.** The emergency capability is release-blocked by the
   outstanding legal review (B7). The endpoint exists, validates ownership and version, and then
   refuses with `FLAG_DISABLED`; it never proposes an emergency leg.
4. **Emissions are best-effort.** An emit failure is logged, never propagated — REST remains
   authoritative, matching `REALTIME_GAP_POLICY`.
5. **`seq` reuses the order `version`.** No new sequence counter was introduced; the guarded-write
   version already provides a monotonic per-order sequence.
6. **Contract additions are additive.** `tracking.ts` extends the frozen barrel; `V2_CONTRACT_VERSION`
   and every earlier schema are unchanged.
7. **The client is untouched.** The existing `OrderStatusStepper` renders the `state`/`timeline`
   values the new tracking DTO already carries; no new component or route was added (D1/D2).

## 6. Blockers carried forward

| ID | Blocker | Effect on the consumer build |
|---|---|---|
| B1 | Guide + Build Plan absent | `EXPRESS_GATES`, express fee/deadline and `URGENT_REASONS` stay empty/null; express reports ineligible |
| B3 | Provider credentials unverified | `MapsProvider` stays unbound, so `etaMinutes` is `null` and there is no live ETA or map; rider location is a fixture |
| B6 | Zone key undecided | Express eligibility resolves against the pilot pin code as the zone key |
| B7 | Emergency legal review outstanding | `FLAG_EMERGENCY` stays OFF; `requestUrgent` always refuses |
| — | Rider portal not built | `delivery.*` fields are written by the future Rider portal; Phase 5 reads them from fixtures |
| — | No Docker/Redis/MongoDB locally | Every Phase 5 test is unit-level with mocks; DB-backed and staging runs remain unrun |

**No secret, key or OTP value was copied into any file, log or report.** The delivery handover code
is never logged (it is a redacted field name) and never leaves the owner's own read.

## 7. Handoff to Phase 6

Phase 6 (saved templates and pairwise DDI) starts from a trackable order core:

- The realtime order room is now reachable by the owning customer and carries `v2:order.updated`,
  `v2:order.state_changed` and `v2:payment.updated`; add `v2:prescription.updated` when the
  Pharmacist review decision endpoint exists.
- `delivery.location` (the rider→customer location event) is defined in the transport contract but
  has no producer yet; it belongs to the Rider portal.
- Express and emergency remain release-blocked (B1/B7); bind the Guide gates before turning either
  flag on.
- Bind `MapsProvider` when B3 credentials exist, then replace the null ETA with a real one.
