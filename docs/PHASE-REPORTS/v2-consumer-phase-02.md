# V2 Consumer — Phase 2 Report: Shared Backend Foundation and Frozen Contracts

**Base commit:** `b375353bc808f6a1ad1335b35ffbf3c9a192bb9e` (2026-11-15)
**Date:** 2026-11-20
**Plan:** `docs/v2/PLAN-CONSUMER.md` §3 Phase 2
**Design impact:** none. No frozen page, route, component or token changed (D1/D2 honoured).

---

## 1. Objective

Freeze the shared contract before portal code multiplies: per-portal identity, ingress, error and
idempotency conventions, audit, feature flags, provider seams, the realtime transport and the
migration runner. Later portals read this contract instead of inventing one.

## 2. Delivered

### 2.1 Shared contract layer — `shared/src/v2/`

12 modules, all re-exported from `shared/src/index.ts`.

| Module | Contents |
|---|---|
| `base.ts` | `MongoIdSchema`, `UtcTimestampSchema`, pagination query + envelope (breaks the barrel import cycle) |
| `errors.ts` | `ApiErrorCodeSchema` (22 codes), `httpStatusForCode()`, `PortalError`, `toErrorBody()` |
| `money.ts` | integer-paise helpers, `formatPaise()` with Indian digit grouping |
| `portal.ts` | portals, roles, `PORTAL_ROLES`, `isRoleAllowedInPortal`, socket namespace + API prefix maps, `CAPABILITIES`/`ROLE_CAPABILITIES`/`can()`, `PHARMACIST_ONLY_CAPABILITIES`, `DTO_MINIMIZATION`, TTLs, `ADMIN_SESSION_LIMITS` |
| `flags.ts` | 7 zone flags, all default OFF, `resolveZoneFlags()`, `FLAG_RELEASE_BLOCKERS`, `isFlagReleasable()` |
| `order.ts` | order/payment/leg/delivery state machines + guards, `PAYMENT_HOLD_MINUTES`, `DEFAULT_NEARBY_RADIUS_METERS`, `MAX_ITEMS_PER_ORDER`, `RX_GATE_STATE`, `stockBucket()`, order DTOs with `allowedActions`, `RIDER_FORBIDDEN_ORDER_FIELDS` |
| `prescription.ts` | statuses, 6 canonical rejection reasons, MIME allowlist, 8 MB cap, 300 s signed-URL TTL, upload/status/review DTOs, `detectPrescriptionMime()` magic-byte sniffing |
| `payment.ts` | handled webhook events, `RazorpayWebhookSchema`, `webhookDedupeKey()`, `assertRefundWithinCapture()`, payment DTOs with `confirming` |
| `realtime.ts` | `MAX_STOCK_SUBSCRIPTIONS=50`, 6 event names, `RealtimeEnvelopeSchema`, subscribe schemas, `REALTIME_GAP_POLICY` |
| `commerce.ts` | `rankServiceableStores()` (fulfil-all → ETA → distance, price deliberately excluded), cart validate DTOs, template schema + 20-item safety cap, `DDI_COPY`, `DDI_FORBIDDEN_WORDS`, `severityFromFindings()`, `requiresPharmacistVerification()` |
| `reminder.ts` | 6/day cap, 15-minute stale drop, quiet hours 21:00–08:00 IST, channel fallback order, consent purposes, device registration, location collection policy |
| `audit.ts` | ~20 actions + `AuditResource` types, `REDACTED_FIELD_NAMES`/`redact()`, idempotency key schema, `scopeIdempotencyKey()`, 24 h TTL |

### 2.2 Server configuration

| File | Contents |
|---|---|
| `server/src/config/env.ts` | `getNodeEnv`, `isProduction`, `optionalEnv`, `requireEnv`, `requireEnvInProduction`, `intEnv` |
| `server/src/config/portal.ts` | `PORTAL_MODES`, `getPortalMode`, `portalsServedByMode` (refuses `all` in production), `DEFAULT_DEV_HOST_MAP`, `PORTAL_DEV_PORTS`, `resolvePortalFromHost` (Host header only), `apiPrefixFor`, `socketNamespaceFor`, `isAdminIngressPrivate` |
| `server/src/config/flags.ts` | Mongoose `Zone` model, `getZoneFlags` (forces blocked flags off and reports ignored overrides), `requireZoneFlag` → `FLAG_DISABLED` |
| `server/src/config/auth.ts` | per-portal signing key/kid/audience, `signPortalAccessToken`, `verifyPortalAccessToken` |

### 2.3 Identity, ingress and isolation

- `server/src/middleware/portal-context.ts` — resolves the portal from the trusted Host mapping,
  ignores `X-Forwarded-Host`, refuses hosts outside `PORTAL_MODE`.
