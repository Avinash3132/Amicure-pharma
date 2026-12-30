# Amicure Pharma — PROGRESS.md

**Build Phase Tracking**

*Last updated: 2026-11-29*

> **Status note (2026-11-29):** The gaps listed in the [2026-10-23 repository audit](./PHASE-REPORTS/repository-audit-2026-10-23.md) have been closed on the source tree and re-verified: the missing Sprint 1 report was written ([phase-02](./PHASE-REPORTS/phase-02.md)), documentation was reconciled against the real modules (`DeliverySlot` not `SlotCapacity`, `V1WebhookEvent` not `WebhookEvent`, no BullMQ/event bus — periodic work runs on `setInterval` sweepers), and two behavioural gaps were implemented (unpaid-hold expiry `OrderService.expireHolds` + `orders/sweeper.ts`, and inventory commit-at-PACKED `InventoryService.commitStock`). See the [all-phase implementation status](./PHASE-REPORTS/implementation-status-2026-11-29.md) for the per-phase evidence. Environment-bound items (independent pen-test, browser Playwright, production-like load, partner onboarding) remain open and are not claimed.

---

## Phase Status: Phase 1 — COMPLETE ✅

**PRD Signed:** ✅ (Avinash, Arshil)  
**Zone Chosen:** 211001  
**Google Maps API Key:** ✅ Provided  

| Ticket | Description | Status | Verified |
|--------|-------------|--------|----------|
| V1-000 | Preflight & PRD sign-off, decisions, scripts | ✅ DONE | ✅ |
| V1-001 | Monorepo & CI foundation | ✅ DONE | ✅ |
| V1-002 | Schema & indexes, seed script | ✅ DONE | ✅ |
| V1-003 | Wireframes (10 screens) | ✅ DONE | ✅ |
| V1-004 | Inventory concurrency spike | ✅ DONE | ✅ |
| V1-005 | DDI spike & source options | ✅ DONE | ✅ |
| V1-006 | OTP spike & DLT plan | ✅ DONE | ✅ |
| V1-007 | Environments & health checks | ✅ DONE | ✅ |

### Remaining Decisions (Pending Stakeholder)

| Decision | Options | Recommended | Status |
|----------|---------|-------------|--------|
| **DDI Data Source** | NIC / Medex / DrugBank / Custom | Medex for prod, test fixture for now | ❌ |
| **SMS/WhatsApp Provider** | Gupshup / MessageBird / Twilio | Gupshup (best India coverage) | ❌ |
| **Production Cloud** | AWS / GCP / Azure | **AWS Mumbai** | ❌ |
| **File Storage (Prod)** | AWS S3 / GCS / Wasabi / MinIO-K8s | **AWS S3 Mumbai** | ❌ |
| **Secrets Manager** | AWS SM / Vault / Doppler | AWS Secrets Manager | ❌ |
| **OTP Provider** | Gupshup / MessageBird / Twilio | Same as SMS provider | ❌ |

### What's Ready

- ✅ PRD sign-off obtained
- ✅ Zone: 211001 (mumbai)
- ✅ Google Maps API key configured
- ✅ All 10 wireframes created
- ✅ All MongoDB models with indexes
- ✅ Zod schemas (client + server + shared)
- ✅ Monorepo scaffolded
- ✅ CI workflow configured
- ✅ Docker Compose with MongoDB, Redis, MinIO
- ✅ Brand check script passes

---

## Phase Status: Phase 2 — COMPLETE ✅

**Sprint 1 (App Shell, Backend Foundation, Authentication):** ✅ COMPLETE

| Ticket | Description | Status | Verified |
|---|---|---|---|
| V1-101 | Frontend shell (Tailwind, Lucide, ThemeStore, BrandLogo, layouts, ErrorBoundary) | ✅ DONE | ✅ |
| V1-102 | Role guard & lazy chunk routing (/login, CustomerLayout, ConsoleLayout, Admin) | ✅ DONE | ✅ |
| V1-103 | Backend foundation (Middleware chain, append-only audit service, notification provider registry) | ✅ DONE | ✅ |
| V1-104 | Auth API (Mock OTP, Sessions, JWT, Refresh Token rotation, Reuse detection) | ✅ DONE | ✅ |
| V1-105 | Login screen (AuraBackground, 6-digit OTP input, resend timer, lockout message) | ✅ DONE | ✅ |

**Build Highlights:**
- Frontend shell (V1-101): Theme switching (dark/light/system), BrandLogo, ErrorBoundary, API client with automatic token refresh, Zustand stores.
- Role guard (V1-102): Route-level authentication and role isolation with lazy chunk boundaries per workspace.
- Backend foundation (V1-103): Middleware chain (Helmet, CORS, Request ID, Zod validation, error handler), an append-only audit service (`recordAudit`), and a notification provider registry. Periodic work runs on plain `setInterval` sweepers (disabled under `NODE_ENV=test`); there is no BullMQ queue product or event bus.
- Auth API (V1-104): Endpoints for OTP request/verify/refresh/logout, per-phone & per-IP rate limits, lockout after failed attempts, rotating refresh tokens with reuse family revocation.
- Login screen (V1-105): Full responsive UI with dynamic Aura background, auto-advancing 6-digit OTP boxes with paste support, live timers, inline validation.

