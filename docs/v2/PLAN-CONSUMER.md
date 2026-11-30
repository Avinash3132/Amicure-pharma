# Amicure Pharma V2 — Consumer Portal Plan

**Source prompt:** `01_Consumer_Prompt.pdf` (V2 Build Prompts, 8 pages, prepared 15 November 2026)
**Portal:** Consumer — canonical app/API identity: **customer**
**Status:** PLAN — awaiting approval to execute Phase 1
**Plan prepared:** 2026-11-20

> This plan adapts the Consumer prompt to the **actual** checkout at
> `c:\Users\arshi\OneDrive\Desktop\Amicure-pharma`. Where the prompt's assumptions
> diverge from the repository, the divergence is recorded in section 2 rather than
> silently reconciled.

---

## 0. Standing decisions for this engagement

| # | Decision | Rationale |
|---|---|---|
| D1 | **Design freeze.** No changes to the existing visual design: `client/src/pages/*`, `client/src/layouts/*`, `client/src/components/*`, `client/src/index.css` tokens, typography, spacing, or `BrandLogo` rendering. | Explicit user instruction: "don't change the design, the design will be this." |
| D2 | V2 work is **behavioral and backend**. Any UI change must be additive, must reuse existing tokens and components, and must not alter layout or visual language. | Consequence of D1. |
| D3 | **Adapt to the existing layout** rather than restructuring to `apps/*` + `packages/*`. Portal separation is achieved with `PORTAL_MODE`, shared contracts and portal facades. | Avoids the largest source of design churn; preserves V1 intact per the prompt's "preserve V1 until approved cutover". |
| D4 | **One phase per approval.** No phase starts before the previous phase report is approved. | Prompt: "Do not proceed to Phase 2 until I approve the phase report." |
| D5 | **Never fabricate** missing Guide thresholds, reason lists, state transitions, DDI severities or compliance claims. Missing sources disable the dependent feature and are recorded. | Prompt: "Record conflicts; never silently invent absent Guide thresholds…" |
| D6 | Mocks and contract fixtures are development aids only and are **never** evidence of working integration. | Prompt: "mocks are for development/tests, never evidence of working integration." |

---

## 1. What the source prompt requires

### 1.1 Shared project contract (mandatory in every prompt)

- **Repository evidence at drafting:** commit `b375353bc808f6a1ad1335b35ffbf3c9a192bb9e`, inspected 15 Nov 2026.
- Root workspaces are `client` / `server` / `shared`.
- `docs/PROGRESS.md` opens with an audit warning; `docs/PHASE-REPORTS/repository-audit-2026-10-23.md` contradicts the historical "all phases complete" claims.
- Recorded as missing in the prompt's own inspection: payments/webhook and prescription-review implementations; `OrderService.createOrder` does not perform the documented inventory reservation or prescription gate.
- **The referenced V2 Guide and Build Plan were not found** among the supplied PDFs or the inspected repository files. This is a standing blocker for Guide-sourced values.
- The logo lives at `client/public/brand/logo.png`, **not** the root path assumed by the master prompt. Reuse unaltered; document the canonical location.
- Do not copy credential-looking values from old documents into generated files.

### 1.2 Architecture intent

- Four independent web apps: `customer` (Consumer), `pharmacist`, `rider`, `admin`.
  - Consumer↔customer and delivery-partner↔rider are **label mappings, not extra roles**.
  - `store_staff` must **not** inherit pharmacist clinical permissions.
- One shared Express + TypeScript modular monolith in `server/`; one MongoDB replica set; Redis/BullMQ workers; shared private file storage.
- Public and private ingress may run the same backend source with `PORTAL_MODE` exposing only the appropriate routers. A shared backend does not mean publicly exposing admin endpoints.
- Apps independently buildable; share `packages/ui`, `shared`, `api-client`, `realtime-client`, `config`. No app-to-app imports. `packages/ui` has no API calls or portal business rules. Browser apps never touch the database or server secrets.

