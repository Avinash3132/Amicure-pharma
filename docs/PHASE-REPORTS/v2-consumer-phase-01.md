# V2 Consumer — Phase 1 Report: V1 Audit and Shared Architecture

**Ticket prefix:** `V2-C-01-NN`
**Date:** 2026-11-20
**Portal:** Consumer (canonical identity: `customer`)
**Status:** COMPLETE
**Design impact:** none (read-only audit + tests + docs; no product file changed)

---

## 1. Inspected sources

| Source | Location | Notes |
|---|---|---|
| Consumer build prompt | `01_Consumer_Prompt.pdf` (8 pp.) | Text-extracted and analysed; full contract captured in `docs/v2/PLAN-CONSUMER.md` §1 |
| V1 PRD / Security / Architecture / Frontend / Tickets | `docs/source/1-PRD.md` … `5-Feature_Tickets.md` | Present |
| Repository audit | `docs/PHASE-REPORTS/repository-audit-2026-10-23.md` | Present; contradicts historical completion claims |
| Progress ledger | `docs/PROGRESS.md` | Present; carries its own audit warning banner |
| Decisions | `docs/DECISIONS.md` | Present |
| API doc | `docs/API.md` | Present |
| Wireframes | `docs/wireframes/*.html` | 6 of 10 present (cart, checkout, detail, login, prescription-upload, search). Orders, pharmacy-console, review-console and admin wireframes are **absent**. |
| **V2 Guide** | `docs/source/v2/AMICURE_PHARMA_V2_GUIDE.md` | **ABSENT — blocker B1** |
| **V2 Build Plan** | not found | **ABSENT — blocker B1** |
| Logo | `client/public/brand/logo.png` | Present, 768×768, transparent. Canonical path differs from the master prompt's assumed root `logo.png`. |

## 2. Repository identity and baseline

- **Commit inspected:** `b375353bc808f6a1ad1335b35ffbf3c9a192bb9e` — *Initial commit: Amicure Pharma monorepo*, Sun Nov 15 19:14:04 2026 +0530.
- **Branch:** `master`. **Tags:** none.
- **Working tree at audit start:** clean except the untracked `docs/v2/` directory added by this plan.
- **Workspaces:** `client`, `server`, `shared` (npm workspaces, root `package.json`).

### 2.1 Baseline command results (actually run)

| Command | Result | Notes |
|---|---|---|
| `npm install` | PASS | 823 packages, 8m, 17 advisories (12 moderate, 3 high, 2 critical) |
| `npm run lint` | **PASS** (0 errors) | Root `.eslintrc.cjs` exists and lints `client`, `server`, `shared` |
| `npm run typecheck` | **FAIL on first run** | `typecheck:client` PASS; `typecheck:server` fails with `TS2307: Cannot find module '@amicure/shared'` in `auth/routes.ts` and `medicines/routes.ts` — the workspace package resolves to `shared/dist`, which is not built |
| `npm run build:shared` then `npm run typecheck:server` | PASS | Server typecheck **requires** `shared` to be built first; the root `typecheck` script does not encode that ordering |
| `npm run test` | PASS — **38 tests** | client 27 (5 files), server 9 (2 files), shared 2 (1 file) |
| `npm run build` | not run in Phase 1 | Deferred to Phase 2 where the build graph is corrected |

**Test-count discrepancy:** `docs/PROGRESS.md` claims 181/181 tests. The checkout
contains **38**. Historical phase counts are not reproducible and must not be cited as
evidence.

## 3. API inventory

Full route inventory, the client-called-but-absent surface, target `/api/v2` facades, role
matrix, Socket.IO namespaces and the isolation matrix are in
[ROUTE-MAP.md](../v2/ROUTE-MAP.md).

Summary of the server as it exists:

- Modules: `auth`, `medicines`, `pharmacies`, `inventory`, `orders`, `delivery`, `users` (model only).
- Middleware: `requestId` → helmet → cors → `express.json` (preserves `rawBody`) → `cookieParser`.
- Redis is used **only** for rate limiting (`consumeRateLimit`, in-memory fallback).
- Mongoose models: `User`, `OtpChallenge`, `AuthSession`, `Medicine`, `Pharmacy`, `Inventory`, `Order`, `DeliverySlot`.