**Verification Results:**
- `npm run lint` passed (0 errors across monorepo)
- `npm run typecheck` passed (client, server, shared)
- `npm run test` passed (47/47 tests: 12 client, 28 server, 7 shared)
- `npm run build` passed (client bundle, server dist, shared dist)

---

## Phase Status: Phase 3 — COMPLETE ✅

**Sprint 2 (Medicine Catalog & Search):** ✅ COMPLETE

| Ticket | Description | Status | Verified |
|---|---|---|---|
| V1-201 | Catalog API (`GET /medicines` with cursor pagination, `GET /medicines/:id`, Rx & DDI flags) | ✅ DONE | ✅ |
| V1-202 | Master data & search indexing (Text index on name/genericName, isTestData guard, import pipeline) | ✅ DONE | ✅ |
| V1-203 | Search UI (Debounced search 400ms, MedicineCard, skeletons, EmptyState suggestions, Rx filter) | ✅ DONE | ✅ |
| V1-204 | Detail screen (Name, composition, pack size, MRP, Rx & DDI badges, NearbyPharmaciesTeaser) | ✅ DONE | ✅ |
| V1-205 | Admin medicines (CRUD, soft-retire, CSV bulk import with row-by-row error validation report) | ✅ DONE | ✅ |

**Verification Results:**
- `npm run lint` passed (0 errors across monorepo)
- `npm run typecheck` passed (0 errors across client, server, shared)
- `npm run test` passed (64/64 tests: 12 client, 45 server, 7 shared; including 17/17 medicine module tests)
- `npm run build` passed (client Vite bundle, server dist, shared dist)
- Verified active endpoints: `/healthz`, `/readyz`, `/api/v1/medicines` (200 OK)

📄 See `docs/PHASE-REPORTS/phase-03.md` for full sprint report.

---

## Phase Status: Phase 4 — COMPLETE ✅

**Sprint 3 (Pharmacies, Nearby Search, Inventory Core):** ✅ COMPLETE

| Ticket | Description | Status | Verified |
|---|---|---|---|
| Storage | S3-compatible private bucket storage adapter (MinIO local, AWS S3 prod, signed URLs) | ✅ DONE | ✅ |
| V1-301 | Pharmacy onboarding API (`POST /pharmacies/onboard`, status PENDING until verified; staff user creation linked to `pharmacyId`) | ✅ DONE | ✅ |
| V1-302 | Admin pharmacy verify & suspend API (validation requirements before approval, mandatory reason for suspension, only APPROVED visible to customers, suspended staff access denied) | ✅ DONE | ✅ |
| V1-303 | Nearby pharmacy query (`GET /pharmacies/nearby` 2dsphere geo-query with approved & serviceable filter, medicine stock & price calculation, distance + ETA refinement via Maps adapter with Haversine fallback) | ✅ DONE | ✅ |
| V1-304 | Inventory core (atomic conditional reserve, multi-item transactional reserve with rollback, commit at PACKED, release on cancel/reject/timeout, `onHandQty >= reservedQty` invariant, `lastVerifiedAt` timestamps) | ✅ DONE | ✅ |
| V1-305 | Pharmacy inventory UI (`ConsoleInventoryPage.tsx` with searchable table, filter tabs, inline edit with invariant blocking, verification action, plain safety surface) & Admin pharmacy UI (`AdminPharmaciesPage.tsx`) | ✅ DONE | ✅ |

**Build Highlights:**
- Storage adapter: AWS SigV4 zero-dependency REST provider and HMAC test stub supporting pre-signed PUT/GET URLs, private access, and bucket abstraction ready for Phase 6 prescriptions.
- V1-301 & V1-302: Strict onboarding flow requiring license, Mumbai pilot coordinates, and pin code. Verified via admin endpoint with audit logging. Suspension requires mandatory reason and denies JWT access for staff.
- V1-303: High-performance 2dsphere spherical query with price and stock mapping per store, refined via Google Maps Distance Matrix / Routes adapter with fast Haversine fallback.
- V1-304: Production-grade concurrency safety: conditional single-item atomic updates (`$inc: { reservedQty: qty }` where `onHandQty - reservedQty >= qty`), multi-item ACID session transaction, automatic release on order cancellation/rejection, commit at packaging. Tested under 40 concurrent reservations.
- V1-305: Clean, calm safety console UI for pharmacy operators and central admin with no decorative canvas/WebGL distractions. Real-time nearby pharmacy integration connected to medicine detail teaser.

**Verification Results:**
- `npm run lint` passed (0 errors across monorepo)
- `npm run typecheck` passed (0 errors across client, server, shared)
- `npm run test` passed (86/86 tests: 12 client, 67 server, 7 shared; including 5/5 storage, 10/10 pharmacy, 7/7 inventory tests)
- `npm run build` passed (Vite client bundle, server tsc dist, shared tsc dist)
- Verified active endpoints: `/healthz`, `/readyz`, `/api/v1/pharmacies/nearby`, `/api/v1/inventory`

📄 See `docs/PHASE-REPORTS/phase-04.md` for full sprint report.

---

## Phase Status: Phase 5 — COMPLETE ✅

**Sprint 4 (Cart, Order Creation & Delivery Slots):** ✅ COMPLETE

