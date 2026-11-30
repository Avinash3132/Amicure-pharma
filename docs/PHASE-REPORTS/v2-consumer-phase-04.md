# V2 Consumer — Phase 4 Report: Orders, Prescriptions, Checkout and Payment Core

**Base commit:** `b375353bc808f6a1ad1335b35ffbf3c9a192bb9e` (2026-11-15), working tree (uncommitted).
**Date:** 2026-11-20
**Plan:** `docs/v2/PLAN-CONSUMER.md` §3 Phase 4
**Design impact:** none. No frozen page, route, component or token changed (D1/D2 honoured).
Reuse-only wiring: the facade answers the routes `ROUTE-MAP.md` §4.1 already lists for V2-C-04.

---

## 1. Objective

Build the transaction core of the customer portal on the Phase 2 implicit idempotency service
and the Phase 3 `validateCart` staleness token: idempotent single-store order creation with
atomic stock **and** slot reservation, the 15-minute payment hold, explicit COD versus online
state paths, customer prescription upload gated by the Rx state, Razorpay intent + raw-body
signature-verified deduplicated webhooks as the sole truth for online payment, idempotent refunds
bounded by capture, cancellation before packing, re-route confirmation, partial-item consent, and
late-capture handling that never revives an unfulfillable order.

The four state machines from `shared/src/v2/order.ts` are the only legal transitions; every state
change is an atomic conditional write that a concurrent writer can safely lose, because no
multi-document transaction is assumed (no local replica set).

## 2. Delivered

### 2.1 Additive shared contract — `shared/src/v2/checkout.ts`

Exported from the frozen barrel (`shared/src/v2/index.ts` line 28). It is additive: no Phase 2/3
schema, DTO or constant was redefined, and `V2_CONTRACT_VERSION` remains `v2-phase2`.

| Contents | Notes |
|---|---|
| `ORDER_REASON_MAX_LENGTH = 300` | Free-text reason bound, reused by cancel/reroute/consent |
| `OrderAddressSnapshotSchema` | The immutable delivery snapshot stored on the order |
| `CreateOrderRequestSchema` | `storeId`, `addressId`, `paymentMethod`, `items` (`.min(1).max(MAX_ITEMS_PER_ORDER)`), **required** `cartVersion` (non-negative int), nullable optional `slotId` |
| `OrderListQuerySchema` | `limit` 1..50, opaque `cursor` |
| `OrderListResponseDtoSchema` | `PaginatedSchema(OrderSummaryDtoSchema)` |
| `CancelOrderRequestSchema`, `ConfirmRerouteRequestSchema`, `PartialConsentRequestSchema` | Optimistic `orderVersion` on reroute/consent |
| `PrescriptionUploadRequestSchema` | `orderId?`, `fileName`, `declaredMimeType`, `contentBase64` |
| `WEBHOOK_SIGNATURE_HEADER = "x-razorpay-signature"` | The header the webhook route authenticates on |
| `ORDER_CANCELABLE_STATES` + `canCustomerCancel()` | `PENDING_PRESCRIPTION`, `PENDING_PAYMENT`, `PLACED`, `ACCEPTED` |
| `ORDER_PAYABLE_STATES` + `canCustomerPay()` | Razorpay only, state `PENDING_PAYMENT`, payment `PENDING`/`FAILED` |
| `ORDER_CUSTOMER_ACTIONS` | The server-computed action vocabulary surfaced on the order DTO |

The required `cartVersion` is the load-bearing field: an order cannot be created from a cart the
server has not just revalidated.

### 2.2 V2 order collections — `server/src/modules/v2/orders/models.ts`

Portal scoping and the four state machines cannot be expressed by the V1 `orders` document (a
single `status` column — defect V2-C-01-05). V1 rows are left untouched; V2 rows carry
`schemaVersion: 2` and `portal: "customer"`.

| Model | Purpose |
|---|---|
| `V2Order` | items, server-owned totals, `state`, `paymentState`, `deliveryState`, `paymentMethod`, `requiresPrescription`, `prescriptionId`, `version`, `cartVersion`, `slotId`/`slot`, immutable `address` snapshot, `reservation`, `timeline`, `offer`, `holdExpiresAt`, `refundDuePaise`, `cancelReason`. Indexes `{customerId, portal, createdAt:-1}`, `{state, holdExpiresAt}`, `{customerId, cartVersion}` |
| `V2Prescription` | `storageKey` (private), `status`, `reviewedOrderVersion` |
| `V2Payment` | **unique index on `orderId`** — makes a repeated webhook upsert idempotent by construction |
| `V2WebhookEvent` | `key` (unique dedupe key), `outcome: APPLIED \| IGNORED \| UNMATCHED` |