Confirmed **absent**: payments/webhook module, prescriptions module, notifications worker,
queue/worker infrastructure of any kind, audit service, Socket.IO/realtime transport,
feature-flag module, idempotency helper, Razorpay integration, S3/storage adapter, maps adapter.

## 4. Defect classification

### P0 — critical (data loss, money, safety, or broken core invariant)

| ID | Defect | Evidence | Consequence |
|---|---|---|---|
| V2-C-01-01 | Order creation performs **no inventory reservation** | `OrderService.createOrder` validates medicines and increments the delivery-slot load, then saves the order. No call to `InventoryService.reserveStock`. | Overselling. The `onHandQty >= reservedQty` invariant is never engaged on the order path. |
| V2-C-01-02 | Order model has **no `pharmacyId`** and no leg concept | `server/src/modules/orders/model.ts` fields: `userId`, `items`, `totalAmount`, `deliverySlotId`, `status`, `shippingAddress` | The "exactly one store and one leg" invariant is unrepresentable. |
| V2-C-01-03 | **No prescription gate** exists | No prescriptions module; orders move `pending → confirmed → shipped → delivered` with no Rx check | Rx-only medicines can be ordered and fulfilled without pharmacist approval. |
| V2-C-01-04 | **No payment module**; `paymentMethod` is accepted by `CreateOrderSchema` but never persisted or acted on | `Order` model has no payment fields; no webhook handler despite `rawBody` being preserved | Online payments cannot be verified; COD has no authorized path; refunds impossible. |
| V2-C-01-05 | Order status enum is a **single undifferentiated machine** (`pending/confirmed/shipped/delivered/cancelled`) | `orders/model.ts` | Order, payment, leg and delivery state machines required by the prompt cannot be distinguished or synchronized. |
| V2-C-01-06 | Client calls **21 endpoints that do not exist**, including the entire cart-validation, prescription and admin surfaces | `client/src/api/{admin,prescriptions,medicines,pharmacies}.ts` vs server routes | Cart validation, prescription upload, admin console and re-route UX are non-functional against the real server. |

### P1 — high (build/verification broken, security-relevant gaps)

| ID | Defect | Evidence |
|---|---|---|
| V2-C-01-07 | `npm run typecheck` and `npm run build` fail on a clean checkout because `@amicure/shared` resolves to an unbuilt `dist/` | Baseline run, §2.1 |
| V2-C-01-08 | `vitest.config.ts` aliases `amicure-pharma-shared` → `./shared/src/schemas.ts`; **no such file exists** | `vitest.config.ts` vs `shared/src/index.ts` |
| V2-C-01-09 | `requireRoles("admin")` guards `POST /api/v1/inventory/reserve` — an admin-only reservation primitive reachable without ownership scoping | `inventory/routes.ts` L214 |
| V2-C-01-10 | CORS uses a single `CORS_ORIGIN` with `credentials: true`; no per-portal origin mapping, no trusted-host → portal validation, no trusted-proxy configuration | `server/src/index.ts` L50-55 |
| V2-C-01-11 | Refresh-token cookie is not `__Host-` prefixed, not `SameSite=Strict`, and has no documented `Path=/`/no-`Domain` constraint | `auth/routes.ts` |
| V2-C-01-12 | Server test suite covers only 2 files (auth middleware, inventory service); there are **no tests** for order creation, sessions or stock reserve/commit/release | Test inventory |
| V2-C-01-13 | `eslint-plugin-jsx-a11y` is a declared devDependency but is not loaded by the root ESLint config | `client/package.json` vs `.eslintrc.cjs` |

### P2 — medium

