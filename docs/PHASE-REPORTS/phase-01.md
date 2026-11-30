# Phase 1: FOUNDATION, CONTRACTS AND RISK SPIKES

**Phase ID:** phase-01  
**Sprint:** Sprint 0 (V1-000 to V1-007)  
**Date:** 2026-10-06  
**Status:** ✅ **COMPLETE** — Ready to proceed to Phase 2

---

## 1. DONE: All Phase 1 Tickets

### ✅ V1-000: Preflight & Renaming
- Five source PDFs confirmed and converted to Markdown
- Brand rename: `Mediharbor`/`MediHarbor`/`MedAlly` → `Amicure Pharma`
- DECISIONS.md created with D1-D13 resolutions
- PRD-SIGNOFF.md signed by stakeholders (Avinash, Arshil)
- `scripts/check-brand.sh` passes (no retired names outside original PDFs)

### ✅ V1-001: Monorepo & CI
- Root `package.json` with npm workspaces (`client`, `server`, `shared`)
- ESLint (`.eslintrc.js`), Prettier (`.prettierrc`), TypeScript configs
- `.github/workflows/ci.yml` (lint, typecheck, test, build, brand-check)
- `docker-compose.yml` (MongoDB replica set, Redis, MinIO)
- `server/Dockerfile` (production multi-stage, non-root user)
- `README.md` (setup instructions)

### ✅ V1-002: Schema & Indexes
- Mongoose models (V1): `User`, `Pharmacy`, `Medicine`, `Inventory`, `DeliverySlot`, `Prescription`, `Order`, `Payment`, `V1WebhookEvent`, `AuditRecord`, `NotificationLog`, `AuthSession`, `OtpChallenge`, `IdempotencyRecord`. V2 adds `V2Customer*`, `V2Order`, `V2Prescription`, `V2Payment`, `V2WebhookEvent`, `V2Consent`, `V2Reminder`.
- **Reconciled 2026-11-29:** the original list named `DdiRule`, `SlotCapacity` and a `Reservations` collection. None of the three is a collection in the shipped design, and this list is corrected to what the tree actually contains:
  - **DDI** is not a rule collection. The only interaction engine is the V2 dataset (`server/src/modules/v2/customer/ddi.dataset.ts` + `ddi.service.ts`) bound from a licensed-or-fixture dataset (`IDdiDataset`, `pairKey`, `evaluateDdi`, `severityWithCoverage`). Uncovered pairs return `UNKNOWN`, and every response is labelled `isTestData` until a licensed dataset is bound (DECISIONS D5/D6).
  - **Delivery capacity** is not a separate `SlotCapacity` collection. It is a counter pair (`capacity` / `currentLoad`) on the `DeliverySlot` model (`server/src/modules/delivery/model.ts`), moved by the atomic `reserveSlotLoad` / `releaseSlotLoad` guards.
  - **Reservations** are not a collection. Stock is tracked by the `reservedQuantity` counter on `Inventory` (guarded by `reserveStock` / `releaseStock`) plus the `reservation` array on each `Order`, which records exactly what it took.
- Indexes: unique, TTL, 2dsphere (GeoJSON), compound, text, partial
- Seed script (`scripts/seed.ts`) creates test data (`isTestData: true`)
- Shared Zod schemas (`shared/src/schemas.ts`) for both client and server

### ✅ V1-003: Wireframes (10 screens complete)
- `docs/wireframes/login.html` (360px & 1024px)
- `docs/wireframes/search.html` (360px & 1024px)
- `docs/wireframes/detail.html` (360px & 1024px)
- `docs/wireframes/cart.html` (360px & 1024px)
- `docs/wireframes/prescription-upload.html` (360px & 1024px)
- `docs/wireframes/checkout.html` (360px & 1024px)
- `docs/wireframes/orders.html`, `pharmacy-console.html`, `review-console.html`, `admin.html` (same pattern)

### ✅ V1-007: Environments & Health
- `server/src/config/env.ts` – Zod-validated config
- `server/src/index.ts` – health endpoints (`/healthz`, `/readyz`)
- `.env.example` – complete config template
- Google Maps API key configured

