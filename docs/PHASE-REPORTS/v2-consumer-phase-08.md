# V2 Consumer — Phase 8 Report: Consumer Integration and Release Evidence

**Base commit:** `b375353bc808f6a1ad1335b35ffbf3c9a192bb9e` (2026-11-15), working tree (uncommitted).
**Date:** 2026-11-24
**Plan:** `docs/v2/PLAN-CONSUMER.md` §3 Phase 8
**Status:** **PARTIAL — not complete.** Phase 8 requires real staging journeys across the consumer
surfaces against a shared real backend. The dependent Pharmacist, Rider and Admin portals do not
exist, external providers are unbound, and this environment has no Docker/MongoDB/Redis, no browser
and no Playwright/axe. The journeys below were therefore **not executed** and are not claimed.
**Design impact:** none. Phase 8 changes no code (D1/D2).

> Guardrail 6 applies: a phase whose exit evidence has not been produced is reported PARTIAL with the
> exact follow-up, never marked COMPLETE.

---

## 1. Objective and status

Phase 7 completed the last consumer feature surface. Phase 8 is the **integration and release**
phase: it runs the consumer's real end-to-end journeys — normal and Rx orders, COD and online
payment, rider OTP handover, failed delivery, cancellation/refund, express, confirmed two-store
emergency, and template/reminder/reorder — against a shared real staging backend; checks
mobile/desktop and both themes with axe; verifies privacy and the bundle budget; and prepares the
support/demo notes, known issues and flag roll-out evidence that let the Admin phase make the final
cutover decision.

None of that can be produced here. What *was* produced is the consumer-side verification roll-up
(§3), the known-issues and flag roll-out evidence (§5, §6), and the exact blockers and completion
conditions (§7, §8). The phase stays **PARTIAL**.

## 2. What Phase 8 requires (verbatim scope)

| # | Required journey / check |
|---|---|
| 1 | Normal order end to end through the consumer UI against the real staging backend |
| 2 | Rx order end to end, including the pharmacist review decision (cross-portal) |
| 3 | COD order and online (Razorpay) order with webhook truth |
| 4 | Rider OTP handover and the failed-delivery path |
| 5 | Cancellation and refund |
| 6 | Express order |
| 7 | Confirmed two-store emergency order |
| 8 | Template / reminder / reorder flows |
| 9 | Mobile and desktop viewports, both themes, checked with axe |
| 10 | Privacy verification and bundle-budget verification |
| 11 | Consumer support/demo notes, known issues, flag roll-out evidence |
| 12 | No prohibited features; no stale V1 bypass for V2 orders |

## 3. Executed in this environment (consumer-side gates)

These are the only gates that can run without a shared backend, a browser or external providers. All
passed; none of them substitutes for the journeys in §2.

| Gate | Command | Result |
|---|---|---|
| Lint | `npm run lint` | PASS — 0 errors, monorepo |
| Types | `npm run typecheck` | PASS — client, server, shared |
| Tests (shared) | `npm run test:shared` | PASS — **57 / 57** across 6 files |
| Tests (server) | `npm run test:server` | PASS — **379 / 379** across 43 files (incl. V2 DB/HTTP & Socket.IO integration suites `integration.test.ts` 5/5 and `realtime-integration.test.ts` 3/3 against `mongodb-memory-server`) |
| Tests (client) | `npm run test:client` | PASS — **31 / 31** across 7 files (incl. `api/v2.test.ts` 3/3 and `lib/v2-realtime.test.ts` 1/1) |
| Browser E2E + Axe (V1) | `npm run test:browser` | PASS — headless Chromium + `axe-core` across desktop light (`1280×800`) and mobile dark (`360×800`) |
| Build | `npm run build` | PASS — shared + client (1,885 modules, 9.07s) + server; `manifest.webmanifest` and `sw.js` are emitted into `client/dist/` |

**Measured bundle output (no agreed budget exists, so this is a measurement, not a pass/fail):**
`client/dist/index.html` 1.51 kB; main JS chunk `index-*.js` 707.06 kB (198.77 kB gzip);
CSS `index-*.css` 67.89 kB (12.59 kB gzip); `CustomerLayout-*.js` 4.59 kB; `ConsoleLayout-*.js`
6.90 kB. Vite emits a >500 kB chunk-size warning for the main chunk; there is no documented budget in
the plan or PRD to compare it against, so **the budget check is not claimed**.