`IV2OrderOffer` deliberately carries **no** store/distance/ETA — geo is unbound (B3), so a re-route
offer exists without inventing a distance or an ETA.

### 2.3 Order service — `server/src/modules/v2/orders/order.service.ts`

| Function | Behaviour |
|---|---|
| `createOrder` | Wraps `withIdempotency<OrderDetailDto>` and returns `{ statusCode: 201, body }`, so a retried `POST /orders` replays the stored result instead of reserving twice |
| `createOrderInternal` | Store must be active else `NOT_FOUND`; address must be owned else `NOT_FOUND`; runs `validateCart`; `VERSION_CONFLICT` when the body `cartVersion` ≠ the revalidated one; `STOCK_INSUFFICIENT` with per-line details; reserves **every** line and releases the already-reserved ones on the first failure; optional slot via `getSlot` + `reserveSlotLoad`, else `SLOT_UNAVAILABLE`; picks the start state (`requiresPrescription → PENDING_PRESCRIPTION`, razorpay → `PENDING_PAYMENT`, else `PLACED`); sets `holdExpiresAt` only while waiting; audits `inventory.reserved` then `order.created` |
| `listOrders` | Opaque base64url cursor over `createdAt|id` |
| `getOrderDetail` | Ownership lives in the query (`loadOwnedOrder`) → another customer's id is `NOT_FOUND` |
| `cancelOrder` | Refund-before-state-change, then a single conditional `findOneAndUpdate`, then `releaseOrderReservation` |
| `rejectOrder` | Pharmacist-driven reject path (`APPLY` of the reject decision) |
| `expirePaymentHolds(now?)` | Finds ≤100 `{portal:"customer", state: holdable, holdExpiresAt:{$ne:null,$lte:now}}`, claims each with a per-order conditional update, releases stock + slot, audits `order.expired`; returns `{ expired, released }` |
| `confirmReroute`, `consentPartial`, `releaseFromRxGate` | Version-guarded customer commands |
| `releaseOrderReservation` (exported), `releaseReservation` (private) | Guarded, idempotent reverse of the reserve step |

### 2.4 DTO projection — `server/src/modules/v2/orders/dto.ts`

`loadOwnedOrder` scopes every order read by `{ _id, customerId, portal: "customer" }`.
`toOrderSummaryDto` / `toOrderDetailDto` are explicit allowlists (never a raw document), and the
detail DTO carries `allowedActions` computed server-side by `allowedActionsFor(order)` from the
frozen rule set — the client never derives what it may do.

### 2.5 Payment service — `server/src/modules/v2/orders/payment.service.ts`

Truth rule: **raw-body signature verification plus deduplicated webhooks decide online payment
state.** The browser callback only ever shows "Confirming payment".

| Function | Behaviour |
|---|---|
| `publicKeyId()` | The publishable key id from the provider seam (never the secret) |
| `createPaymentIntent` | Ownership; `VERSION_CONFLICT` on version mismatch; razorpay-only; order must be `PENDING_PAYMENT`; `PAYMENT_HOLD_EXPIRED` when the hold passed; calls `getPaymentProvider().createIntent(...)`; upserts `V2Payment`; audits `payment.intent_created` |
| `getPaymentStatus` | Owner-scoped; `confirming = razorpay && paymentState ∈ {PENDING, AUTHORIZED}` |
| `refundablePaise` | `capturedPaise − refundedPaise`, never negative |
| `issueRefund` | Wraps `assertRefundWithinCapture` → `REFUND_EXCEEDS_CAPTURE`; requires `providerPaymentId` else `PAYMENT_NOT_CAPTURED`; idempotency key `refund:${orderId}:${refunds.length + 1}`; `$push` the refund + `$set {refundedPaise, state}`; audits `refund.issued` |
| `handleRazorpayWebhook` | Signature verified **first** (else `FORBIDDEN`); `RazorpayWebhookSchema.safeParse`; dedupe via `V2WebhookEvent.create` (duplicate key, code 11000 → `{outcome:"DUPLICATE"}`); unhandled event → `IGNORED` |
| `applyWebhook` | Captured/authorized: if the order is already `EXPIRED`/`CANCELLED`/`REJECTED` → `$inc refundDuePaise` + audit `payment.captured_after_expiry` (the order is **not** revived); otherwise set payment state, and on captured-from-`PENDING_PAYMENT` move the order to `PLACED`, clear the hold, push timeline, `$inc version`; failed → payment `FAILED`, order stays `PENDING_PAYMENT`; refund events update the ledger only |