### 1.3 Backend ownership and handoff (four prompts)

| Owner | Owns |
|---|---|
| **Consumer (this prompt)** | Shared foundation, portal auth/ingress scaffolding, contracts, customer facade, catalog reads, cart, order core, inventory reservation primitives, payment/refund core, slots/express eligibility, realtime transport, templates and reminders |
| Pharmacist | Pharmacist facade, partner store applications/staff invitations, inventory editing/freshness, prescription review, emergency sourcing/legs, shortage aggregation |
| Delivery Partner | Rider facade/applications, dispatch, delivery transitions, pickup/delivery codes, locations/ETA, cash-ledger posting |
| Admin | Admin facade/UI, approval decisions, zone configuration, moderation/exception workflows, reconciliation/settlement commands, audit queries, final release integration |

- **Consumer Phase 2 is the mandatory shared-contract checkpoint**: it creates `docs/v2/SHARED-BACKEND-CONTRACT.md` and the shared contracts for **all** portals before any independent feature work.
- `docs/v2/DEPENDENCIES.md` tracks readiness as `CONTRACT_ONLY`, `IMPLEMENTED`, `VERIFIED` or `BLOCKED`.
- Names proposed in the prompts become canonical only after reconciling with the repo. Later prompts read the existing contract; no redefining endpoints or collections.
- Shared changes require a documented compatible change, tests for every affected portal, and an additive migration where necessary. **One ticket owner at a time for shared files.** Never run four coding sessions editing `server/` simultaneously.

### 1.4 API and convention rules

- Facades: `/api/v2/customer`, `/api/v2/pharmacist`, `/api/v2/rider`, `/api/v2/admin` over common services.
- `/api/v1` stays **frozen** with usage metrics and deprecation notices; old endpoints must not bypass V2 authorization or delivery ownership. Legacy transitions are scoped by order version during migration.
- Error shape: `{ error: { code, message, details } }`.
- **Money in integer paise.** Timestamps stored UTC, displayed Asia/Kolkata.
- Optimistic version checks for state changes. Actor/resource-bound idempotency keys for retried mutations.
- Server computes totals, eligibility, authorization and next actions.
- Client DTOs are explicit allowlists — never raw database objects.

### 1.5 Identity, privacy, private administration

- Per portal: separate signing key/kid, audience, portal claim, OTP challenges, sessions, cookie, origin and Socket.IO namespace.
- Access tokens in memory; rotating refresh tokens hashed server-side in `__Host-` HttpOnly Secure SameSite=Strict host-only cookies, `Path=/`, no `Domain`. Refresh reuse revocation scoped to the session family.
- Same-origin reverse-proxied `/api` and `/socket.io` per portal, backed by the common server, to preserve host-only session isolation. Dev uses corresponding proxies; verify cookie behaviour with local HTTPS.
- Trusted proxies defined explicitly; never trust arbitrary forwarded headers or client-supplied portal fields.
- Validate trusted host-to-portal mapping, audience, role, resource ownership and account status on **every** request. CORS is a browser policy, not authorization. Protect cookie-authenticated mutations against CSRF.
- Account migration must add `portal` to accounts/sessions/challenges, replace the legacy unique-phone index with unique `(phone, portal)`, map existing roles and preserve ownership references.
- ~15-minute access tokens for public portals; an explicitly configured shorter privileged policy as needed.
- Inspect existing `pharmacyScope` decisions including any legacy `'all'` scope — never silently propagate global clinical access into a store-scoped portal.
- Admin: private ingress/VPN or identity-aware network gate, no public admin route exposure, TOTP, rate limits, 15-minute idle and 8-hour absolute session limits, sign-in alerts, hashed recovery codes. No public admin registration, links or public-origin CORS. Super-admin-controlled admin creation; controlled first super-admin bootstrap with no default credentials, then disable bootstrap; two-person recovery.
- Isolation matrix: token-portal × API-prefix × socket-namespace. Deny mismatches; test expired/revoked sessions, suspended accounts, cross-store/customer/rider IDs, forged Host/forwarded headers, DTO leaks.
- Data minimization: riders never receive medicine names, prescriptions, DDI or reminder data; pharmacists never receive customer phone or full delivery address; customers receive stock buckets, never exact stock counts.
- Signed prescription URLs require authorization, short expiry and access audit. Validate upload type, actual content and size; keep files private.
- Append-only audit records include portal, actor, resource, reason, timestamp and correlation ID.
- Redact secrets, codes, personal data, prescription content, health templates and location trails from logs and telemetry.

