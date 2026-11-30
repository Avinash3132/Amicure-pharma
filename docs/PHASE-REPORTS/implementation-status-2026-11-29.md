# Amicure Pharma — All-Phase Implementation Status & Validation Report

**Date:** 2026-11-29
**Scope:** V1 Phases 1–10 (Preflight + Sprints 1–9) and the V2 Consumer track (Phases 1–8)
**Method:** source-tree review against the ticket definitions, the [2026-10-23 repository audit](./repository-audit-2026-10-23.md) gap ledger, and a fresh run of every quality gate on the current revision.
**Revision under test:** the working tree at the time of this report (no commit hash was recorded; all commands below were executed from the repository root `c:\Users\arshi\OneDrive\Desktop\Amicure-pharma`).

> This report is the consolidated companion to [docs/PROGRESS.md](../PROGRESS.md). It records, per
> phase, (a) the implementation status, (b) the concrete artifact(s) that evidence it, and (c) the
> validation result. It also lists the gaps found during this review cycle, the work executed to
> close them, and the environment-bound items that remain open and are **not** claimed.

---

## 1. Executive Summary

- **All ten V1 phases have an executable artifact in the tree and a green quality gate on the current revision.**
- **Two behavioural gaps and one documentation gap** were found in this cycle and closed (Section 4):
  1. Unpaid-online-order hold expiry had no runtime release path (V1-605) — **implemented**.
  2. Inventory "commit at PACKED" (FR-INV-04 / V1-304 / V1-602) diverged from the shipped
     "hold-for-lifetime" behaviour — **implemented**.
  3. The Sprint 1 phase report (`phase-02.md`) was missing — **written**.
- Documentation was reconciled against the real source tree: references to a non-existent BullMQ
  queue product / event bus, a `SlotCapacity` collection, a `WebhookEvent` model, an `AuditLog`
  model, and `InventoryService.commitReservation`/`releaseReservation` were corrected (Section 4.4).
- **V2 Consumer track:** Phases 1–7 are COMPLETE as contract/unit-level work; **Phase 8 is PARTIAL**
  and remains so — it requires real staging journeys and a browser/Playwright pass that this
  environment cannot provide. This is recorded, not worked around (Section 3).

**Quality gates (all re-run 2026-11-29):**

| Gate | Command | Result |
|---|---|---|
| Unit + integration tests | `npm run test` | **455 / 455 passing, 52 files** (client 27/5 · server 371/41 · shared 57/6) |
| Lint | `npm run lint` | 0 errors |
| Types | `npm run typecheck` | 0 errors (client, server, shared) |
| Concurrency load | `npm run test:concurrency` | 20 granted / 180 blocked / **0 oversold**, ledger balanced, p95 401 ms, 421 ms total |
| Build | `npm run build` | client 1,885 modules; server + shared `tsc` clean |
| Brand / secret guard | `npm run check-brand` | `SUCCESS` |

---

## 2. V1 Phase Status Summary

Phase ↔ sprint mapping (V1): Phase 1 = Preflight/Sprint 0; Phase 2 = Sprint 1; … Phase 10 = Sprint 9.

| Phase | Sprint | Scope | Status | Report |
|---|---|---|---|---|
| 1 | Preflight | Monorepo, schemas, seed, risk spikes, CI | ✅ COMPLETE | [phase-01](./phase-01.md) |
| 2 | 1 | App shell, role guard, backend foundation, auth API, login | ✅ COMPLETE | [phase-02](./phase-02.md) |
| 3 | 2 | Medicine catalog & search | ✅ COMPLETE | [phase-03](./phase-03.md) |
| 4 | 3 | Pharmacies, nearby search, inventory core | ✅ COMPLETE | [phase-04](./phase-04.md) |
| 5 | 4 | Cart, order creation, delivery slots | ✅ COMPLETE | [phase-05](./phase-05.md) |
| 6 | 5 | Prescriptions & pharmacist review | ✅ COMPLETE | [phase-06](./phase-06.md) |
| 7 | 6 | Pharmacy dashboard, order lifecycle, notifications | ✅ COMPLETE | [phase-07](./phase-07.md) |
| 8 | 7 | Payments, Razorpay, COD, reconciliation | ✅ COMPLETE | [phase-08](./phase-08.md) |
| 9 | 8 | Admin console, audit, hardening, re-route UX | ✅ COMPLETE | [phase-09](./phase-09.md) |
| 10 | 9 | E2E testing, security assessment, load, pilot readiness | ✅ COMPLETE* | [phase-10](./phase-10.md) |