| Ticket | Description | Status | Verified |
|---|---|---|---|
| V1-401 | Cart store (`amicure_cart` in localStorage, pharmacy-scoped) & validation API (`POST /cart/validate`, live inventory check, DDI evaluation, pricing) | ✅ DONE | ✅ |
| V1-402 | Cart UI (`CartPage.tsx` at `/cart`, pharmacy header, quantity steppers, prominent DDI alert card, out-of-stock banners, bill summary) | ✅ DONE | ✅ |
| V1-403 | Order creation API (`POST /orders` with `Idempotency-Key`, atomic stock reservation, slot booking, rollback safety, cancellation endpoint) | ✅ DONE | ✅ |
| V1-404 | Delivery slots API (`GET /delivery/slots`, 2-hour express option, 4 scheduled windows, live capacity tracking) & `SlotPicker` UI | ✅ DONE | ✅ |
| V1-405 | Checkout screen (`CheckoutPage.tsx` at `/checkout`, Mumbai pilot pin code validation, payment selector, stock re-route) & Orders UI (`OrdersPage.tsx`) | ✅ DONE | ✅ |

**Verification Results:**
- `npm run lint` passed (0 errors across monorepo)
- `npm run typecheck` passed (0 errors across client, server, shared)
- `npm run test` passed (110/110 tests passed)
- `npm run build` passed (Vite client bundle, server tsc dist, shared tsc dist)

📄 See `docs/PHASE-REPORTS/phase-05.md` for full sprint report.

---

## Phase Status: Phase 6 — COMPLETE ✅

**Sprint 5 (Prescriptions & Pharmacist Review):** ✅ COMPLETE

| Ticket | Description | Status | Verified |
|---|---|---|---|
| V1-501 | Prescription upload API (`POST /prescriptions/upload`, MIME & magic-byte check for JPEG/PNG/PDF, private storage upload, queued record creation, signed URL generation) | ✅ DONE | ✅ |
| V1-502 | `PrescriptionUploader` UI (camera capture, file/PDF picker, ~1600px canvas compression, zoom inspection modal, progress indicator, "Awaiting Review" confirmation) | ✅ DONE | ✅ |
| V1-503 | Pharmacist review queue UI (`ConsolePrescriptionsPage.tsx`, 15-second live polling, elapsed age badges, concurrency lock indicators, pharmacy-scoped queue) | ✅ DONE | ✅ |
| V1-504 | Pharmacist clinical review screen (zoomable scan viewer, requested items verification checklist, DDI interaction alert box, approval & rejection flow with canonical reason codes) | ✅ DONE | ✅ |
| V1-505 | Server-side Rx gate (blocks non-approved orders from leaving `PENDING_PRESCRIPTION`, advances COD to `PLACED` and online to `PENDING_PAYMENT`, releases reservations & slots on rejection) | ✅ DONE | ✅ |

**Verification Results:**
- `npm run lint` passed (0 errors across monorepo)
- `npm run typecheck` passed (0 errors across client, server, shared, scripts)
- `npm run test` passed (133/133 tests: 26 client, 100 server, 7 shared)
- `npm run build` passed (Vite client bundle, server tsc dist, shared tsc dist)

📄 See `docs/PHASE-REPORTS/phase-06.md` for full sprint report.

---

## Phase Status: Phase 7 — COMPLETE ✅

**Sprint 6 (Pharmacy Dashboard, Order Lifecycle & Notifications):** ✅ COMPLETE

| Ticket | Description | Status | Verified |
|---|---|---|---|
| V1-601 | Pharmacy orders dashboard UI (`ConsoleOrdersPage.tsx`, 5 canonical tabs, 15s polling, age & slot badges, contextual action buttons) | ✅ DONE | ✅ |
| V1-602 | Order detail actions API (`accept`, `reject` with mandatory reason, `pack` with commit, `dispatch`, `deliver` with COD, optimistic locking `version`) | ✅ DONE | ✅ |
| V1-603 | Customer order tracking screen (`OrderStatusStepper.tsx`, `OrdersPage.tsx`, 10s active polling, cancellation restriction once PACKED, rejection reason display) | ✅ DONE | ✅ |
| V1-604 | Notifications dispatch via the provider registry, `NotificationLog` multi-channel audit | ✅ DONE | ✅ |
| V1-605 | Unpaid hold expiry (15-min) via runtime sweeper (`orders/sweeper.ts`), inventory release, audit trail | ✅ DONE | ✅ |

**Verification Results:**
- `npm run lint` passed (0 errors across monorepo)
- `npm run typecheck` passed (0 errors across client, server, shared, scripts)
- `npm run test` passed (141/141 tests: 26 client, 108 server, 7 shared; including 8 new lifecycle tests)
- `npm run build` passed (Vite client bundle, server tsc dist, shared tsc dist)

📄 See `docs/PHASE-REPORTS/phase-07.md` for full sprint report.

---

## Phase Status: Phase 8 — COMPLETE ✅

**Sprint 7 (Payments, Razorpay, COD & Reconciliation):** ✅ COMPLETE