Any provider call is on the seam (`server/src/providers/index.ts`). An unbound provider throws
`PROVIDER_NOT_CONFIGURED` (503) and nothing is recorded — no fabricated success.

### 2.6 Prescription service — `server/src/modules/v2/orders/prescription.service.ts`

| Function | Behaviour |
|---|---|
| `validateUpload` | Declared MIME must be in the allowlist, size must be within `MIN..MAX`, and `detectPrescriptionMime(buffer)` (magic bytes) must **equal** the declared type — a renamed executable or a PNG declared as PDF is rejected before anything is stored |
| `uploadPrescription` | `getStorageProvider().putObject(...)` + `createSignedDownloadUrl(...)`; unbound → `PROVIDER_NOT_CONFIGURED`, nothing recorded; creates `V2Prescription` `PENDING_REVIEW`; links `prescriptionId` and `$inc version`; audits `prescription.uploaded` |
| `getPrescriptionStatus` | Owner-scoped status DTO |
| `applyReviewDecision` | The pharmacist decision path (consumer-side): prescription must be `PENDING_REVIEW`/`UPLOADED` else `CONFLICT`; `VERSION_CONFLICT` on a stale `orderVersion`; reject requires a canonical `reason` (else `VALIDATION_ERROR`) then `rejectOrder`; approve sets `APPROVED` then `releaseFromRxGate` |

### 2.7 Reused primitives (narrow additions)

| File | Addition |
|---|---|
| `server/src/modules/inventory/service.ts` | `releaseStock(pharmacyId, medicineId, quantity)` — the guarded reverse of `reserveStock`: filter `reservedQuantity: { $gte: quantity }`, update `{ $inc: { reservedQuantity: -quantity } }`; non-positive quantity → `INVALID_QUANTITY` |
| `server/src/modules/delivery/service.ts` | `getSlot`, `reserveSlotLoad(slotId, qty=1)` (`isActive: true` + `$expr: { $lte: [{$add:["$currentLoad", qty]}, "$capacity"] }` — a single conditional write, null = full), `releaseSlotLoad(slotId, qty=1)` (`currentLoad: {$gte: qty}` guard) |

Both reverse operations are single conditional updates, so a concurrent double-release loses
safely instead of driving a counter negative. The pre-existing `incrementSlotLoad` is left alone;
its comment records that it needs a replica set.

### 2.8 Hold sweeper — `server/src/modules/v2/orders/hold-sweeper.ts`

The 15-minute hold must actually end, or reserved stock is stranded. A minimal periodic tick calls
`expirePaymentHolds()`; it is disabled under `NODE_ENV=test` and the timer is `unref()`d so it
never blocks process exit. Wired in `server/src/index.ts` after `attachRealtime(httpServer)`.

### 2.9 Facade wiring — `server/src/modules/v2/customer/routes.ts`

Phase 4 handlers are appended to the existing customer facade (before `return router;`). Still one
router tree, one auth mechanism.

| Method | Path | Auth | Capability |
|---|---|---|---|
| `POST` | `/orders` | bearer | `order.create` + `Idempotency-Key` |
| `GET` | `/orders` | bearer | `order.read.own` |
| `GET` | `/orders/:id` | bearer | `order.read.own` |
| `POST` | `/orders/:id/cancel` | bearer | `order.read.own` |
| `POST` | `/orders/:id/reroute/confirm` | bearer | `order.read.own` |
| `POST` | `/orders/:id/partial-consent` | bearer | `order.read.own` |
| `POST` | `/prescriptions` | bearer | `prescription.upload` (201) |
| `GET` | `/prescriptions/:id` | bearer | `prescription.upload` |
| `POST` | `/payments/intent` | bearer | `order.create` + `Idempotency-Key` (201) |
| `GET` | `/payments/:orderId` | bearer | `order.read.own` |
| `POST` | `/webhooks/razorpay` | **none** | raw body + `x-razorpay-signature` |