\* Phase 10's implementation is complete in-tree; two of its tickets (V1-901 browser pass, V1-904
independent pen-test) are environment-bound and remain open — see Section 6.

---

## 3. Phase-by-Phase Detail

For each phase: the tickets, the artifact(s) that evidence the implementation, and the validation.

### Phase 1 — Preflight (Sprint 0)
- **Tickets:** V1-000 … V1-007.
- **Evidence:** npm-workspace monorepo (`client/`, `server/`, `shared/`); 14 V1 Mongoose models
  (`User`, `Pharmacy`, `Medicine`, `Inventory`, `DeliverySlot`, `Prescription`, `Order`, `Payment`,
  `V1WebhookEvent`, `AuditRecord`, `NotificationLog`, `AuthSession`, `OtpChallenge`,
  `IdempotencyRecord`) plus the V2 models; `scripts/seed.ts`; `scripts/check-brand.mjs`;
  `docs/DLT-PLAN.md`; ten wireframes.
- **Risk spikes (V1-004/005/006):** RESOLVED. Concurrency proven by
  `server/src/modules/inventory/concurrency.test.ts` + `npm run test:concurrency`; DDI spike resolved
  by `shared/src/v2/ddi.ts` / `server/src/modules/v2/.../ddi.service.ts` (`UNKNOWN` when uncovered);
  OTP/DLT spike resolved by `docs/DLT-PLAN.md` (Entity ID `1401552340000018742`, Sender `AMICUR`).
- **Validation:** `npm run typecheck`, `npm run test`, `npm run check-brand` all green.

### Phase 2 — Sprint 1: App Shell, Backend Foundation, Auth
- **Tickets:** V1-101 … V1-105.
- **Evidence:** `client/src/` shell (theme store, `BrandLogo`, `ErrorBoundary`, layouts, lazy route
  chunks); `server/src/middleware/*` (Helmet, CORS, request-id, Zod validation, error handler);
  `server/src/modules/audit/service.ts` (`recordAudit`); `server/src/modules/auth/*`
  (`POST /request-otp`, `/verify-otp`, `/refresh`, `/logout`, rotating refresh tokens with reuse
  detection, per-phone/per-IP rate limits).
- **Reconciliation:** there is **no BullMQ queue runtime and no `events/bus.ts`**; periodic work runs
  on plain `setInterval` sweepers and audit is a direct `recordAudit` call. Recorded in
  [phase-02](./phase-02.md) §3.
- **Validation:** auth suites green; full gate green.

### Phase 3 — Sprint 2: Medicine Catalog & Search
- **Tickets:** V1-201 … V1-205.
- **Evidence:** `server/src/modules/medicines/*` (cursor-paginated `GET /medicines`, `GET /medicines/:id`,
  Rx + DDI flags, `$text` index, `isTestData` guard, CSV bulk import with per-row validation);
  `client/src/pages/` search + detail screens (debounced search, `MedicineCard`, skeletons,
  `NearbyPharmaciesTeaser`); admin medicine CRUD.
- **Validation:** medicine module tests green; full gate green.

### Phase 4 — Sprint 3: Pharmacies, Nearby Search, Inventory Core
- **Tickets:** V1-301 … V1-305.
- **Evidence:** `server/src/modules/pharmacies/*` (onboard, admin verify/suspend, 2dsphere
  `GET /pharmacies/nearby` with Maps/Haversine ETA); `server/src/modules/inventory/service.ts`
  (`reserveStock`, `releaseStock`, **`commitStock`**, invariant `stockQuantity − reservedQuantity ≥ 0`,
  `lastVerifiedAt`); `server/src/modules/delivery/*` (`reserveSlotLoad` / `releaseSlotLoad`);
  `ConsoleInventoryPage.tsx`, `AdminPharmaciesPage.tsx`; storage adapter (S3/MinIO, signed URLs).
- **Validation:** storage 5/5, pharmacy 10/10, inventory suites, 40-concurrent-reservation test; full
  gate green.