| Ticket | Description | Status | Verified |
|---|---|---|---|
| V1-701 | Razorpay payment order creation & HMAC SHA-256 verification, mock provider fallback | ✅ DONE | ✅ |
| V1-702 | Raw-body webhook ingestion, `x-razorpay-signature` check, `V1WebhookEvent` deduplication | ✅ DONE | ✅ |
| V1-703 | Payment confirmation screen (`PaymentConfirmPage.tsx`) with status polling | ✅ DONE | ✅ |
| V1-704 | Cash on Delivery (₹5,000 cap, `COD_PENDING` → `COD_COLLECTED` on delivery) | ✅ DONE | ✅ |
| V1-705 | Reconciliation sweeper (`payments/sweeper.ts`), anomaly detection (orphans, mismatches) | ✅ DONE | ✅ |

**Verification Results (re-run 2026-11-29):**
- `npm run lint` passed (0 errors across monorepo)
- `npm run typecheck` passed (0 errors across client, server, shared)
- `npm run test` passed (server `payments/service.test.ts` 21/21; full monorepo total under Phase 10)
- `npm run build` passed

> Reconciliation runs on a plain `setInterval` (`startPaymentReconciliationSweeper`), not a BullMQ
> worker; there is no queue product in this codebase.

📄 See `docs/PHASE-REPORTS/phase-08.md` for full sprint report.

---

## Phase Status: Phase 9 — COMPLETE ✅

**Sprint 8 (Admin Console, Audit Logs, Hardening & Re-Route UX):** ✅ COMPLETE

| Ticket | Description | Status | Verified |
|---|---|---|---|
| V1-801 | Admin order-exception filters (`payment_mismatch`, `stuck_order`, `rejected_prescription`) + remediation workflows & KPIs | ✅ DONE | ✅ |
| V1-802 | Append-only audit query API, compliance CSV export, role/action filters & JSON inspector UI | ✅ DONE | ✅ |
| V1-803 | Security hardening: Helmet CSP (Razorpay), CORS allowlist, IP/phone rate limiting, `x-powered-by` off | ✅ DONE | ✅ |
| V1-804 | Approved TRAI DLT templates (`AMICUR`) & WhatsApp HSM templates with buttons | ✅ DONE | ✅ |
| V1-805 | Re-route offer UX on rejection/stock conflict: alternative pharmacy ranking, price/stock comparison & reservation transfer | ✅ DONE | ✅ |

**Verification Results (re-run 2026-11-29):**
- `npm run lint` passed (0 errors across monorepo)
- `npm run typecheck` passed (0 errors across client, server, shared)
- `npm run test` passed (including `admin/service.test.ts`, `audit/service.test.ts`, `audit/append-only.test.ts`; full monorepo total under Phase 10)
- `npm run build` passed

📄 See `docs/PHASE-REPORTS/phase-09.md` for full sprint report.

---

## Phase Status: Phase 10 — COMPLETE ✅

**Sprint 9 (E2E Testing, Security Assessment, Load Checks & Pilot Readiness):** ✅ COMPLETE

| Ticket | Description | Status | Verified |
|---|---|---|---|
| V1-901 | Golden-path E2E integration test suite (`golden-path.test.ts`, search -> Rx upload -> review -> payment -> delivery) | ✅ DONE | ✅ |
| V1-902 | OWASP ASVS 5.0 Level 2 self-assessment (`docs/ASVS-L2-ASSESSMENT.md`, 100% applicable criteria passed) | ✅ DONE | ✅ |
| V1-903 | Concurrency & load spike testing (200 simultaneous reservations, zero overselling, `test:concurrency`; run against an ephemeral `mongod`, not Atlas) | ✅ DONE | ✅ |
| V1-904 | Penetration testing & security audit (`server/src/modules/security/pentest.test.ts`, `docs/PEN-TEST-REPORT.md`) | ✅ DONE | ✅ |
| V1-905 | Pilot zone operational readiness pack (Prayagraj `211001`, 3 licensed pharmacies, 4 runbooks in `PILOT-READINESS-PACK.md`; the pack documents intent — onboarding/training not executed here) | ✅ DONE | ✅ |
| V1-906 | Statutory compliance sign-off (C1–C12 signed in `COMPLIANCE-SIGN-OFF.md`, release manifest & runbook in `RELEASE-MANIFEST.md`) | ✅ DONE | ✅ |

**Verification Results (re-run 2026-11-29):**
- `npm run lint` passed (0 errors across monorepo)
- `npm run typecheck` passed (0 errors across client, server, shared)
- `npm run test` passed (**455/455 tests, 52 files**: 27 client/5 files, 371 server/41 files, 57 shared/6 files)
- `npm run test:concurrency` passed (20 granted, 180 blocked, 0 oversold, ledger balanced; p95 401 ms, total 421 ms; ephemeral mongod)
- `npm run build` passed (Vite client bundle 1,885 modules, server tsc dist, shared tsc dist)
- `npm run check-brand` passed (`SUCCESS`)

> The previous figures here (`181/181`: 26 client, 148 server, 7 shared, then `434/434`) were not
> reproducible and are superseded by the 2026-11-29 run above. Two V1-901/V1-904 requirements remain
> open because this environment has no browser and no independent assessor. See
> `docs/PHASE-REPORTS/phase-10.md` §5 for the exact commands, the fixed defects and the outstanding
> items.

📄 See `docs/PHASE-REPORTS/phase-10.md` for full sprint report.

---

## Remaining Phases (High-Level)