Notes:

- There is **no dedicated `pay` capability** in the frozen matrix, so the intent endpoint is gated
  by `order.create` (the capability that owns the order lifecycle) and the status read by
  `order.read.own`. The reason is recorded in the route comment rather than a new capability being
  invented.
- The webhook route is deliberately **not** behind `authenticatePortal`: the caller is Razorpay and
  the signature is the authentication. It reads `req.rawBody`, which `express.json({ verify })`
  already preserves for exactly this purpose.

## 3. Contract documents updated

| Document | Change |
|---|---|
| `docs/v2/SHARED-BACKEND-CONTRACT.md` | §4 invariants 10–12 marked implemented; §6 provider row for `payment`/`storage` moves to **registered by Phase 4**; §5 order-room predicate still deny-all |
| `docs/v2/DEPENDENCIES.md` | Commerce rows (`payment provider`, `refunds`, `prescription upload/review`, order/leg reservation, delivery slots) moved to `IMPLEMENTED` or `BLOCKED`/`PARTIAL` with their real evidence; `Last updated` → Phase 4 |
| `docs/API.md` | new **§14 API v2 — Consumer Orders, Prescriptions and Payments (Phase 4)** endpoint table + the refund/webhook rules |
| `docs/PROGRESS.md` | Phase 4 row → `✅ COMPLETE` with the measured results and the carried blockers |

## 4. Verification

| Gate | Command | Result |
|---|---|---|
| Lint | `npm run lint` | PASS — 0 errors, monorepo |
| Types | `npm run typecheck` | PASS — client, server, shared |
| Tests (server) | `npx vitest run server` | PASS — **151 / 151** across 19 files |
| Tests (shared) | `npm run test:shared` | PASS — 8 / 8 across 2 files |
| Build (server) | `npm run build:server` | PASS |

Server tests before Phase 4: **108** across 14 files. After: **151** across 19 files (+43, +5 files).
Shared tests before: **2**. After: **8** (+6, +1 file).

New/updated suites:

| Suite | Tests | What it pins |
|---|---|---|
| `shared/src/v2/checkout.test.ts` | 6 | `CreateOrderRequestSchema` requires `cartVersion`; the 1..50 item bound (empty rejected, 51 rejected); `OrderListQuerySchema` cap 50; `PartialConsentRequestSchema` positive version; `canCustomerCancel` true for all 4 cancelable states and false for all 6 others; `canCustomerPay` true only for razorpay `PENDING_PAYMENT` with `PENDING`/`FAILED`, false for `cod`, `CAPTURED`, `PENDING_PRESCRIPTION`, `PLACED` |
| `server/src/modules/v2/orders/payment.service.test.ts` | 10 | invalid signature → `FORBIDDEN` and nothing recorded; duplicate event → `DUPLICATE`, no order write; unhandled event → `IGNORED`, no payment write; captured-after-expiry → `$inc refundDuePaise: 4500` + audit `payment.captured_after_expiry`, order state untouched; capture from `PENDING_PAYMENT` → `$set {paymentState:"CAPTURED", state:"PLACED", holdExpiresAt:null}`; failed payment leaves the order `PENDING_PAYMENT`; `refundablePaise` arithmetic; refund over capture → `REFUND_EXCEEDS_CAPTURE` with no provider call; never-captured (`capturedPaise: 500`, `providerPaymentId: null`) → `PAYMENT_NOT_CAPTURED`; partial refund → `$set {refundedPaise, state:"PARTIALLY_REFUNDED"}` |
| `server/src/modules/v2/orders/prescription.service.test.ts` | 12 | real PNG accepted (`contentType: "image/png"`); renamed executable → `VALIDATION_ERROR` with no `putObject`/create; PNG declared as PDF rejected; below-min-size rejected; storage unbound → `PROVIDER_NOT_CONFIGURED` with nothing recorded; foreign order → `NOT_FOUND`; non-Rx-gate order → `STATE_TRANSITION_INVALID`; review reject without a reason → `VALIDATION_ERROR`; stale `orderVersion` → `VERSION_CONFLICT`; approve → `$set {status:"APPROVED"}` + `releaseFromRxGate`; reject → `rejectOrder(..., "ILLEGIBLE", ...)`; already-reviewed → `CONFLICT` |
| `server/src/modules/v2/orders/order.service.test.ts` | 9 | a completed create replayed does not reserve again; cart-version mismatch → `VERSION_CONFLICT` **and** the idempotency key is released; not-orderable → `STOCK_INSUFFICIENT` with per-line details; a second-line reserve failure releases exactly the first line **once**; online order → 201 `PENDING_PAYMENT` with a `holdExpiresAt` Date and audit `order.created`; Rx order → `PENDING_PRESCRIPTION` with `upload_prescription` (not `pay`) in `allowedActions`; `expirePaymentHolds` race → `expired === 1`, 1 audit, 1 `releaseStock`, 1 `releaseSlotLoad`; `releaseOrderReservation` releases 2 lines + the slot; `cancelOrder` on `PACKED` → `STATE_TRANSITION_INVALID` |
| `server/src/modules/v2/customer/routes.checkout.test.ts` | 5 | missing `Idempotency-Key` on `POST /orders` → 400 `VALIDATION_ERROR` with the service never called; with a key → 201 passthrough and `createOrder` receives the key; 51-item body → 400; unauthenticated `GET /orders` → 401; the webhook is unauthenticated and forwards a `Buffer` raw body + the signature header, returning `{received:true, outcome}` |
| `server/src/modules/delivery/service.test.ts` | 4 | `reserveSlotLoad` issues the exact capacity `$expr` filter (`isActive: true`) and returns `null` when full; `releaseSlotLoad` issues the `$gte` guard; null returns |
| `server/src/modules/inventory/service.test.ts` *(updated)* | 7 | the release path uses the `$gte` guard filter; a guard that matches nothing returns `null`; a non-positive release rejects before touching the DB |

