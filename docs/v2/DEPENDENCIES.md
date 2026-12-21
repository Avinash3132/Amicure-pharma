# Amicure Pharma V2 — Dependencies and Readiness

Tracks every cross-portal dependency against the readiness vocabulary:

| State | Meaning |
|---|---|
| `CONTRACT_ONLY` | the contract exists and is frozen; no implementation |
| `IMPLEMENTED` | code exists and its own unit/contract tests pass |
| `VERIFIED` | exercised against a real backend or service, with recorded evidence |
| `BLOCKED` | cannot progress without a human decision or an external prerequisite |

Last updated: 2026-11-30 (Consumer Phase 8 integration & client behavioral layer).

---

## 1. Portal surfaces

| Dependency | Owner | State | Evidence / note |
|---|---|---|---|
| Portal resolution from trusted Host | Consumer | IMPLEMENTED | `server/src/middleware/portal-context.ts`, `portal-context.test.ts` |
| Per-portal token authority (key, kid, audience, portal claim) | Consumer | IMPLEMENTED | `server/src/config/auth.ts`, `auth.test.ts` |
| Capability guard incl. pharmacist-only clinical boundary | Consumer | IMPLEMENTED | `server/src/middleware/portal-auth.ts`, `portal-auth.test.ts` |
| `/api/v2` facades + deny-by-default admin | Consumer | IMPLEMENTED | `server/src/modules/v2/routes.ts`, `routes.test.ts` |
| Customer facade endpoints | Consumer | IMPLEMENTED | `server/src/modules/v2/customer/*` — identity, catalog, stores, cart (Phase 3), orders, prescriptions and payments (Phase 4), live tracking, delivery handover code, express eligibility and urgent request (Phase 5), saved medicine templates and DDI checks (Phase 6), plus reminders, consent records and device-token registration (Phase 7); tests `customer/routes.test.ts`, `customer/routes.checkout.test.ts`, `customer/routes.tracking.test.ts`, `customer/routes.templates.test.ts`, `customer/routes.reminders.test.ts`, `v2/orders/*.test.ts` |
| Pharmacist facade endpoints | Pharmacist prompt | CONTRACT_ONLY | — |
| Rider facade + delivery transitions | Delivery Partner prompt | CONTRACT_ONLY | — |
| Admin facade + approvals/reconciliation | Admin prompt | CONTRACT_ONLY | deny-by-default until then |

## 2. Identity

| Dependency | Owner | State | Note |
|---|---|---|---|
| Access-token contract | Consumer | IMPLEMENTED | §2.1 of the contract |
| Refresh rotation, `__Host-` cookies, reuse revocation | Consumer | IMPLEMENTED | Phase 3 — `server/src/modules/v2/customer/identity.service.ts` (family-scoped reuse revocation), `identity.service.test.ts` |
| Portal-scoped V2 identity collections (`V2Customer*`) | Consumer | IMPLEMENTED | Phase 3 — `server/src/modules/v2/customer/models.ts`; scoping lives here, not in legacy `users` (B4) |
| Account/session/challenge `portal` field migration | Consumer | BLOCKED | B4 — `pharmacyScope` `'all'` least-privilege decision |
| `store_staff` ↔ `pharmacy_staff` migration | Consumer + Pharmacist | BLOCKED | B4 — must not upgrade unverified staff to `pharmacist` |
| Admin TOTP, idle/absolute limits, recovery codes | Admin prompt | CONTRACT_ONLY | `ADMIN_SESSION_LIMITS` published |

## 3. Commerce domain