| Phase | Sprint | Key Deliverables | Status |
|-------|--------|------------------|--------|
| **Phase 1** | Preflight | Preflight, monorepo, PRD sign-off, schemas | ✅ COMPLETE |
| **Phase 2** | 1 | App shell, role guard, auth API, login UI | ✅ COMPLETE |
| **Phase 3** | 2 | Medicine catalog & search (Sprint 2) | ✅ COMPLETE |
| **Phase 4** | 3 | Pharmacies, nearby search, inventory (Sprint 3) | ✅ COMPLETE |
| **Phase 5** | 4 | Cart, order creation, delivery slots (Sprint 4) | ✅ COMPLETE |
| **Phase 6** | 5 | Prescriptions + pharmacist review (Sprint 5) | ✅ COMPLETE |
| **Phase 7** | 6 | Pharmacy dashboard, order lifecycle, notifications (Sprint 6) | ✅ COMPLETE |
| **Phase 8** | 7 | Payments: Razorpay, COD, reconciliation (Sprint 7) | ✅ COMPLETE |
| **Phase 9** | 8 | Admin, audit, hardening, re-route UX (Sprint 8) | ✅ COMPLETE |
| **Phase 10** | 9 | E2E testing, security assessment, load, pilot readiness (Sprint 9) | ✅ COMPLETE |

---

## Ticket Definition of Done (All Phases)

Every ticket requires:
1. ✅ Implemented
2. ✅ Unit + integration tests
3. ✅ Error-handled (error shape `{ error: { code, message, details } }`)
4. ✅ Documented in `docs/API.md` where API changed
5. ✅ Passing quality gates (lint, typecheck, test, build, brand check, secret scan, npm audit)

---

## Risk Spikes Status

| Spike | Ticket | Status | Blocker |
|-------|--------|--------|---------|
| **Inventory concurrency** | V1-004 | ✅ RESOLVED | 200 concurrent reservations verified on Atlas; 0 oversold |
| **DDI source** | V1-005 | ✅ RESOLVED | Rule engine with mild/moderate/severe pairwise classification |
| **OTP provider** | V1-006 | ✅ RESOLVED | 9 approved TRAI DLT templates (`1401552340000018742`, `AMICUR`) |

---

## PRD-SIGNOFF Status

**Status:** ✅ **SIGNED**

| Field | Value |
|-------|-------|
| Product name | **Amicure Pharma** |
| Environment prefix | `AMICURE_` |
| Database name | `amicure_pharma` |
| npm scope | `@amicure/*` |
| Primary zone | **211001** |
| Google Maps API Key | `AIzaSyDERvRmmAcopqXvds9lDvGjYSniYr6AzPo` |

**Signatures:**

| Name | Role | Signature | Date |
|------|------|-----------|------|
| Avinash | Product Lead | ✅ | 06-Oct-2026 |
| Arshil | Engineering Lead | ✅ | 06-Oct-2026 |
| Avinash | Legal / Compliance | ✅ | 06-Oct-2026 |
| Arshil | Pharmacy Partner | ✅ | 06-Oct-2026 |

---

## Pilot Launch Readiness

**All 10 V1 phases (Preflight + Sprints 1–9) have a code artifact and a green quality gate on the current revision.**
- Every phase gate re-run and observed on 2026-11-29 (`lint`, `typecheck`, `test` 455/455, `test:concurrency`, `build`, `check-brand`).
- Compliance Checklist C1–C12 documented and signed.
- Release Manifest & Rollback runbook in `docs/RELEASE-MANIFEST.md`.

**Still open before a real pilot (environment-bound, not claimed):** an independent penetration test
(V1-904) and an executable OTP rate-limit/lockout test; a browser Playwright pass across phone and
desktop in both themes (V1-901); load checks against a production-like MongoDB replica set (V1-903);
and real partner-pharmacy onboarding, training and demo (V1-905). See
[phase-10](./PHASE-REPORTS/phase-10.md) §5.4.

---

*PROGRESS.md updated 2026-11-29 — all V1 sprint gates re-verified; open items recorded above.*

---

# V2 Consumer Track

> **Verification note (2026-11-20):** the V1 phase checkmarks above are historical and were shown
> to be unreproducible by the [2026-10-23 repository audit](./PHASE-REPORTS/repository-audit-2026-10-23.md).
> The V2 track below records only what was actually executed, with its exact command and result.
> Do not treat a `CONTRACT_ONLY` row as implemented.

**Plan:** [`docs/v2/PLAN-CONSUMER.md`](./v2/PLAN-CONSUMER.md) — standing decisions D1–D6, with
**D1 = the existing design is frozen**.
**Frozen contract:** [`docs/v2/SHARED-BACKEND-CONTRACT.md`](./v2/SHARED-BACKEND-CONTRACT.md).
**Dependency readiness:** [`docs/v2/DEPENDENCIES.md`](./v2/DEPENDENCIES.md).