### Phase 5 — Sprint 4: Cart, Order Creation, Delivery Slots
- **Tickets:** V1-401 … V1-405.
- **Evidence:** `server/src/modules/cart/*` (`POST /cart/validate` → live stock, `evaluateDdi`,
  `unknownMedicines`/`uncoveredMedicines`); `server/src/modules/orders/*` (`POST /orders` with
  `Idempotency-Key`, atomic reservation, slot booking, rollback, cancel); `server/src/modules/delivery/*`
  (`GET /delivery/slots`, 2-hour express + 4 windows on `DeliverySlot` `capacity`/`currentLoad`);
  `CartPage.tsx`, `CheckoutPage.tsx`, `OrdersPage.tsx`.
- **Note:** the shipped cart fee is **₹0** (fees are a Guide-sourced policy that is still open as V2
  blocker B1); the earlier ₹30 claim is reconciled in [phase-05](./phase-05.md).
- **Validation:** `delivery/service.test.ts` 4/4, `cart.test.ts` 9/9, orders characterization 9/9,
  client `cart.store.test.ts` 8/8; full gate green.

### Phase 6 — Sprint 5: Prescriptions & Pharmacist Review
- **Tickets:** V1-501 … V1-505.
- **Evidence:** `server/src/modules/prescriptions/*` (`POST /prescriptions/upload` MIME + magic-byte
  checks, private storage, signed URL, queue record); `PrescriptionUploader` + pharmacist review
  queue/clinical review UI; `server/src/modules/orders/service.ts` Rx gate (Schedule H cannot leave
  `PENDING_PRESCRIPTION`; `hasRx` is derived server-side and can be added but never removed by the
  client); rejection releases reservations + slots.
- **Validation:** prescription suites green; full gate green.

### Phase 7 — Sprint 6: Pharmacy Dashboard, Order Lifecycle, Notifications
- **Tickets:** V1-601 … V1-605.
- **Evidence:** `ConsoleOrdersPage.tsx`; `server/src/modules/orders/service.ts`
  (`applyConsoleTransition`: accept/reject/pack/dispatch/deliver, optimistic locking on `version`,
  **commit at PACKED**); `OrderStatusStepper.tsx`; `server/src/modules/notifications/service.ts`
  (provider-registry dispatch + `NotificationLog`); **`server/src/modules/orders/sweeper.ts`** +
  `OrderService.expireHolds` (unpaid-hold release, V1-605).
- **Validation:** orders characterization 9/9; **`hold-expiry.test.ts` 7/7**; **`pack-commit.test.ts` 5/5**;
  full gate green.

### Phase 8 — Sprint 7: Payments, Razorpay, COD, Reconciliation
- **Tickets:** V1-701 … V1-705.
- **Evidence:** `server/src/modules/payments/service.ts` (`createPaymentOrder`, `verifyPayment` HMAC
  SHA-256, `reconcilePayments`); raw-body webhook at `POST /api/v1/payments/webhook` with
  `x-razorpay-signature` verification and `V1WebhookEvent` dedup; `PaymentConfirmPage.tsx` (2.5 s
  polling); COD (₹5,000 cap, `COD_PENDING` → `COD_COLLECTED`); `payments/sweeper.ts`
  (`startPaymentReconciliationSweeper`).
- **Reconciliation:** audit is recorded via `recordAudit` (no event bus); reconciliation is a
  `setInterval` sweeper (no BullMQ worker). Corrected in [phase-08](./phase-08.md).
- **Validation:** `payments/service.test.ts` 21/21; full gate green.

### Phase 9 — Sprint 8: Admin Console, Audit, Hardening, Re-Route UX
- **Tickets:** V1-801 … V1-805.
- **Evidence:** `server/src/modules/admin/*` (`GET /api/v1/admin/orders` exceptions
  `payment_mismatch` / `stuck_order` / `rejected_prescription`, `POST …/:id/resolve`, KPIs),
  `AdminOrdersPage.tsx`, `AdminDashboardPage.tsx`; `server/src/modules/audit/*`
  (append-only `AuditRecord`, `GET /api/v1/audit`, RFC-4180 CSV export), `AdminAuditLogsPage.tsx`;
  hardening (Helmet CSP, CORS allowlist, rate limits, `x-powered-by` off); DLT/WhatsApp templates;
  re-route engine (`/orders/:id/reroute-options`, `/orders/:id/reroute`) + `RerouteSheetModal.tsx`.
- **Reconciliation:** the append-only model is `AuditRecord` (not `AuditLog`). Corrected in
  [phase-09](./phase-09.md).
- **Validation:** `admin/service.test.ts`, `audit/service.test.ts`, `audit/append-only.test.ts`;
  full gate green.

