# Phase 2 Report — Sprint 1: App Shell, Backend Foundation & Authentication

**Phase ID:** phase-02  
**Sprint:** Sprint 1 (V1-101 to V1-105)  
**Date:** 2026-11-29  
**Status:** ✅ **COMPLETE** — Ready to proceed to Phase 3

> **Why this report exists:** Phase 2 was the only phase with no report in `docs/PHASE-REPORTS/`. The
> work it describes was present in the tree but undocumented, so the phase could not be reviewed like
> the others. This report closes that documentation gap and records the phase against the current
> revision.

---

## 1. Delivered Tickets

| Ticket | Description | Files | Status |
|---|---|---|---|
| **V1-101** | Frontend shell: Tailwind, brand logo, theme store, error boundary, layouts, Zustand stores, API client with token refresh | `client/src/index.css`, `client/src/App.tsx`, `client/src/main.tsx`, `client/src/components/BrandLogo.tsx`, `client/src/components/ErrorBoundary.tsx`, `client/src/store/theme.store.ts`, `client/src/store/auth.store.ts`, `client/src/api/client.ts`, `client/src/layouts/CustomerLayout.tsx`, `client/src/layouts/ConsoleLayout.tsx` | ✅ DONE |
| **V1-102** | Role guard & lazy chunk routing (`/login`, customer layout, console layout, admin) with per-workspace isolation | `client/src/router/index.tsx`, `client/src/components/RoleGuard.tsx` | ✅ DONE |
| **V1-103** | Backend foundation: middleware chain, request id, audit writer, Redis client wrapper | `server/src/middleware/request-id.ts`, `middleware/error-handler.ts`, `middleware/auth.ts`, `modules/audit/model.ts`, `modules/audit/service.ts`, `modules/audit/routes.ts`, `lib/redis.ts`, `config/{env,auth,portal,flags}.ts` | ✅ DONE |
| **V1-104** | Auth API: mock/OTP request & verify, JWT access + rotating refresh tokens, session model, rate limiting, reuse detection | `server/src/modules/auth/routes.ts`, `modules/auth/service.ts`, `modules/auth/otp.model.ts`, `modules/auth/session.model.ts` | ✅ DONE |
| **V1-105** | Login screen (Aura background, 6-digit OTP boxes with paste, resend timer, inline validation, lockout messaging) | `client/src/pages/LoginPage.tsx` | ✅ DONE |

### Auth endpoints (mounted at `/api/v1/auth`)

| Method | Path | Purpose |
|---|---|---|
| POST | `/request-otp` | Issue an OTP for a phone number (rate-limited per phone and per IP) |
| POST | `/verify-otp` | Verify OTP, mint access + refresh tokens, create a session |
| POST | `/refresh` | Rotate the refresh token; reuse of a rotated token revokes the family |
| POST | `/logout` | Revoke the session |

---

## 2. Verification & Quality Gates

Re-run against the current revision (2026-11-29):

| Check | Command | Result |
| :--- | :--- | :--- |
| **Lint** | `npm run lint` | ✅ 0 errors (client, server, shared) |
| **Typecheck** | `npm run typecheck` | ✅ 0 errors (client, server, shared) |
| **Test suite** | `npm run test` | ✅ **450 / 450 tests across 51 files** (client 27/5, server 366/40, shared 57/6) |
| **Build** | `npm run build` | ✅ 0 errors (client 1,885 modules, server `dist`, shared `dist`) |
| **Brand check** | `npm run check-brand` | ✅ `SUCCESS` |

### Directly relevant suites

- `server/src/modules/auth/service.characterization.test.ts` — auth service contract.
- `server/src/middleware/auth.test.ts`, `middleware/portal-auth.test.ts`, `middleware/portal-context.test.ts` — the middleware chain.
- `server/src/config/auth.test.ts` — token/TTL configuration.
- `server/src/modules/audit/service.test.ts`, `modules/audit/append-only.test.ts` — the audit writer and its append-only guarantee.
- `client/src/store/auth.store.test.ts`, `client/src/store/theme.store.test.ts`, `client/src/lib/utils.test.ts` — the client shell.

---

## 3. Reconciliation Note — queue runtime and event bus

Earlier planning text for this phase (and for Phases 7 and 8) described **BullMQ queues/workers**
and a typed **event bus** (`server/src/events/bus.ts`, `server/src/queues/workers.ts`). Neither exists
in this repository and neither is needed by the shipped design:

- **Background work runs on plain intervals, not a queue.** The three periodic jobs the release
  depends on are `startHoldSweeper` (V2 holds), `startReminderSweeper` (V2 reminders),
  `startPaymentReconciliationSweeper` (V1-705) and `startHoldExpirySweeper` (V1-605). Each is a
  `setInterval` with `timer.unref()`, disabled under `NODE_ENV=test`. There is no Redis-backed queue
  runtime, so a queue would add an operational dependency for a handful of low-frequency updates.
- **Audit is written by direct call, not published to a bus.** Every mutating service imports
  `recordAudit` from `server/src/modules/audit/service.ts` and calls it inline; a failed audit write
  is logged and never fails the request. `AuditRecord` is append-only.
- **Notifications are dispatched through the provider registry** (`server/src/providers`), not via a
  `DomainEventBus`. Until a vendor is bound the send records a failed attempt with the real reason
  (`PROVIDER_NOT_CONFIGURED`), never a silent success.

`Redis` is still declared (`server/src/lib/redis.ts`) for the V2 rate-limiter and the realtime
adapter; it is not used to run a job queue.

---

## 4. Next Phase: Phase 3 (Sprint 2)

Medicine catalog, search indexing, search UI, detail screen and admin catalog CRUD —
see `docs/PHASE-REPORTS/phase-03.md`.