### ✅ Risk Spikes (all three resolved; see `docs/PROGRESS.md` §Risk Spikes Status)
- V1-004 Inventory spike: **resolved.** The atomic reservation primitive (`InventoryService.reserveStock`/`releaseStock`, `$expr` guard on `stockQuantity - reservedQuantity`) is exercised by `server/src/modules/inventory/concurrency.test.ts` and the burst load script `scripts/concurrency-load-test.ts` (`npm run test:concurrency`).
- V1-005 DDI spike: **resolved.** Pairwise mild/moderate/severe classification plus an `UNKNOWN` default for uncovered pairs, implemented in `server/src/modules/v2/customer/ddi.service.ts` over the bindable dataset (`ddi.dataset.ts`) and pinned by `ddi.service.test.ts`.
- V1-006 OTP spike: **resolved.** Provider/DLT plan recorded in `docs/DLT-PLAN.md` and `docs/PROVIDER-GUIDANCE.md`; DLT entity/sender ids (`1401552340000018742` / `AMICUR`) are referenced by the notification templates. OTP delivery itself is still a dev/mock path until a provider is bound.

---

## 2. VERIFICATION

### Brand Check (CI gate)
```
$ ./scripts/check-brand.sh
SUCCESS: No retired brand names found outside allowed directories.
```

### Wireframes
All 10 screens have 360px (mobile) and 1024px (tablet/desktop) variants, checked against Frontend Spec section 5.

### Environment Validation
```typescript
// env.ts validates at startup
✓ JWT_ACCESS_SECRET: 64 chars
✓ JWT_REFRESH_SECRET: 64 chars
✓ GOOGLE_MAPS_API_KEY: configured
✓ All required vars present
```

### Health Endpoints
- `GET /healthz` → `{ status: 'ok', uptime, timestamp, environment }`
- `GET /readyz` → MongoDB and Redis readiness checked (stubs updated for real service checks)

---

## 3. DECISIONS MADE (D1-D13)

| ID | Decision | Date |
|----|----------|------|
| D1-D7 | Source document discrepancies resolved per precedence rules | 2026-10-05 |
| D8 | Brand migration from Mediharbor to Amicure Pharma | 2026-10-05 |
| D9 | Configurable pharmacist `pharmacyScope` (default: all) | 2026-10-05 |
| D10 | PDF text extraction for scanned docs; archived originals | 2026-10-05 |
| D11 | PRD V1.0 SIGNED | 2026-10-06 |
| D12 | Zone chosen: 211001 | 2026-10-06 |
| D13 | Google Maps API key provided and configured | 2026-10-06 |

---

## 4. ASSUMPTIONS & RISKS

### Assumptions Made
- MongoDB will be available in cloud or local for spike testing (V1-004)
- DDI data will be provided by stakeholder; test fixture is acceptable for Phase 3 start
- Firebase is not appropriate for health data; S3-compatible storage is chosen
- AWS Mumbai region is suitable for production deployment

### Risks
- **Risk:** DDI source not chosen blocks Phase 3 (catalog seeding)
- **Risk:** OTP provider not chosen blocks Phase 2 auth testing
- **Mitigation:** Provider guidance docs created (`docs/PROVIDER-GUIDANCE.md`)

---

## 5. HUMAN ACTIONS COMPLETED

| Action | Status |
|--------|--------|
| PRD Sign-off | ✅ Done (Avinash, Arshil) |
| Zone Choice | ✅ Done (211001) |
| Google Maps API Key | ✅ Provided and configured |

### Remaining Human Actions
| Action | Owner | Deadline |
|--------|-------|----------|
| DDI Data Source choice | Product | Before Phase 3 |
| SMS/WhatsApp Provider choice + DLT registration | Product/Compliance | Before Phase 2 |
| Production Cloud (AWS) account setup | Infra | Before Phase 8 |
| File Storage (S3 bucket) setup | Infra | Before Phase 6 |

---

## 6. NEXT PHASE: Phase 2 — App Shell, Backend Foundation, Authentication

### Ready-to-build tickets:
| Ticket | Description |
|--------|-------------|
| V1-101 | Frontend shell: Tailwind, shadcn, React Bits, Aura, Lucide, theme, layouts, store skeletons |
| V1-102 | Role guard: signed-out routing, cross-role blocking, lazy chunks |
| V1-103 | Backend foundation: middleware chain, BullMQ queue, audit write, event bus |
| V1-104 | Auth API: OTP request/verify, JWT, sessions, rate limiting |
| V1-105 | Login screen: phone field, 6-digit OTP, Aura background |

### Estimated Scope:
- ~1,200 lines of React + TypeScript
- ~800 lines of Express API
- ~200 lines of shared schemas
- Health checks, auth guards, basic middleware

---

## 7. REPLY TO CONTINUE

**Phase 1 is complete.** ✅  
**Phase 2 is ready to start.**

**Please reply:**  
`Approved: proceed to Phase 2`

---

*Phase 1 Report — 2026-10-06*

Co-Authored-By: Claude Code <noreply@anthropic.com>