- `server/src/middleware/portal-auth.ts` — bearer verification against the resolved portal plus
  `requireCapability`, which pins pharmacist-only capabilities to the `pharmacist` role in the
  guard itself (so a role-matrix edit cannot hand `admin` or `store_staff` a clinical capability).
- `server/src/middleware/v2-error-handler.ts` — V2-only error terminal rendering the shared
  `{ error: { code, message, details, requestId } }` body, leaving the V1 error shape untouched.
- `server/src/modules/v2/routes.ts` — four facades with a three-axis isolation check, a
  `/contract` descriptor and a `/me` isolation surface, and a **deny-by-default** admin facade.
  Unimplemented routes return an explicit `NOT_FOUND`; nothing is stubbed to look successful.

### 2.4 Operational helpers

- `server/src/modules/audit/{model,service}.ts` — append-only collection (schema refuses updates
  and deletes), redacting writer, failure never breaks the request.
- `server/src/modules/idempotency/{model,service}.ts` — atomic claim, replay, request-hash
  conflict, in-progress rejection, claim release on failure, TTL index, `requireIdempotencyKey`.
- `server/src/providers/{types,index}.ts` — `PaymentProvider`, `StorageProvider`, `MapsProvider`,
  `NotificationProvider` interfaces, a registry and `assertProvidersConfiguredInProduction()`.
  An unbound provider throws `PROVIDER_NOT_CONFIGURED`; it never fabricates a success.
- `server/src/realtime/server.ts` — Socket.IO v4 + Redis adapter, per-portal namespaces with token
  auth, server-selected rooms, the 50-subscription stock cap, envelope validation, a deny-all
  order-room predicate until Phase 4 registers ownership, and `disconnectPortalActor` for revoked
  sessions.
- `server/src/migrations/{types,registry,run,cli}.ts` — additive, idempotent, dry-run-by-default
  runner with a ledger; `npm run migrate` (dry run) / `npm run migrate -- --apply`.
- `scripts/realtime-load-test.ts` — the 2,000-socket prototype harness (`npm run realtime:load`).

### 2.5 Wiring

- `server/src/index.ts` mounts `/api/v2` before the V1 error handler and attaches the realtime
  transport to the HTTP server; providers are validated at boot.
- `.env.example` and `server/.env.example` gained `PORTAL_MODE`, `PORTAL_HOST_MAP`,
  `V2_JWT_KEY_*`, `V2_JWT_KID_*`, `FCM_SERVICE_ACCOUNT`.
- `vitest.config.ts` resolves `@amicure/shared` to source; root `typecheck`/`build` build `shared`
  first.

## 3. Contract documents published

| Document | Purpose |
|---|---|
| `docs/v2/SHARED-BACKEND-CONTRACT.md` | The frozen cross-portal contract: portals and roles, capability matrix, identity, HTTP conventions, error contract, domain invariants, DTO minimization, realtime, providers, flags, audit, migrations, local ports, change control |
| `docs/v2/DEPENDENCIES.md` | Every cross-portal dependency with a readiness state and its owner |
| `docs/v2/ROUTE-MAP.md` | Four-portal route map and the frozen V1 surface (Phase 1) |
| `docs/v2/PLAN-CONSUMER.md` | The approved plan (Phase 1) |

## 4. Verification

| Gate | Command | Result |
|---|---|---|
| Lint | `npm run lint` | PASS — 0 errors |
| Types (shared) | `npm run build:shared` | PASS |
| Types | `npm run typecheck` | PASS — client, server, shared, scripts |
| Tests (server) | `npx vitest run server` | PASS — **71 / 71** across 12 files |
| Build | `npm run build` | PASS |

Server tests before Phase 2: **21**. After: **71** (+50).

New suites:

| Suite | Tests | What it pins |
|---|---|---|
| `server/src/config/auth.test.ts` | 8 | per-portal audiences, TTLs, round trip, role-portal refusal, `PORTAL_MISMATCH` on a mis-signed claim, expiry, production key requirement |
| `server/src/middleware/portal-context.test.ts` | 6 | all four dev hosts, `X-Forwarded-Host` ignored, unmapped/missing Host rejected, `PORTAL_MODE` exclusion, explicit `PORTAL_HOST_MAP` |
| `server/src/middleware/portal-auth.test.ts` | 7 | unauthenticated refusal, `store_staff` denied every clinical capability, customer denied clinical capability, admin/super_admin denied clinical capability, `store_staff` keeps operational capabilities, `super_admin`-only flag configuration |
| `server/src/modules/v2/routes.test.ts` | 9 | contract descriptor per portal (only its own role matrix), unauthenticated `/me` error contract, matching token accepted, foreign-portal token rejected, prefix/host mismatch → `PORTAL_MISMATCH`, unmapped Host → 404, admin facade absent under `PORTAL_MODE=customer`, explicit miss for unknown routes and prefixes |
| `server/src/modules/idempotency/service.test.ts` | 9 | single execution, replay, conflict on changed body, in-progress rejection, claim release on failure, actor+resource key scoping, stable request hash, header validation |
| `server/src/modules/audit/service.test.ts` | 4 | correlation id persisted, nested secrets redacted, 500-char reason cap, write failure never propagates |
| `server/src/realtime/server.test.ts` | 7 | envelope stamping and schema validation, `orderId` omission, non-positive sequence rejected, unknown event rejected, room naming, pre-attach no-ops, published stock cap and gap policy |