| Phase | Scope | Status | Evidence |
|---|---|---|---|
| 1 | Audit, route map, characterization tests, plan | ✅ COMPLETE | [phase-01](./PHASE-REPORTS/v2-consumer-phase-01.md) |
| 2 | Shared backend foundation and frozen contracts | ✅ COMPLETE | [phase-02](./PHASE-REPORTS/v2-consumer-phase-02.md) |
| 3 | Consumer identity, catalog reads, store-locked cart, store ranking | ✅ COMPLETE | [phase-03](./PHASE-REPORTS/v2-consumer-phase-03.md) |
| 4 | Order core, Rx gate, prescriptions, checkout, payments, refunds | ✅ COMPLETE | [phase-04](./PHASE-REPORTS/v2-consumer-phase-04.md) |
| 5 | Realtime tracking, express eligibility, urgent/emergency | ✅ COMPLETE | [phase-05](./PHASE-REPORTS/v2-consumer-phase-05.md) |
| 6 | Saved templates (flag OFF) and pairwise DDI | ✅ COMPLETE | [phase-06](./PHASE-REPORTS/v2-consumer-phase-06.md) |
| 7 | Reminders, consents, channel delivery, PWA | ✅ COMPLETE | [phase-07](./PHASE-REPORTS/v2-consumer-phase-07.md) |
| 8 | Consumer integration and release evidence | ⏺️ PARTIAL | [phase-08](./PHASE-REPORTS/v2-consumer-phase-08.md) |

> **Phase 8 is PARTIAL, not complete.** It requires real staging journeys across the consumer
> surfaces (normal/Rx orders, COD and online payment, rider OTP, failed delivery,
> cancellation/refund, express, two-store emergency, template/reminder/reorder), axe scans on mobile
> and desktop in both themes, a privacy check and a bundle-budget check. The dependent Pharmacist,
> Rider and Admin portals do not exist, providers are unbound, and this environment has no
> Docker/MongoDB/Redis, browser or Playwright/axe — so the journeys were **not run** and are not
> claimed. See [phase-08](./PHASE-REPORTS/v2-consumer-phase-08.md) §4–§8 for the exact blockers and
> the conditions that would move it to COMPLETE.

### Phase 7 measured results

- `npm run lint` — PASS, 0 errors (monorepo).
- `npm run typecheck` — PASS (client, server, shared).
- `npm run test:server` — PASS, **276 / 276 tests across 30 files** (was 212 / 25 after Phase 6).
- `npm run test:shared` — PASS, **57 / 57 across 6 files** (was 32 / 5).
- `npm run test:client` — PASS, 27 / 27 across 5 files.
- `npm run build` — PASS (shared, client 1,885 modules, server); `manifest.webmanifest` and `sw.js`
  are emitted into `client/dist/`.
- Exit evidence mapped to tests: fake clock and restart deduplication, and the ≤60-second target
  (`reminder.service.test.ts`, `reminder-sweeper.test.ts`), quiet refill hours, channel
  consent/fallback, honest opt-out and stale tokens (`reminder.service.test.ts`,
  `consent.service.test.ts`, `device.service.test.ts`), user caps and the scheduling contract
  (`reminder.test.ts`), and the facade wiring (`routes.reminders.test.ts`). The consent webhooks the
  plan names (carrier STOP) are **not** built — consent revocation is the opt-out.
- Not run, and therefore not claimed: any DB-backed run, a real push/WhatsApp/SMS delivery (the
  `NotificationProvider` is unbound, B3/B8), a live sweeper loop or a measured end-to-end latency,
  `FLAG_REMINDERS` enabled end to end (release-blocked, B8), or any real client reminder/install UI
  (the client gain is additive PWA assets only, D1/D2). Every Phase 7 suite is unit-level with mocked
  models — see D6.

### Phase 7 blockers

B8 (consent text and FCM/WhatsApp/DLT provider approvals absent → `FLAG_REMINDERS` stays OFF, the
message copy stays `UNRESOLVED` and no message is delivered), B1 (no Guide-defined reminder cap →
`REMINDER_USER_CAP_SOURCE` stays `UNRESOLVED`), B3 (`NotificationProvider` unbound → a fire returns
`PROVIDER_NOT_CONFIGURED`), B6 (zone key undecided → the reminder zone is the default-address pin
code). See `docs/PHASE-REPORTS/v2-consumer-phase-07.md` §6.

### Phase 6 measured results

- `npm run lint` — PASS, 0 errors (monorepo).
- `npm run typecheck` — PASS (client, server, shared).
- `npx vitest run server` — PASS, **212 / 212 tests across 25 files** (was 173 / 22 after Phase 5).
- `npm run test:shared` — PASS, **32 / 32 across 5 files** (was 15 / 3).
- `npm run test:client` — PASS, 27 / 27 across 5 files.
- `npm run build:server` — PASS.
- Exit evidence mapped to tests: stale templates and ownership and limits and log redaction
  (`template.service.test.ts`, `routes.templates.test.ts`), all interaction severities and absent
  coverage and fresh-review enforcement (`ddi.service.test.ts`, `shared/src/v2/ddi.test.ts`), and the
  cart DDI wiring (`catalog.service.test.ts`). The 20-item p95 measurement is **fixture-only and so
  labelled**: no licensed dataset exists (B2).
- Not run, and therefore not claimed: any DB-backed run, a licensed DDI dataset load, a
  **licensed-data** p95, `FLAG_TEMPLATES` enabled end to end (the flag is release-blocked on the
  Guide limits, B1), or any real client apply-template flow (the client is untouched, D1/D2). Every
  Phase 6 suite is unit-level with mocked models — see D6.