| Dependency | Owner | State | Note |
|---|---|---|---|
| Order / payment / leg / delivery state machines | Consumer | IMPLEMENTED | `shared/src/v2/order.ts`; enforced by guarded commands in `v2/orders/order.service.ts` and `payment.service.ts` (Phase 4) |
| Money in paise | Consumer | IMPLEMENTED | `shared/src/v2/money.ts` |
| Error contract + `PortalError` | Consumer | IMPLEMENTED | `shared/src/v2/errors.ts`, `v2-error-handler.ts` |
| Idempotency ledger | Consumer | IMPLEMENTED | `server/src/modules/idempotency/*`; reused by `createOrder` and `createPaymentIntent` |
| Audit writer (append-only, redacting) | Consumer | IMPLEMENTED | `server/src/modules/audit/*` |
| Zone flags, default OFF, blocker-aware | Consumer | IMPLEMENTED | `shared/src/v2/flags.ts`, `server/src/config/flags.ts` |
| Inventory reserve/commit/release primitives | Consumer | IMPLEMENTED | `reserveStock` (pre-existing) + `releaseStock` guarded reverse added in Phase 4 (`inventory/service.ts`, `inventory/service.test.ts`) |
| Store ranking (fulfil-all → ETA → distance, never price) | Consumer | IMPLEMENTED | `rankServiceableStores` in `shared/src/v2/commerce.ts`, wired by `findServiceableStores` in Phase 3; `priceRankingUsed: false` is asserted in `catalog.service.test.ts` |
| Catalog read + store-locked cart (bucket-only stock) | Consumer | IMPLEMENTED | Phase 3 — `server/src/modules/v2/customer/catalog.service.ts`, `catalog.service.test.ts` |
| Order create / list / detail / cancel (idempotent, `cartVersion`-gated) | Consumer | IMPLEMENTED | Phase 4 — `v2/orders/order.service.ts`; `order.service.test.ts`, `customer/routes.checkout.test.ts` |
| Single-store + one-leg order invariant | Consumer | IMPLEMENTED | Enforced on the `V2Order` document (one `storeId`, one `slot`, one reservation); the scheduled consistency checker is not built yet |
| 15-minute payment hold + expiry sweeper | Consumer | IMPLEMENTED | `PAYMENT_HOLD_MINUTES`; `expirePaymentHolds` + `v2/orders/hold-sweeper.ts` (test-disabled, unref'd); race-pinned in `order.service.test.ts` |
| Delivery slot reserve/release (atomic, no replica set) | Consumer | IMPLEMENTED | `getSlot` / `reserveSlotLoad` / `releaseSlotLoad` in `delivery/service.ts`; `delivery/service.test.ts` |
| Re-route confirm + partial-item consent | Consumer | IMPLEMENTED | `confirmReroute`, `consentPartial`; version-guarded |
| Live order tracking + owner-only delivery handover code | Consumer | IMPLEMENTED | Phase 5 — `v2/orders/tracking.service.ts` (`getOrderTracking`, `getDeliveryHandoverOtp`); the map opens only at `OUT_FOR_DELIVERY` and the code is released only from dispatch; owner-scoped read (foreign id → `NOT_FOUND`); `tracking.service.test.ts` |
| Express eligibility + urgent request (zone-flag gated) | Consumer | IMPLEMENTED | Phase 5 — `getExpressEligibility`, `requestUrgent`; express gates are empty (B1) and emergency is release-blocked (B7), so both refuse honestly with `feePaise`/`deadlineMinutes` null; `tracking.service.test.ts` |
| Post-commit realtime order/payment emissions | Consumer | IMPLEMENTED | Phase 5 — `v2/orders/realtime.ts` (`emitOrderUpdated`, `emitOrderStateChanged`, `emitPaymentUpdated`); `seq` = order `version`; best-effort — an emit failure is logged, never propagated; `realtime.test.ts` |
| Payment provider (Razorpay) | Consumer | BLOCKED | B3 — credentials unverified; seam + intent/webhook/refund core implemented behind `PaymentProvider`, live round trip not exercised |
| Online payment truth (raw-body signature + deduplicated webhook) | Consumer | IMPLEMENTED | Phase 4 — `payment.service.handleRazorpayWebhook` / `applyWebhook`; `V2Payment` unique `orderId` + `V2WebhookEvent` dedupe; `payment.service.test.ts` |
| Refunds (idempotent, total ≤ capture) | Consumer | IMPLEMENTED | Phase 4 — `payment.service.issueRefund`, `assertRefundWithinCapture` → `REFUND_EXCEEDS_CAPTURE`; `payment.service.test.ts` |
| Prescription upload (consumer side) | Consumer | IMPLEMENTED | Phase 4 — MIME + magic-byte + size validation, storage seam; `prescription.service.ts`, `prescription.service.test.ts` |
| Cross-portal prescription review decision | Pharmacist prompt | BLOCKED | The pharmacist decision endpoint is not built; the consumer-side `applyReviewDecision` is consumer-side only, so the cross-portal flow is PARTIAL |
| Saved medicine templates (owned CRUD, Guide limits) | Consumer | IMPLEMENTED | Phase 6 — `customer/template.service.ts`, `V2CustomerTemplate` in `customer/models.ts`; every read/write is owner-scoped (`customerId` + `portal` inside the query, foreign id → `NOT_FOUND`); regular-medicine lines require consent; `FLAG_TEMPLATES` gates all access and is release-blocked on B1 (limits unresolved); stored contents are log-redacted; `template.service.test.ts` |
| Template limits and apply/consent copy | Consumer | BLOCKED | B1 — the Guide does not define per-account template limits or regular-medicine consent text; `TEMPLATE_SAFETY_CAP` (20) is a safety ceiling only and `GUIDE_TEMPLATE_LIMIT_SOURCE` stays `UNRESOLVED` |
| Pairwise DDI evaluation | Consumer | IMPLEMENTED | Phase 6 — `customer/ddi.service.ts` + `customer/ddi.dataset.ts`; normalised `SEVERE`/`MODERATE`/`MINOR`/`UNKNOWN`, incomplete coverage escalates to `UNKNOWN` but never downgrades a detected severity, cache keyed on dataset version + id set, binding guard rejects a licensed+test dataset; `ddi.service.test.ts` |
| Licensed DDI dataset | Consumer | BLOCKED | B2 — no licensed source; the seam only accepts a real dataset, so today only `isTestData` fixtures (or the `UNCOVERED` default) are bound and results are fixture-only |
| Cart DDI wiring | Consumer | IMPLEMENTED | Phase 6 — `catalog.service.validateCart` publishes the reduced `{severity, message, requiresPharmacistVerification}` from `evaluateDdi`; findings and dataset version stay server-side |
| Emergency fulfilment | Consumer + Pharmacist | BLOCKED | B7 — legal review; `FLAG_EMERGENCY` stays OFF |
| Owned medicine reminders (schedule + CRUD) | Consumer | IMPLEMENTED | Phase 7 — `customer/reminder.service.ts`, `V2Reminder`/`V2ReminderEvent` in `customer/models.ts`; every read/write is owner-scoped by construction (`customerId` + `portal` inside the query, foreign id → `NOT_FOUND`); `nextFireAt` is precomputed from the supplied schedule (`computeNextReminderFire`), a paused reminder carries `null`; the whole surface is gated by `FLAG_REMINDERS` (release-blocked, B8) and resolves its zone from the default-address pin code; log-redacted; `reminder.service.test.ts` |
| Reminder delivery (idempotent, consented fallback) | Consumer | IMPLEMENTED | Phase 7 — `processReminderFire` claims a fire by inserting the unique `(reminderId, fireAt)` `V2ReminderEvent` **before** any send, so a restart or retry drops the duplicate (code 11000); a dose older than `REMINDER_STALE_DROP_MINUTES` (15) is dropped rather than delivered late; quiet hours apply to refills only; the channel is the consented one highest in `REMINDER_CHANNEL_FALLBACK_ORDER` that has a live target, else an honest `SKIPPED_OPT_OUT`; `advanceReminderAfterFire` cannot advance twice; the sweeper (`reminder-sweeper.ts`, 60 s interval, test-disabled, unref'd) drives it and retires stale tokens on the same tick; `reminder.service.test.ts`, `reminder-sweeper.test.ts` |
| Consent records | Consumer | IMPLEMENTED | Phase 7 — `customer/consent.service.ts`, `V2Consent` unique `{ customerId, portal, purpose }`; granting stamps `grantedAt` and clears `revokedAt`, revoking stamps `revokedAt` and keeps `grantedAt`; the granted reminder purposes are the only source of the consented channel set and revoking one is the opt-out; `consent.service.test.ts` |
| Push device tokens + staleness retirement | Consumer | IMPLEMENTED | Phase 7 — `customer/device.service.ts`, `V2DeviceToken` unique `{ token }`; registration upserts by token and reassigns the owner to the caller; `deactivateStaleDeviceTokens` retires tokens unseen within `DEVICE_TOKEN_STALE_DAYS` (90) — an operational hygiene bound, not a Guide rule; the token value is never logged; `device.service.test.ts` |
| PWA shell (installable, no push handler) | Consumer | IMPLEMENTED | Phase 7 — `client/public/manifest.webmanifest`, `client/public/sw.js` (shell cache only: network-first navigation, `/index.html` fallback, never caches `/api/*`, deliberately no `push`/background-sync handler); the manifest link and a production-only registration guard are additive; web push stays dependent on FCM approval (B8), and install guidance is published as `REMINDER_PLATFORM_CAPABILITIES` rather than rendered (D1/D2) |
| Reminder consent text and cost/cap policy | Human | BLOCKED | B8 — the approved reminder wording and the FCM/WhatsApp/DLT approvals do not exist, so `FLAG_REMINDERS` stays OFF, `REMINDER_MESSAGE_COPY_SOURCE` stays `UNRESOLVED`, and no message is delivered |
| Notification delivery (push / WhatsApp / SMS) | Human + Consumer | BLOCKED | B3/B8 — the `NotificationProvider` is unbound, so a fire returns `PROVIDER_NOT_CONFIGURED`; the seam and the honest-refusal path are implemented |

## 4. Realtime

| Dependency | Owner | State | Note |
|---|---|---|---|
| Transport, namespaces, subscription caps | Consumer | IMPLEMENTED | `server/src/realtime/server.ts`, `server.test.ts` |
| Redis adapter fan-out | Consumer | IMPLEMENTED | adapter attached when `REDIS_URL` is set |
| Cross-instance 2,000-socket prototype | Consumer | BLOCKED | no Redis/Docker in this environment; `npm run realtime:load` records the measurement when run |
| Order-room ownership predicate | Consumer | IMPLEMENTED | Phase 5 — `registerOrderRealtimeAccess` binds `setOrderAccessPredicate` at boot (`v2/orders/realtime.ts`, called from `server/src/index.ts`); a socket joins `order:<id>` only when `loadOwnedOrder` succeeds, another portal is refused without a lookup; `realtime.test.ts` |
| Rider location validation + retention | Delivery Partner | CONTRACT_ONLY | consent contract in `shared/src/v2/reminder.ts` |

## 5. External services and platform

| Dependency | Owner | State | Note |
|---|---|---|---|
| OTP/SMS delivery | Human + Consumer | BLOCKED | B3 — V1 refuses OTP in production while unconfigured; Phase 3 uses the same seam (`getNotificationProvider().send`) with a non-production dev bypass |
| WhatsApp / push channels | Consumer | BLOCKED | B8 consent/cost policy — Phase 7 delivers the consented channel resolution, fallback order and honest opt-out, but `FLAG_REMINDERS` stays OFF and no message is sent until approvals exist |
| Maps | Consumer | ADAPTER_IMPLEMENTED | `server/src/providers/maps.ts` (Google Routes API v2 `computeRouteMatrix` + Haversine fallback), wired into `server/src/index.ts` and `catalog.service.ts`; live API execution remains gated on B3 credentials / Routes API enablement |
| Private object storage | Consumer | BLOCKED | B3 credentials |
| Provider interfaces + config guards | Consumer | IMPLEMENTED | `server/src/providers/*`, `assertProvidersConfiguredInProduction` |
| Migration runner | Consumer | IMPLEMENTED | `server/src/migrations/*`, `npm run migrate` |

## 6. Sources and documents

| Dependency | Owner | State | Note |
|---|---|---|---|
| V2 Guide + Build Plan | Human | BLOCKED | B1 — thresholds, reason lists, express gates, emergency limits unavailable |
| Zone identity (211001 vs Mumbai) | Human | BLOCKED | B6 |
| Admin bootstrap / two-person recovery | Human | BLOCKED | B5 |
| Consent text for reminders | Human | BLOCKED | B8 |
| Design freeze (D1/D2) | Consumer | VERIFIED | frozen pages untouched in Phase 2 |

---

## 7. Handoff notes for the other prompts

- Read §1–§9 of `SHARED-BACKEND-CONTRACT.md` before defining any endpoint.
- Register your facade routes in `server/src/modules/v2/routes.ts` — do not create a second
  router or a second auth mechanism.
- Register unbound providers instead of importing an SDK directly.
- Register a migration with `registerMigration` rather than mutating data ad hoc.
- Flip a row above to `IMPLEMENTED`/`VERIFIED` only with the evidence named in the row.

## Admin branch supplement — 2026-12-19

The admin facade is now PARTIAL: independent frontend, invitation/TOTP/session persistence,
shared catalog/pharmacy governance, minimized order/payment supervision, audit and zone controls.
See `../admin/PHASE_REPORTS.md` and `../admin/CONTRACT.md`. The historical CONTRACT_ONLY row
above describes the consumer baseline, not this branch's current admin implementation.
Rider governance, cash settlements, emergency sourcing and shortage aggregation remain blocked.
Refund/cancellation execution remains blocked; current requests record review intent only.
Production ingress/provider/security/retention approval is not implied by code or test completion.

## Pharmacist portal handoff

Locally implemented and tested: scoped sessions/onboarding, inventory versions/reservation protection, leased prescription review, transactional normal acceptance/packing/rejection, audit, REST recovery, shortage aggregate replay. CONTRACT_ONLY/BLOCKED: automatic stock-conflict feed, public shortage feed, emergency sourcing, rider pickup/ETA/COD, customer-consented partial fulfilment, refund execution. Real SMS/private storage, licensed clinical dataset, Guide rules, production provider/staging/device verification remain BLOCKED. See [phase reports](../PHASE-REPORTS/v2-pharmacist-phase-08.md) and [runbook](../pharmacist/README.md).