### 1.6 Business invariants

- Normal orders have exactly **one store and one leg**; enforced in domain transactions, embedded order-field database validators, tests and a scheduled consistency checker. (MongoDB document validators cannot validate cross-collection leg counts.)
- Reserve multi-item stock atomically; `onHandQty >= reservedQty`; commit stock at `PACKED`; release on valid rejection/cancellation/expiry.
- Preserve the **15-minute payment hold** and **2 km nearby default** unless the Guide changes them.
- Re-routing requires customer confirmation, revalidation and a new valid reservation. **Never automatically substitute medicines.**
- Rx orders cannot progress beyond `PENDING_PRESCRIPTION` until an authorized pharmacist approves.
- Missing DDI coverage or `UNKNOWN` severity requires pharmacist verification; `SEVERE` requires explicit pharmacist acknowledgement. Only supplied/licensed clinical data; synthetic fixtures are `isTestData` and rejected by production loaders. DDI copy says "no interaction found in our data", **never** "safe".
- Order, payment, leg and delivery state machines stay distinct and synchronized by guarded domain commands.
- COD must not wait for a nonexistent captured-payment webhook: specify its explicit authorized path while keeping stock, review and slot gates.
- Razorpay raw-body signature verification and deduplicated webhook processing determine online payment state. Browser callbacks only show "Confirming payment".
- Refunds idempotent; capture-after-hold-expiry handled without confirming an unfulfillable order; total refunds ≤ capture; item allocations reconcile.
- Riders collect COD; immutable cash entries, not mutable balance edits.
- Delivery transitions drive `OUT_FOR_DELIVERY` and `DELIVERED`; pharmacists cannot set either for V2. Completion requires valid customer OTP and applicable cash checks. Admin cannot bypass this; exceptions need explicit audited failure/recovery paths.
- Emergency = pharmacist-confirmed fulfilment exception, never routine splitting and never a medical emergency service. At most three approved stores, one rider, per-leg pickup codes, one final delivery OTP, one payment/COD total. Flag stays OFF until legal review and dependent contracts resolve.

### 1.7 Realtime

- Socket.IO v4 + Redis adapter; server-selected rooms and validated stock subscriptions (≤50 items).
- Versioned events emitted only after commit, carrying `event`, `orderId` where relevant, `seq`, `ts` and minimized data. Durable outbox/recovery where missing events matter. REST remains authoritative.
- On gaps/reconnect/outage: refetch and poll.
- Socket messages never perform business mutations; authenticated subscription control and validated rider location are allowed.
- Disconnect revoked, expired or suspended sessions.
- Location collected only while online for dispatch or on an active delivery; customer visibility only during `OUT_FOR_DELIVERY`; TTL retention, rate/accuracy/speed checks, explicit consent.

### 1.8 Flags

Per-zone, **default OFF**: `FLAG_REALTIME`, `FLAG_RIDERS`, `FLAG_EXPRESS`, `FLAG_EMERGENCY`, `FLAG_TEMPLATES`, `FLAG_REMINDERS`, `FLAG_SHORTAGE`. Enforced server-side as well as in UI. Unavailable unfinished features stay hidden.

### 1.9 Stack, scope and quality