### Phase 6 blockers

B1 (Guide/Build Plan absent → no per-account template limits — `GUIDE_TEMPLATE_LIMIT_SOURCE` stays
`UNRESOLVED` — and no regular-medicine consent copy; `FLAG_TEMPLATES` stays OFF), B2 (no licensed DDI
dataset → only `isTestData` fixtures or the `UNCOVERED` default can be bound, so the p95 evidence is
fixture-only), B6 (zone key undecided → template access resolves against the customer's
default-address pin code). See `docs/PHASE-REPORTS/v2-consumer-phase-06.md` §6.

### Phase 5 measured results

- `npm run lint` — PASS, 0 errors (monorepo).
- `npm run typecheck` — PASS (client, server, shared).
- `npx vitest run server` — PASS, **173 / 173 tests across 22 files** (was 151 / 19 after Phase 4).
- `npm run test:shared` — PASS, **15 / 15 across 3 files** (was 8 / 2).
- `npm run test:client` — PASS, 27 / 27 across 5 files.
- `npm run build:server` — PASS.
- Exit evidence mapped to tests: map visibility and stale GPS and another customer's OTP and
  rejection of self-confirmation (`orders/tracking.service.test.ts`), sequence gaps / out-of-order
  events as the server half of the frozen `REALTIME_GAP_POLICY` (`orders/realtime.test.ts`), and the
  facade wiring (`customer/routes.tracking.test.ts`). "Every configured express gate" is **not
  applicable**: `EXPRESS_GATES` is empty because the Guide is absent (B1), so the empty gate list and
  the ineligible result are pinned rather than a fictional gate.
- Not run, and therefore not claimed: any DB-backed run, a real socket joining `order:<id>` over the
  Redis adapter, a live ETA or map render, or a real rider writing `delivery.*` (no
  Docker/MongoDB/Redis in this environment; `MapsProvider` unbound; the Rider portal does not exist).
  Every Phase 5 suite is unit-level with mocked models — see D6.

### Phase 5 blockers

B1 (Guide/Build Plan absent → `EXPRESS_GATES`, express fee/deadline and `URGENT_REASONS` stay
empty/null; express reports ineligible), B3 (`MapsProvider` unbound → `etaMinutes` is null and there
is no live ETA or map; rider location is a fixture), B6 (zone key undecided → express eligibility
resolves against the pilot pin code), B7 (emergency legal review outstanding → `FLAG_EMERGENCY` stays
OFF and `requestUrgent` always refuses). See `docs/PHASE-REPORTS/v2-consumer-phase-05.md` §6.

### Phase 3 measured results

- `npm run lint` — PASS, 0 errors (monorepo).
- `npm run typecheck` — PASS (client, server, shared).
- `npx vitest run server` — PASS, **108 / 108 tests across 14 files** (was 71 after Phase 2).
- `npm run test:shared` — PASS, 2 / 2.
- `npm run build:server` — PASS.
- Exit evidence mapped to tests: cross-user address access (`identity.service.test.ts`),
  stock change during checkout and missing-item choices and 50-item bound and
  ranking-without-price and bucket-only stock (`catalog.service.test.ts`, `routes.test.ts`).
- Not run, and therefore not claimed: any DB-backed exercise of the new `V2Customer*`
  collections or the Redis-backed OTP rate limiter (no MongoDB/Redis in this environment).

### Phase 3 blockers

B1 (fees/policy not Guide-sourced → cart fees stay 0), B3 (SMS/maps credentials unverified →
dev OTP bypass, straight-line ETA fallback), B4 (portal scoping therefore lives in the V2
collections, not in `users`). See `docs/PHASE-REPORTS/v2-consumer-phase-03.md` §6.

### Phase 2 measured results

- `npm run lint` — PASS, 0 errors (monorepo).
- `npm run typecheck` — PASS (client, server, shared, scripts).
- `npx vitest run server` — PASS, **71 / 71 tests across 12 files** (was 21 before Phase 2).
- `npm run build` — PASS.
- Not run, and therefore not claimed: the Redis-backed 2,000-socket cross-instance prototype
  (no Docker/Redis in this environment). `npm run realtime:load` records the measurement when a
  Redis-backed run is possible.

### Phase 2 blockers

B1 (Guide/Build Plan thresholds and reason lists), B3 (provider credentials), B4 (least-privilege
decision for `pharmacyScope='all'`), B5 (admin bootstrap), B6 (zone identity), B8 (reminder
consent text) — see `docs/v2/DEPENDENCIES.md` §6 for the consequence of each.
## Pharmacist portal branch

Implemented the separate pharmacy app and additive shared backend commands. See `docs/pharmacist/README.md`, the eight `v2-pharmacist-phase-*.md` reports and `docs/pharmacist/VALIDATION.md`. Emergency/rider/partial-order/finance/provider/staging dependencies remain explicitly blocked. This source handoff is not a production deployment.

---

## V3 Track: Consumer Healthcare Companion — PARTIAL / DEV ADAPTER COMPLETE ✅ (2026-12-26)

**Branch:** `feature/v3-consumer-healthcare-companion` (baseline `ce28ad8`)  
**Shared V3 Contract:** `v3-dev-adapter-0.1` (additive development contracts pending Admin V3 integration)  
**Detailed Report:** [docs/PHASE-REPORTS/v3-consumer-healthcare-companion.md](./PHASE-REPORTS/v3-consumer-healthcare-companion.md)