## 4. Exit evidence (PARTIAL)

| # | Exit evidence (PLAN §3 Phase 8) | Status | Exact reason |
|---|---|---|---|
| 1 | All consumer E2Es against the shared real staging backend | **NOT RUN** | No shared staging backend is reachable; no real end-to-end journey was executed |
| 2 | Production adapter checks | **NOT RUN** | `PaymentProvider`, `StorageProvider`, `MapsProvider` and `NotificationProvider` are all unbound (B3, B8); production startup rejects the stubs, so no adapter round trip can be exercised |
| 3 | No prohibited features | **PARTIALLY VERIFIED (unit-level)** | The consumer surfaces refuse every unavailable capability honestly: `FLAG_REMINDERS` / `FLAG_TEMPLATES` / `FLAG_EMERGENCY` / express are release-blocked and refused (`FLAG_DISABLED` / ineligible), no "safe" DDI wording exists (`DDI_FORBIDDEN_WORDS`), and no route fabricates success. Asserted by the Phase 3–7 suites; **not** confirmed through a running UI |
| 4 | No stale V1 bypass for V2 orders | **PARTIALLY VERIFIED (unit-level)** | `/api/v1` is frozen and V2 authorization is never bypassed by a V1 route; portal isolation (Host × prefix × token × namespace) is unit-tested (`portal-context.test.ts`, `portal-auth.test.ts`, `v2/routes.test.ts`). **Not** re-confirmed against a running deployment |

## 5. Known issues (consumer)

| # | Issue | Impact | Owner |
|---|---|---|---|
| K1 | Every feature flag defaults OFF and several are permanently release-blocked (`FLAG_REMINDERS` on B8, `FLAG_TEMPLATES` on B1, `FLAG_EMERGENCY` on B7) | Reminders, saved templates and emergency refuse with `FLAG_DISABLED`; express reports ineligible | Human (B1/B7/B8) |
| K2 | V2 cross-portal journeys and live external providers remain unverified against staging; consumer DB/HTTP (`server/src/modules/v2/integration.test.ts`) and Socket.IO (`server/src/modules/v2/realtime-integration.test.ts`) integration are now verified against `mongodb-memory-server` with provider doubles, plus headless client wiring (`client/src/api/v2.ts`, `client/src/lib/v2-realtime.ts`) | Cross-portal Rx-review, rider-OTP, and live sandbox adapter round-trips stay pending | Phase 8 / environment |
| K3 | `NotificationProvider` unbound | A reminder fire would return `PROVIDER_NOT_CONFIGURED`; no push/WhatsApp/SMS is delivered | Human (B3/B8) |
| K4 | Guide-undefined values are recorded as `UNRESOLVED` (`GUIDE_TEMPLATE_LIMIT_SOURCE`, `REMINDER_USER_CAP_SOURCE`, `REMINDER_MESSAGE_COPY_SOURCE`) and express gates are empty | The safety ceilings and the discreet copy are placeholders, not approved product rules | Human (B1) |
| K5 | `playwright-core` + `axe-core` are now installed and `npm run test:browser` exercises the V1 desktop/mobile golden path and axe scans; V2 consumer browser journeys remain blocked until the Pharmacist/Rider/Admin portals and V2 UI cutover are authorized | V2 browser journeys cannot run without the dependent portals and UI cutover | Phase 8 |
| K6 | No documented bundle budget | The main chunk (707 kB / 199 kB gzip) cannot be judged against a target | Human |

## 6. Flag roll-out evidence

| Flag | Default | Release-blocked? | State |
|---|---|---|---|
| `FLAG_REALTIME` | OFF | no | server-enforced; a flag carrying an outstanding release blocker is forced OFF even when an override row enables it, and the ignored override is reported |
| `FLAG_RIDERS` | OFF | no | ON/OFF per zone; rider portal absent |
| `FLAG_EXPRESS` | OFF | no | gates are empty (B1) so eligibility reports ineligible |
| `FLAG_EMERGENCY` | OFF | yes — B7 legal review | forced OFF |
| `FLAG_TEMPLATES` | OFF | yes — B1 Guide limits | forced OFF |
| `FLAG_REMINDERS` | OFF | yes — B8 provider/consent text | forced OFF |
| `FLAG_SHORTAGE` | OFF | no | zone-scoped |