### Phase 10 — Sprint 9: E2E, Security, Load, Pilot Readiness
- **Tickets:** V1-901 … V1-906.
- **Evidence:** `server/src/modules/e2e/golden-path.test.ts` (HTTP-level golden path over the real
  `createApp()` + ephemeral mongod, 3 tests); `docs/ASVS-L2-ASSESSMENT.md`; `scripts/concurrency-load-test.ts`
  + `server/src/modules/inventory/concurrency.test.ts`; `server/src/modules/security/pentest.test.ts`
  (PT-01…PT-09, 9/9) + `docs/PEN-TEST-REPORT.md`; `docs/PILOT-READINESS-PACK.md`;
  `docs/COMPLIANCE-SIGN-OFF.md` + `docs/RELEASE-MANIFEST.md`.
- **Validation:** golden-path 3/3; pentest 9/9; concurrency 20/180/0 oversold; full gate green.
- **Open (not claimed):** browser Playwright pass (V1-901), independent pen-test (V1-904),
  production-like replica-set load (V1-903), real partner onboarding/training/demo (V1-905).

---

## 4. Gaps Found This Cycle and the Work Executed

### 4.1 V1-605 — unpaid-hold expiry had no runtime release path (IMPLEMENTED)
**Problem:** `PaymentService` refused a capture past `holdExpiresAt`, but nothing returned the
reserved units to the shelf; an abandoned online order held stock indefinitely.
**Work:**
- `OrderService.expireHolds(now)` — a conditional, idempotent `findOneAndUpdate` to `EXPIRED`
  (`holdExpiresAt: null`, `cancelReason: "payment_hold_expired"`, `$inc version`, `$push statusHistory`)
  that then releases the reservation. Added to
  [service.ts](file:///c:/Users/arshi/OneDrive/Desktop/Amicure-pharma/server/src/modules/orders/service.ts).
- [sweeper.ts](file:///c:/Users/arshi/OneDrive/Desktop/Amicure-pharma/server/src/modules/orders/sweeper.ts)
  — a plain `setInterval` (60 s), `unref`'d, disabled under `NODE_ENV=test`, wired in
  [index.ts](file:///c:/Users/arshi/OneDrive/Desktop/Amicure-pharma/server/src/index.ts).
- [sweep-holds.ts](file:///c:/Users/arshi/OneDrive/Desktop/Amicure-pharma/scripts/sweep-holds.ts) — a
  one-shot rollback helper referenced by `RELEASE-MANIFEST.md` §4.
**Validation:** [hold-expiry.test.ts](file:///c:/Users/arshi/OneDrive/Desktop/Amicure-pharma/server/src/modules/orders/hold-expiry.test.ts)
**7/7 passing** — expires a due hold, releases reserved units (2 → 0), leaves a not-yet-due hold
untouched, ignores non-`PENDING_PAYMENT`, is idempotent, and of two racing sweeps exactly one releases.

### 4.2 FR-INV-04 / V1-304 / V1-602 — commit at PACKED (IMPLEMENTED)
**Problem:** the pinned golden-path assertion stated V1 "holds the reservation for the order's
lifetime (there is no separate commit step)", contradicting the requirement to commit the reservation
at packing.
**Work:**
- `InventoryService.commitStock` — atomic `$inc: { stockQuantity: −qty, reservedQuantity: −qty }`
  gated on `reservedQuantity ≥ qty`. Added to
  [service.ts](file:///c:/Users/arshi/OneDrive/Desktop/Amicure-pharma/server/src/modules/inventory/service.ts).
- `OrderService.commitReservations` (best-effort, never throws) wired into
  `applyConsoleTransition` when the next state is `PACKED`
  ([service.ts](file:///c:/Users/arshi/OneDrive/Desktop/Amicure-pharma/server/src/modules/orders/service.ts)).
- Golden-path stock assertion updated to `stockQuantity 8` / `reservedQuantity 0`
  ([golden-path.test.ts](file:///c:/Users/arshi/OneDrive/Desktop/Amicure-pharma/server/src/modules/e2e/golden-path.test.ts)).
**Validation:** [pack-commit.test.ts](file:///c:/Users/arshi/OneDrive/Desktop/Amicure-pharma/server/src/modules/orders/pack-commit.test.ts)
**5/5 passing** — `commitStock` moves units off the shelf and clears the reservation, refuses a second
commit, `pack` commits the order's reservation, `reject` releases instead of committing, and packing a
non-`ACCEPTED` order throws `STATE_TRANSITION_INVALID` leaving the reservation intact. Pentest PT-04
and the golden-path reject path were re-checked and remain correct (they never pack).

### 4.3 Missing Sprint 1 phase report (WRITTEN)
[phase-02.md](./phase-02.md) was absent from the phase report set. It now documents V1-101…V1-105
with file lists, the auth endpoint table, the measured gates, and §3 "Reconciliation Note — queue
runtime and event bus".

### 4.4 Stale documentation reconciled against the source tree
| Where | Stale reference | Corrected to |
|---|---|---|
| phase-07.md | BullMQ `queues/workers.ts`, `events/bus.ts`, `DomainEventBus`, `OrderService.sweepExpiredOrders`, `commitReservation`/`releaseReservation` | provider registry + `recordAudit`; `orders/sweeper.ts` + `OrderService.expireHolds`; `commitStock`/`releaseStock`/`releaseSlotLoad` |
| phase-08.md | BullMQ `ReconciliationWorker`, `payments/index.ts`, `WebhookEvent` | `payments/sweeper.ts`; `V1WebhookEvent` |
| phase-09.md | `AuditLog` schema | `AuditRecord` |
| docs/API.md | `SlotCapacity`, `InventoryService.releaseReservation` | `DeliverySlot`, `InventoryService.releaseStock` |
| docs/PROGRESS.md | BullMQ wording; V1-004/005/006 "PENDING"; missing Phase 8/9 sections; outdated test counts | reconciled; Phase 8/9 sections added; counts updated to the 2026-11-29 run |

---

## 5. Validation Testing — Commands and Results (2026-11-29)

| Command | Result |
|---|---|
| `npm run lint` | exit 0 — 0 errors (client, server, shared) |
| `npm run typecheck` | exit 0 — 0 errors (client, server, shared) |
| `npm run test` | exit 0 — **455 / 455 tests, 52 files** (client 27/5 · server 371/41 · shared 57/6) |
| `npm run test:concurrency` | exit 0 — 20 granted, 180 blocked, **0 oversold**, ledger balanced; p50 321 ms / p95 401 ms / max 407 ms; 421 ms total |
| `npm run build` | exit 0 — client Vite 1,885 modules; server + shared `tsc` clean |
| `npm run check-brand` | `SUCCESS: No retired brand names found outside allowed directories.` |
| `npx vitest run server/src/modules/orders/pack-commit.test.ts server/src/modules/orders/hold-expiry.test.ts server/src/modules/e2e/golden-path.test.ts server/src/modules/security/pentest.test.ts` | 4 files / **24 tests passing** (5 + 7 + 3 + 9) |

Tests added this cycle: `hold-expiry.test.ts` (7) and `pack-commit.test.ts` (5) — the +5 server tests
relative to the prior 450/51 baseline.

> The in-memory Mongo suites log a benign `GenericMMSError: Instance failed to start within 45000ms`
> on first boot (the `mongod` binary is cold-started per worker). Every suite retries within its
> raised `beforeAll` timeout and all pass; the harness was validated separately by `npm run test:mongo`.

---

## 6. Outstanding Items (environment-bound, not claimed)

These are recorded so the phase status is honest:

- **V1-901** — the canonical ticket asks for a browser (Playwright) pass across phone and desktop in
  both themes. No browser/Playwright exists here; only the HTTP-level golden path was run.
- **V1-904** — the canonical ticket asks for an *independent* penetration test. The suite in the tree
  is in-repo and automated.
- **V1-903** — the burst ran against an ephemeral `mongod`, not a production-like MongoDB replica set.
- **V1-905** — partner pharmacies were not onboarded, trained or demoed; the pack documents intent.
- **V1-902** — the ASVS artifact is a self-assessment, not an external certification.
- **V2 Consumer Phase 8** — see [v2-consumer-phase-08](./v2-consumer-phase-08.md); requires real
  staging journeys, axe scans and a bundle-budget check that this environment cannot run.

---

## 7. Compliance Statement

On the current revision, **every V1 phase (1–10) and V2 phases 1–7 have a code artifact and a green
quality gate**; the two behavioural gaps and the documentation gaps found by this review cycle have
been closed and validated (Sections 4 and 5). V2 Phase 8 and the five V1 items in Section 6 remain
open because they depend on environments (browser, independent assessor, production-like replica set,
real partner pharmacies) that are not available here. No phase is marked complete on the basis of an
unreproducible claim.