| ID | Defect | Evidence |
|---|---|---|
| V2-C-01-14 | `OrderService.createOrder(orderData: any)` — the `any` defeats the shared Zod contract | `orders/service.ts` L10 |
| V2-C-01-15 | `MedicineSearchSchema` is defined in `shared` but the client and Vite dev mock reimplement search/pagination independently | `client/vite.config.ts` `devMedicineMock` |
| V2-C-01-16 | Inventory model uses `stockQuantity`/`reservedQuantity` while the shared/service layer names them `onHandQty`/`reservedQty` | `inventory/model.ts` vs `service.ts` — naming drift to reconcile before V2 contract freeze |
| V2-C-01-17 | Zone documentation conflicts: `PROGRESS.md` names `211001` Prayagraj in one section and Mumbai in another; the audit report also references `211001` Prayagraj | Blocker B6 |
| V2-C-01-18 | No `docs/UI-LIBRARY.md` although the prompt requires it be kept current | Absent |

### P3 — low (deferred, explicitly)

| ID | Defect | Note |
|---|---|---|
| V2-C-01-19 | Missing 4 wireframes (orders, pharmacy-console, review-console, admin) | Deferred; UI already implemented in `client/src/pages` |
| V2-C-01-20 | `razorpay`, `bullmq` declared as server dependencies but unused | Will be consumed by V2-C-04/V2-C-02 |
| V2-C-01-21 | Vite main bundle 695–707 kB (≈194–199 kB gzip) exceeds the <200 kB gzip target | Budget work scheduled in Phase 8 |

**P0 fixes are not applied in Phase 1** (per the approved "audit + characterization tests
only" execution mode). They are assigned to the owning phase: V2-C-01-01/02/05 → Phase 4,
V2-C-01-03 → Phase 4, V2-C-01-04 → Phase 4, V2-C-01-06 → Phases 3–4, V2-C-01-07/08 → Phase 2.

## 5. Legacy behaviours located (for migration, not removal)

| Behaviour | Location | V2 treatment |
|---|---|---|
| Price-ranked nearby pharmacy results | `PharmacyService.findNearby` returns geo-sorted stores; `client` renders them | V2 store ranking is **fulfil-all → ETA → distance, never price**; price ranking must not be introduced |
| Pharmacy "delivery" performed by pharmacist | `orders` `deliver` action + `ConsoleOrdersPage` | V2: only the rider drives `OUT_FOR_DELIVERY`/`DELIVERED`; pharmacists cannot set either |
| COD accepted without a captured-payment step | `CreateOrderSchema.paymentMethod` unused downstream | V2: COD gets an explicit authorized path while retaining stock/review/slot gates |
| Single `pharmacy_staff` role with implicit access | `middleware/auth.ts` role enum | V2: split into `store_staff` (no clinical) and `pharmacist`; unverified staff are not upgraded |

## 6. Missing prerequisites and human actions

All recorded in [PLAN-CONSUMER.md](../v2/PLAN-CONSUMER.md) §4 (B1–B9). Phase-1-relevant:

- **B1** V2 Guide + Build Plan absent → no Guide-sourced thresholds may be invented.
- **B6** zone conflict (`211001` Prayagraj vs Mumbai) → resolve before dispatch configuration.
- **B4** `pharmacyScope` legacy `'all'` handling undocumented → must be resolved before the
  role migration in Phase 2.
- Human: confirm the canonical zone, and provide or waive the V2 Guide.

## 7. Downstream handoff

Phase 2 (shared backend foundation and frozen contracts) is unblocked. It will:

1. Fix V2-C-01-07/08 (build graph and stale vitest alias).
2. Publish `docs/v2/SHARED-BACKEND-CONTRACT.md` and `docs/v2/DEPENDENCIES.md`.
3. Implement portal auth/ingress scaffolding, flags, audit, idempotency and realtime
   transport, with all later-owner endpoints **disabled** rather than returning fake success.

## 8. Verification

- Commands run and results: §2.1. Exact commands: `npm install`, `npm run lint`,
  `npm run typecheck`, `npm run build:shared`, `npm run typecheck:server`, `npm run test`.
- `git log -1 --format="%H %ad %s"`, `git rev-parse --abbrev-ref HEAD`, `git status --porcelain`, `git tag`.
- No product file was modified in this phase. Design is unchanged.

**Phase 1 status: COMPLETE.**