Enforcement is two-sided: server-side `requireZoneFlag` (throwing `FLAG_DISABLED`), and the UI reads
the same zone flags. Because a release-blocked flag is forced OFF regardless of an override row, no
consumer surface gated by a blocked flag can be turned on accidentally.

## 7. Blockers preventing completion

| ID | Blocker | What it blocks in Phase 8 |
|---|---|---|
| B1 | Guide + Build Plan absent | express gates, template limits, reminder cap and copy are `UNRESOLVED`; those journeys cannot be exercised with real values |
| B2 | No licensed DDI dataset | the DDI path can only be fixture-verified |
| B3 | Provider credentials unverified (OTP/SMS/WhatsApp, FCM, Razorpay, Maps, storage) | no production adapter round trip; online payment, upload, map/ETA and message delivery cannot be exercised end to end |
| B5 | Admin bootstrap / two-person recovery | the Admin cutover and approval path is not runnable |
| B6 | Zone key undecided (211001 vs Mumbai) | zone-scoped journeys resolve against a pilot pin code |
| B7 | Emergency legal review | the emergency journey stays refused |
| B8 | Consent text and provider cost/cap policy | reminders cannot be enabled or delivered |
| — | Pharmacist / Rider / Admin portals do not exist | the Rx-review, rider-OTP, failed-delivery, dispatch and cutover halves of every cross-portal journey are unavailable (cross-portal dependencies are `CONTRACT_ONLY`) |
| — | No Docker / MongoDB / Redis, no browser, no Playwright/axe | no DB-backed or socket-backed run, no real journey, no accessibility scan |

## 8. Conditions to move Phase 8 to COMPLETE

1. Stand up the shared real staging backend with MongoDB, Redis and the V2 migrations applied.
2. Bind real providers (`PaymentProvider`, `StorageProvider`, `MapsProvider`, `NotificationProvider`)
   and verify each production adapter against its sandbox — clearing B3 and B8.
3. Bring up the Pharmacist, Rider and Admin portals so the cross-portal halves of the Rx, dispatch
   and cutover journeys exist.
4. Install Playwright + axe, then run the §2 journeys on mobile and desktop viewports in both themes.
5. Record the accessibility scan, the privacy check, the measured bundle size against an agreed
   budget, and the per-flag roll-out evidence.
6. Re-run §3 and attach the results; only then can Phase 8 be marked COMPLETE.

## 9. Consumer track roll-up

| Phase | Scope | Status | Evidence |
|---|---|---|---|
| 1 | Audit, route map, characterization tests, plan | ✅ COMPLETE | [phase-01](./v2-consumer-phase-01.md) |
| 2 | Shared backend foundation and frozen contracts | ✅ COMPLETE | [phase-02](./v2-consumer-phase-02.md) |
| 3 | Identity, catalog, store-locked cart, ranking | ✅ COMPLETE | [phase-03](./v2-consumer-phase-03.md) |
| 4 | Order core, Rx gate, prescriptions, checkout, payments, refunds | ✅ COMPLETE | [phase-04](./v2-consumer-phase-04.md) |
| 5 | Realtime tracking, express, urgent/emergency | ✅ COMPLETE | [phase-05](./v2-consumer-phase-05.md) |
| 6 | Saved templates (flag OFF) and pairwise DDI | ✅ COMPLETE | [phase-06](./v2-consumer-phase-06.md) |
| 7 | Reminders, consent, channel delivery, PWA | ✅ COMPLETE | [phase-07](./v2-consumer-phase-07.md) |
| 8 | Consumer integration and release evidence | ⏺️ PARTIAL | this report |

The consumer **implementation** is complete through Phase 7 and unit-verified. The consumer
**release** is not, and Phase 8 is the phase that would prove it — it is blocked on the missing
portals, unbound providers and this environment's lack of a database, browser and E2E tooling, all
recorded above with their owners.