### 4.1 Exit evidence from the plan

| # | Exit evidence (PLAN §3 Phase 4) | Status | Evidence |
|---|---|---|---|
| 1 | Concurrent stock/slot tests | PASS | `delivery/service.test.ts` asserts the single conditional capacity `$expr` for the slot claim and the `$gte` guard for release; `inventory/service.test.ts` asserts the guarded stock release; `order.service.test.ts` proves a second-line reserve failure releases exactly the first line once |
| 2 | Duplicate-create tests | PASS | `order.service.test.ts` — a completed create replays without reserving; `routes.checkout.test.ts` — `Idempotency-Key` is required and forwarded |
| 3 | Webhook tests | PASS | `payment.service.test.ts` — bad signature → `FORBIDDEN` (nothing recorded), duplicate → `DUPLICATE`, unhandled → `IGNORED`; `routes.checkout.test.ts` — raw `Buffer` body + signature header reach the handler unauthenticated |
| 4 | Rx-bypass tests | PASS | `prescription.service.test.ts` — magic-byte mismatch, size bound, unbound storage and non-Rx-gate order all refused; `order.service.test.ts` — an Rx order lands in `PENDING_PRESCRIPTION` with no `pay` action |
| 5 | Hold expiry / release | PASS | `order.service.test.ts` — `expirePaymentHolds` claims atomically under a race (1 expired, 1 audit, 1 release each); `releaseOrderReservation` releases 2 lines + the slot |
| 6 | Captured-after-expiry handling | PASS | `payment.service.test.ts` — capture after `EXPIRED` only `$inc`s `refundDuePaise` (4500) and audits `payment.captured_after_expiry`; the order is not revived |
| 7 | Refund arithmetic | PASS | `payment.service.test.ts` — `refundablePaise` math; partial refund sets `refundedPaise` + `PARTIALLY_REFUNDED`; over-capture → `REFUND_EXCEEDS_CAPTURE`; never-captured → `PAYMENT_NOT_CAPTURED` |
| 8 | Clinical approval must use the **real Pharmacist service** before the cross-portal flow is claimed passing | **NOT CLAIMED** | The consumer-side `applyReviewDecision` is fixture/consumer-side only. The pharmacist decision endpoint is owned by the Pharmacist prompt and is not built here, so the cross-portal approve/reject flow is **PARTIAL**, not passing |

**Not run / not claimed** (and not reported as passing):

- Any DB-backed exercise. No Docker, MongoDB or Redis is available in this environment (recorded
  in Phases 1–3), so every Phase 4 suite is unit-level with mocked models — see D6.