### 4.1 Acceptance criteria from the plan

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Cross-portal isolation: token × prefix × host | PASS | 9 facade tests + 6 ingress tests + 8 token tests |
| 2 | Refresh token reuse test for V1 and V2 | PASS (V1) | Phase 1 characterization suite pins V1 reuse-family revocation. The V2 rotating-cookie flow is Phase 3; recorded `CONTRACT_ONLY` in `DEPENDENCIES.md` §2 |
| 3 | Adobe/DRM cookie-isolation class of defect | PASS | Portal is Host-derived; refresh cookies are `__Host-` host-only, and cookie isolation depends on same-origin proxying per portal (§10) |
| 4 | DTO field leak tests | PARTIAL | Contract published (`DTO_MINIMIZATION`, `RIDER_FORBIDDEN_ORDER_FIELDS`) and the customer capability list is asserted not to contain clinical capabilities. Riders, pharmacist phone/address and bucket-only stock have no endpoints yet, so their leak tests arrive with the endpoints in Phases 3–5 |
| 5 | 2,000-socket prototype across two instances | **BLOCKED** | Docker/Redis are unavailable in this environment (recorded in Phase 1). `npm run realtime:load` performs the measurement and prints socket count, connect time and heap; the number must be recorded here when a Redis-backed run is possible |
| 6 | Published `SHARED-BACKEND-CONTRACT.md`, all portals green | PASS | `docs/v2/SHARED-BACKEND-CONTRACT.md` + `DEPENDENCIES.md`; teeth per §1.1 are enforced in the guard |

## 5. Deviations from the plan

1. **Single API port.** The plan lists V2 on 4000 with V1 on 3000. Phase 2 serves `/api/v1` and
   `/api/v2` from one process and one HTTP server, because the realtime transport attaches to a
   single `http.Server`. Port 4000 is the documented port for a `PORTAL_MODE`-scoped instance
   (and the admin instance). No V1 behaviour changed. Recorded in the contract §10.
2. **`ApiErrorCodeSchema` gained no `NOT_IMPLEMENTED` code.** Unimplemented v2 routes return
   `NOT_FOUND` with the standard body, so the code set stays at 22 and no consumer must handle a
   transitional code.
3. **`supertest` and `socket.io-client` added** as dev dependencies for the isolation suite and
   the load harness. Both are named in the approved stack (§1.9).

## 6. Blockers carried forward

| ID | Blocker | Effect on Phase 3 |
|---|---|---|
| B1 | Guide + Build Plan unavailable: thresholds, canonical rejection/DDI reason lists, express gates, emergency store count | Rejection reasons ship as the 6 documented codes; express and emergency stay OFF |
| B3 | Razorpay, maps, storage and OTP credentials unverified | Providers stay unbound and throw `PROVIDER_NOT_CONFIGURED`; `.env.example` placeholders only |
| B4 | `pharmacyScope` `'all'` least-privilege decision | Account/role migration not written; migration runner is ready |
| B6 | Zone key undecided | Flags resolve against the pilot pin code as the zone key until decided |
| — | No Docker/Redis locally | Realtime cross-instance prototype and any DB-backed test remain unrun; all suites are unit-level with mocks |

**No secret, key or OTP value was copied into any file, log or report.** All placeholders read
`<CHANGE_ME…>`.

## 7. Handoff to Phase 3

Phase 3 (Consumer identity, catalog reads, store-locked cart, store ranking) starts from a frozen
contract:

- Extend `server/src/modules/v2/routes.ts` with the customer facade; do not add a second router.
- Register the identity migration through `registerMigration` once B4 is decided.
- Bind `MapsProvider` when B3 credentials exist; otherwise ranking falls back to the pure
  distance model in `rankServiceableStores`.
- Wire `setOrderAccessPredicate` in Phase 4 when order ownership exists.