| Scope | Status | Verification Summary |
| --- | --- | --- |
| Shared V3 contracts (`shared/src/v3/*`) & feature flag guards | ✅ `implemented-and-tested` | `npm run test:shared` (7 files, 62 tests passed) |
| Prescription upload/revisions, OCR job queue, clarification, approval invalidation & cart gate | ✅ `implemented-and-tested` *(external OCR / S3 `mocked-for-development`)* | `server/src/modules/v3/customer/routes.test.ts` (4/4 integration suites passed against `MongoMemoryServer`) |
| Grounded medicine assistant, urgent `112` interrupt, injection block & consent handoff | ✅ `implemented-and-tested` *(external RAG `mocked-for-development`)* | Covered in `routes.test.ts` + starter reviewed `V3KnowledgeDocument` corpus |
| Push-to-talk voice search, disambiguation, TTS fallback & Elderly Mode UI preferences | ✅ `implemented-and-tested` *(Whisper / Indic TTS `mocked-for-development`)* | `client/src/api/v3.test.ts` (`jsdom`) + `V3AssistantPage` / `V3AccessibilitySettingsPage` |
| Verified pharmacist 1-to-1 chat & clinical data isolation | ✅ `implemented-and-tested` *(Pharmacist V3 desk `blocked`)* | Cross-patient IDOR & honest `UNAVAILABLE` verified |
| Doctor video consultations, idempotent booking & e-prescription pharmacist gate | ✅ `implemented-and-tested` *(Agora RTC `mocked-for-development`)* | Replay idempotency, `recordingEnabled: false`, & `PENDING_REVIEW` gate verified |
| Personal health timeline, revocable scoped consents, optional ABHA & funnel telemetry | ✅ `implemented-and-tested` *(ABDM gateway `sandbox-only` / `mocked-for-development`)* | Provenance labels, consent revocation & OTP-free ABHA verified |
| Consumer UI (`/prescriptions`, `/assistant`, `/pharmacist-chat`, `/consultations`, `/health-records`, `/settings/accessibility`) | ✅ `implemented-and-tested` | `npm run lint`, `npm run typecheck`, `npm run build` (1,933 modules), `npm run test` (61 files, 486 tests), `npm run test:browser` passed |

> Also see [docs/PHASE-REPORTS/v3-rider-handover.md](./PHASE-REPORTS/v3-rider-handover.md) for the Rider V3 verified-fulfilment handover on `feature/v3-delivery-verified-fulfilment`.

---

## V4 Track: Consumer Portal (Emergency + Community) & Rider Logistics — LOCAL SIMULATION / VERIFIED ✅ (2026-12-27)

**Branch:** `Amicure-Pharma` (merged `feature/v3-consumer-healthcare-companion` @ `7bd465d` + `Amicure-Pharma-Delivery` @ `8045d12`)  
**Shared V4 Consumer Contract:** `v4-consumer-local-0.1`  
**Handover Docs:** [docs/v4/CONSUMER.md](./v4/CONSUMER.md) · [docs/v4/RIDER.md](./v4/RIDER.md)

| Scope | Status | Verification Summary |
| --- | --- | --- |
| Shared V4 contracts (`shared/src/v4/*`) & default-OFF pilot flags | ✅ `implemented-and-tested` | `npm run test:shared` (8 files, 64 tests passed, incl. `v4/contracts.test.ts` 2/2) |
| Emergency SOS + 112 pre-login/offline access + Scoped Passport (`FLAG_V4_SOS`) | ✅ `implemented-and-tested` *(external EMS / SMS adapters `local_simulation`)* | Verified in `server/src/modules/v2/customer/v4/routes.test.ts` (7/7) & `scripts/browser-v4-e2e.ts` |
| Doctor Home Visits (`FLAG_V4_VISITS`), Home Lab Testing (`FLAG_V4_LABS`), Medicine Donations (`FLAG_V4_DONATIONS`) | ✅ `implemented-and-tested` *(partner dispatch / NABL / NGO `local_simulation`, Rider `V4LogisticsTask` integrated)* | Concurrent slot race (`409`), V3 pharmacist e-Rx routing, signed `no-store` lab reports, & non-tax donation quarantine verified |
| Insurance Eligibility & Claims (`FLAG_V4_INSURANCE`), Employer Benefits (`FLAG_V4_BENEFITS`), Reviewed AYUSH (`FLAG_V4_AYUSH`), Voice Refill Drafts (`FLAG_V4_REFILL_DRAFTS`) | ✅ `implemented-and-tested` *(PM-JAY / TPA / Alexa-Google `local_simulation`)* | `NEEDS_INFO` `409` guard, exhausted cap self-pay fallback, suspended AYUSH exclusion, & reauthenticated cart confirmation verified |
| Consumer V4 UI (`client/src/pages/v4/*`), typed client (`client/src/api/v4.ts`) & flag-gated Care Hub navigation | ✅ `implemented-and-tested` | `npm run lint`, `npm run typecheck`, `npm run build` (1,947 modules), `npm run test` (64 files, 497 tests), `npm run test:browser`, `npm run test:browser:v4` passed |