- A real Razorpay round trip (intent creation, real signature, real capture/refund). `RAZORPAY_*`
  credentials are unverified (B3), so the payment provider stays unbound and every provider call in
  the tests is a seam double.
- A real object-storage upload for prescriptions (B3): the storage provider stays unbound, and the
  `PROVIDER_NOT_CONFIGURED` path is what is asserted.
- The cross-portal prescription review flow (consumer approve/reject driven by the real Pharmacist
  service) — see exit evidence row 8.
- The `setOrderAccessPredicate` realtime registration: it remains **unbound (deny-all)**. Order
  ownership now exists, so Phase 5 can register it; leaving it unbound is the safe default and is
  recorded rather than silently deferred.

## 5. Deviations from the plan

1. **No multi-document transactions are assumed.** There is no local replica set, so every state
   change is a single atomic conditional write (`findOneAndUpdate` with `$expr`/field guards) that a
   concurrent writer can safely lose, and reservations are released with guarded, idempotent
   reverse operations. The new tests assert the exact filters, so a regression to read-then-write is
   caught.
2. **Order fees are zero.** The fee policy is Guide-sourced (B1) and is not invented; totals are the
   server-computed item subtotal until B1 is resolved.
3. **Prescription upload is a base64 JSON body, not multipart.** `PrescriptionUploadRequestSchema`
   carries `contentBase64`, and the service validates declared MIME, size and magic bytes. No new
   multipart parser was added (master-prompt-approved dependencies only).
4. **`POST /payments/intent` is gated by `order.create`.** The frozen capability matrix has no
   `pay` capability; inventing one would silently change the contract. The rationale is a route
   comment. If the matrix is later extended, this gate should be revisited.
5. **`V2Payment` has a unique index on `orderId`.** This is what makes a repeated webhook an upsert
   rather than a duplicate, and it is why dedupe can rely on it.
6. **Re-route offers carry no geo.** `IV2OrderOffer` has no store/distance/ETA because `MapsProvider`
   is unbound (B3); an offer exists without a fabricated distance or ETA.
7. **`expirePaymentHolds` is driven by a minimal sweeper.** The plan does not name a scheduler; the
   hold must actually expire, so a test-disabled, unref'd periodic tick was added rather than
   leaving the 15-minute hold unenforced.
8. **Contract additions are additive.** `checkout.ts` extends the frozen barrel; `V2_CONTRACT_VERSION`
   and every earlier schema are unchanged.

## 6. Blockers carried forward

| ID | Blocker | Effect on the consumer build |
|---|---|---|
| B1 | Guide + Build Plan absent | Order fees stay `0`; no Guide-sourced threshold is implemented |
| B3 | Provider credentials unverified | Razorpay, storage and maps stay unbound and throw `PROVIDER_NOT_CONFIGURED`; payment/storage tests use seam doubles; ETA fallback in Phase 3 is unchanged |
| B4 | `pharmacyScope` `'all'` and central-review least-privilege decision | Order/Rx portal scoping stays in the dedicated `V2Order*` collections; the legacy `orders` collection is untouched |
| B6 | Zone key undecided | Flags still resolve against the pilot pin code as the zone key |
| — | Pharmacist decision service not built | The cross-portal prescription approval flow stays PARTIAL (exit evidence row 8) |
| — | No Docker/Redis/MongoDB locally | Every Phase 4 test is unit-level with mocks; DB-backed and staging runs remain unrun |

**No secret, key or OTP value was copied into any file, log or report.** All placeholders read
`<CHANGE_ME…>`.

## 7. Handoff to Phase 5

Phase 5 (live tracking, express and urgent-order) starts from a working order/payment core:

- Register `setOrderAccessPredicate` in the realtime transport now that order ownership
  (`loadOwnedOrder`) exists; order-room access is deny-all until then.
- Emit `v2:order.updated` / `v2:order.state_changed` / `v2:payment.updated` after commit; REST
  remains authoritative.
- Express eligibility/deadline contracts are Guide-gated (B1) and stay disabled until the gates
  exist; the express dispatch trigger is `ACCEPTED`.
- The delivery OTP endpoint is owner-only; never expose pickup codes to the consumer UI.
- Bind `MapsProvider` when B3 credentials exist, then replace the Phase 3 straight-line ETA
  fallback.
- Replace the consumer-side `applyReviewDecision` fixture path with the real Pharmacist review
  service before the cross-portal flow is claimed passing.