- Keep React + Vite + strict TypeScript, Tailwind/shadcn, Zustand, TanStack Query, React Router, RHF/Zod; Express, MongoDB, Redis/BullMQ, pino/Sentry; Vitest, Testing Library, MSW, Supertest, Playwright, axe. **Add only master-prompt-approved dependencies.**
- Explicitly out of scope: price comparison/ranking by price, salt/substitution recommendations, routine split-order routing, OCR, chatbot/RAG, voice, consultations, pharmacist chat room, health records/ABDM, ambulance/SOS, donation, testing/insurance/AYUSH/blockchain, extra languages/zones, native apps, automated rider payouts, multi-order batching, masked calling. **Web PWA is in scope.**
- Brand: Amicure Pharma; `logo.png` via shared `BrandLogo`; run the repository brand checker without reproducing retired names in new product files. Original source PDFs stay intact and scoped out of generated-code brand checks.
- Tokens: background `#F7F5E8`/`#0E2418`; surface `#FFFFFF`/`#16341F`; foreground `#22332B`/`#EAF2EC`; primary `#1B5E3B`/`#7FB98A`; primary-foreground `#FFFFFF`/`#0E2418`; secondary `#4E9A51`/`#4E7A58`; accent `#A8C6A2`/`#4E7A58`; muted `#53665B`/`#A7BDAE`; border `#D9D6BF`/`#2B4C37`; danger `#B3261E`/`#F2A097`; warning `#8A5A00`/`#E8BE6A`. IBM Plex Sans UI, Bricolage Grotesque headings, tabular prices, 16px cards, 12px controls. Light/dark/system theme. Do not use light secondary or dark accent for small text. Status uses icon and text.
- A11y/responsive: Consumer starts at 360px; consoles support 768/1024px; labelled inputs, keyboard navigation, focus visibility, reduced motion, ≥44px targets (rider 48px). Effects only on customer login/home header or other portals' login — never on clinical review, payments, codes, forms, tables, errors or state-changing actions.
- Per phase run applicable lint, typecheck, unit/integration tests, build, brand/palette/boundary checks, isolation suite once available, secret and dependency scans. Run the entire workspace before merging shared changes. **Record exact commands and results**; never invent a pass. Customer entry target <200 KB gzipped with lazy maps.
- Migrations: dry-run-default, idempotent, on local/staging copies with backups and rollback plans. **No production mutation, destructive migration, release or V1 removal without explicit authorization.**

### 1.10 Execution process

- One phase at a time; audit existing implementations first and reuse verified work.
- Ticket IDs `V2-C-{PHASE}-{NN}`; feature branch; ticket-sized commits where repository policy allows.
- Do not overwrite user changes or move an existing baseline tag.
- Maintain `docs/DECISIONS.md`, `docs/API.md`, `docs/v2/SHARED-BACKEND-CONTRACT.md`, `docs/v2/DEPENDENCIES.md`, `docs/PROGRESS.md`.
- Reports at `docs/PHASE-REPORTS/v2-consumer-phase-NN.md`, covering completed/partial tickets, exact verification, files/contracts changed, migrations, flags, missing prerequisites, human actions, downstream handoff and next phase.
- Stop at each phase end and request `Approved: proceed to {Portal} Phase N`.
- A phase with missing integration remains **PARTIAL**. Contract-fixture verification ≠ real-backend E2E verification.

---

## 2. Repository baseline vs prompt assumptions

Verified against the current checkout on 2026-11-20.

| Area | Prompt assumption | Actual repository | Consequence |
|---|---|---|---|
| App structure | `apps/customer`, `apps/pharmacist`, `apps/rider`, `apps/admin`; `packages/*` | Single `client/` (React + Vite) with customer routes, `/console` and `/admin`; single `shared/` | Adopt D3: keep layout, achieve portal separation with `PORTAL_MODE` + facades. Route map to be produced in Phase 1. |
| Server modules | payments/webhook, prescriptions, notifications, audit, admin, realtime present or planned | `server/src/index.ts` mounts only `/api/v1/{auth,medicines,pharmacies,inventory,orders,delivery}`; modules present: `auth`, `medicines`, `pharmacies`, `inventory`, `orders`, `delivery`, `users` | Confirms the audit. Payments, prescription review, notifications, audit and realtime transport must be built. |
| Order core | `OrderService.createOrder` performs inventory reservation + Rx gate | To be re-verified in Phase 1 (prompt's own inspection says it does not) | Phase 1 characterization tests pin actual behaviour before any change. |
| V2 Guide | `docs/source/v2/AMICURE_PHARMA_V2_GUIDE.md` + Build Plan | **Absent** | Standing blocker (see §4). |
| Logo | root `logo.png` | `client/public/brand/logo.png` (768×768, transparent) | Document canonical path; reuse unaltered; do not move (D1). |
| Dev ports | 5173 / 5174 / 5175 / 5176 + API 4000 | Client on 5173; API on 3000 | 5173 stays as the customer app. New portals get 5174–5176; V2 API on 4000 alongside frozen v1. |
| Lint gate | `npm run lint` | `.eslintrc.cjs` exists at the repo root; the 2026-10-23 audit recorded no ESLint config at that time | Phase 1 must re-run and record the real result. |
| Progress claims | V1 incomplete | `docs/PROGRESS.md` claims all 10 phases complete, contradicted by its own audit banner | Treat historical checkmarks as unverified (D5). |
| Design | Not addressed | Full customer/console/admin UI already implemented | Frozen by D1. |

### 2.1 Blast radius note

The prompt mandates that Consumer Phase 2 publish contracts for **all four** portals and that Phase 2 is the mandatory checkpoint before any prompt makes feature changes. Since Pharmacist / Rider / Admin are separate prompts, this plan executes Consumer scope only and records cross-portal dependencies in `docs/v2/DEPENDENCIES.md` rather than implementing them.

---

## 3. Phase plan (adapted)

Each phase lists: scope, exit evidence, and design impact under D1/D2.

### Phase 1 — V1 audit and shared architecture  *(ticket prefix `V2-C-01-NN`)*

- **Scope:** inspect V1 package scripts, data models, API routes, auth/session handling, stock transactions, payments, order transitions, branding and existing tests. Record an actual commit SHA, baseline command results and an API inventory. Find every legacy price-ranking, pharmacy delivery and COD action. Classify defects P0/P1/P2/P3; fix critical regressions with tests; defer lower-risk work explicitly. Inventory the missing Guide, Build Plan and logo rather than fabricating them. Create architecture/security/frontend delta docs, four-portal route maps, source-to-ticket coverage and mobile wireframes.
- **Execution mode (approved):** audit + characterization tests only.
- **Exit evidence:** characterization tests covering order creation, stock reserve/commit/release, Rx gate, payment replay and sessions; recorded missing access/data/commands; defect classification; four-portal route map; delta docs.
- **Design impact:** none (read-only inspection plus new test files).

### Phase 2 — Shared backend foundation and frozen contracts  *(V2-C-02-NN)*

- **Scope:** extract shared packages and independently buildable app shells **while preserving V1**. Common auth infrastructure for every portal, origin/host mapping, private-admin ingress configuration, deny-by-default admin routers **before** any admin feature ships. Publish all four portal schemas, endpoint contracts, minimized DTOs, event contracts, role matrix, transition tables and ownership map. Implement shared realtime transport, polling client, flags, audit helpers, provider interfaces, error/idempotency conventions and migration scaffolding. Later-owner endpoints stay **disabled**, never fake-success. Dev ports 5173/5174/5175/5176, API 4000. Document how `pharmacy_staff` migrates to explicitly scoped `store_staff`/`pharmacist` permissions without upgrading unverified staff. Produce `docs/v2/SHARED-BACKEND-CONTRACT.md` and `docs/v2/DEPENDENCIES.md`.
- **Exit evidence:** all shells build independently; cross-portal API/socket matrix, refresh-reuse, cookie isolation and field-leak tests; 2,000-socket prototype across two instances with measured results or recorded blockers.
- **Design impact:** none (server + docs + new app shells; frozen pages untouched).

### Phase 3 — Consumer identity, catalog and store-locked cart  *(V2-C-03-NN)*

- **Scope:** consumer OTP login/logout, session expiry with safe return, profile/address screens, debounced catalog search, medicine details with Rx/DDI flags. Approved serviceable-store lookup and whole-cart validation. Rank by fulfil-all → ETA → distance, **never price**. Store-locked cart with explicit switch-store or item removal, rechecking the entire cart. Show MRP, selling price, fee breakdown and stock buckets; live stock uses shared transport with fallback. No comparison widget, no substitute recommendations. Stock freshness via the Pharmacist-owned contract.
- **Exit evidence:** cross-user cart/address access tests, stock change during checkout, ranking independence from prices, missing-item choices, 50-item subscription limit, exact inventory quantities absent from customer responses.
- **Design impact:** reuse existing pages/components unchanged; wiring only.

### Phase 4 — Orders, prescriptions, checkout and payment core  *(V2-C-04-NN)*

- **Scope:** single-store order/leg invariants, transaction-safe inventory/slot reservation, idempotent creation, 15-minute hold expiry, explicit COD transition rules. Customer prescription upload and review-pending UI consuming the Pharmacist review-decision contract. Server-owned totals, Razorpay checkout integration, webhook truth, reconciliation inputs, refresh-safe confirming state, cancellation before packing, explicit re-route offers, partial-item consent/refund commands. Bind payment/review approvals to current cart/order version. Handle stock/slot loss while awaiting review and late payment capture.
- **Exit evidence:** concurrent stock/slot tests, duplicate-create and webhook tests, Rx-bypass tests, hold expiry/release, captured-after-expiry handling, refund arithmetic. Clinical approval must use the real Pharmacist service before the cross-portal flow is claimed passing.
- **Design impact:** reuse existing Checkout / PaymentConfirm / uploader components.

### Phase 5 — Live tracking, express and urgent-order experience  *(V2-C-05-NN)*

- **Scope:** realtime order stepper, last-updated/disconnected states, polling recovery. Lazy-load map only for eligible `OUT_FOR_DELIVERY` orders; show ETA, rider progress and delivery OTP through an owner-only endpoint. Never expose pickup codes in consumer UI. Backend express eligibility/fee/deadline contracts using Guide gates; Rx SLA starts at approval; express dispatch trigger is `ACCEPTED`. Urgent toggle, fixed reason selection, notice, limit errors, pharmacist confirmation status, proposed emergency legs, explicit partial consent. Leave express/emergency disabled until eligibility rules and downstream services are verified.
- **Exit evidence:** sequence gaps and out-of-order events, map visibility, another customer requesting an OTP, stale GPS, every configured express gate, rejection of customer self-confirmation.
- **Design impact:** reuse existing `OrderStatusStepper`.

### Phase 6 — Saved medicine templates and full DDI  *(V2-C-06-NN)*

- **Scope:** owned template CRUD with Guide limits, regular-medicine marker and consent, apply-template then store selection, two-tap reorder. Always revalidate prices, stock, slots and prescriptions. Server pairwise DDI on every cart change plus optional consented regular-medicine comparison; normalized `SEVERE`/`MODERATE`/`MINOR`/`UNKNOWN`; cache keys tied to dataset version; clear missing-data escalation. Preserve pharmacist review requirement and visible alerts in cart/checkout. Exclude template contents from logs; handle deletion.
- **Exit evidence:** stale templates, ownership, limits, all interaction severities, absent coverage, fresh-review enforcement, log redaction; DDI p95 ≤150 ms for 20 items with licensed data, or fixture-only results labeled as such.
- **Design impact:** reuse existing cart DDI alert components.

### Phase 7 — Reminders, consent and channel delivery  *(V2-C-07-NN)*

- **Scope:** `reminders`, `reminderEvents`, `deviceTokens`, `consents`; daily/weekday/every-N-days scheduling, start/end dates, up to six daily times, IST display, refill reminders derived from supplied dosage inputs. **Do not suggest dosages.** `nextFireAt` sweeper and BullMQ idempotency on `reminderId + fireAt`; drop dose reminders older than 15 minutes. Consented push → WhatsApp → SMS fallback, token cleanup, verified opt-out webhooks, pause/STOP, default discreet text. Service worker and platform-specific install guidance; never promise unsupported background behaviour. Reorder links open a reviewed cart, never place an order automatically.
- **Exit evidence:** fake-clock and restart deduplication tests, ≤60-second scheduling target, quiet refill hours, channel consent/fallback, opt-out races, stale tokens, user caps. External provider approvals recorded separately.
- **Design impact:** none.

### Phase 8 — Consumer integration and release evidence  *(V2-C-08-NN)*

- **Scope:** after Pharmacist/Rider/Admin Phase 7, run real staging journeys: normal and Rx orders, COD and online payment, rider OTP, failed delivery, cancellation/refund, express, confirmed two-store emergency, template/reminder/reorder. Test mobile/desktop and both themes with axe. Verify privacy and bundle budget. Prepare consumer support/demo notes, known issues and flag rollout evidence; hand final cutover decision to Admin Phase 8. Retain PARTIAL with exact blockers if dependent services are missing.
- **Exit evidence:** all consumer E2Es against the shared real staging backend; production adapter checks; no prohibited features; no stale V1 bypass for V2 orders.
- **Design impact:** none.

---

## 4. Recorded blockers and human decisions

These are recorded, not resolved by invention (D5).

| # | Blocker | Impact | Owner |
|---|---|---|---|
| B1 | `docs/source/v2/AMICURE_PHARMA_V2_GUIDE.md` and the V2 Build Plan are absent | Guide-sourced thresholds, DDI reason lists, state transitions, express gates, emergency limits and compliance claims cannot be implemented | Human |
| B2 | No licensed DDI dataset | Phase 6 DDI can only be fixture-verified; production loaders reject `isTestData` | Human |
| B3 | Provider credentials unverified (OTP/SMS/WhatsApp, FCM, Razorpay, Maps, storage) | Production startup must reject stubs; provider verification stays pending | Human |
| B4 | `pharmacyScope` legacy `'all'` scope resolution and central-review least-privilege decision undocumented | Blocks account/role migration in Phase 2 | Human + Phase 1 findings |
| B5 | Admin bootstrap / two-person recovery operations | Must be recorded for human approval, no default credentials | Human |
| B6 | Source docs disagree on zone (211001 Prayagraj vs Mumbai) | Blocks dispatch/zone configuration | Human |
| B7 | Legal review for the emergency flag | `FLAG_EMERGENCY` stays OFF | Human |
| B8 | Consent text and cost/cap policy for reminders | Blocks Phase 7 release, not implementation | Human |
| B9 | Repo ESLint / server test-suite availability unconfirmed | Quality-gate evidence in Phase 1 must report real results | Phase 1 |

---

## 5. Guardrails for every phase

1. Do not change the design (D1/D2).
2. Do not create a separate backend, database, auth system, payment ledger or inventory service.
3. Do not let `/api/v1` bypass V2 authorization or delivery ownership.
4. Do not run parallel coding sessions against `server/`; one ticket owner at a time for shared files.
5. Do not perform production mutations, destructive migrations, releases or V1 removal without explicit authorization.
6. Do not claim COMPLETE without the phase's stated exit evidence; report PARTIAL/BLOCKED with exact follow-up.
7. Record exact commands and real results in every phase report.

---

## 6. Next step

Execute **Phase 1 (audit + characterization tests only)**, write
`docs/PHASE-REPORTS/v2-consumer-phase-01.md`, then stop and request
`Approved: proceed to Consumer Phase 2`.
