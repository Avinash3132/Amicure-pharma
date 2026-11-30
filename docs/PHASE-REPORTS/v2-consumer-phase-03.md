# V2 Consumer — Phase 3 Report: Consumer Identity, Catalog and Store-Locked Cart

**Base commit:** `b375353bc808f6a1ad1335b35ffbf3c9a192bb9e` (2026-11-15)
**Date:** 2026-11-20
**Plan:** `docs/v2/PLAN-CONSUMER.md` §3 Phase 3
**Design impact:** none. No frozen page, route, component or token changed (D1/D2 honoured).
Reuse-only wiring: the facade answers the routes the frozen ROUTE-MAP §4.1 already lists.

---

## 1. Objective

Build the customer portal's first real surface on top of the Phase 2 contract: consumer OTP
login/logout with safe return, session expiry and rotation, profile and address screens, debounced
catalog search, medicine detail with Rx/DDI flags, approved serviceable-store lookup, and a
store-locked whole-cart validation that rechecks the entire cart and reports stock as **buckets,
never counts**.

Store ranking follows the frozen order — fulfil-all → ETA → distance — and **never price**.

## 2. Delivered

### 2.1 Additive shared contract (`shared/src/v2/`)

Two modules were added to the frozen barrel (`shared/src/v2/index.ts` re-exported from
`shared/src/index.ts`). They are additive: no Phase 2 schema, DTO or constant was redefined, and
`V2_CONTRACT_VERSION` remains `v2-phase2`.

| Module | Contents |
|---|---|
| `identity.ts` | `CUSTOMER_REFRESH_COOKIE` (`__Host-amicure_customer_rt`), 30-day refresh TTL, OTP TTL/attempts/lockout/length, `CUSTOMER_REFRESH_COOKIE_OPTIONS`, request/verify OTP schemas, `CustomerOtpRequestedDto`, `CustomerProfileDto`, `CustomerSessionDto`, `UpdateCustomerProfile`, `CustomerAddressDto`, `UpsertCustomerAddress`, `CUSTOMER_SAFE_RETURN_PATTERN` + `isSafeCustomerReturnPath()`, `maskPhone()` |
| `catalog.ts` | `MedicineSummaryDto` / `MedicineDetailDto`, `CatalogSearchQuery` / `CatalogSearchResponseDto`, `NearbyStoresRequest` / `ServiceableStoresResponseDto`, `CUSTOMER_FORBIDDEN_CATALOG_FIELDS` |

`isSafeCustomerReturnPath` rejects scheme-relative and absolute returns (`"//evil.example/steal"`,
`"https://…"`), so a login return path can only be a same-origin path.

### 2.2 Portal-scoped identity collections — `server/src/modules/v2/customer/models.ts`

Blocker B4 (no `portal` column and no unique `(phone, portal)` on the legacy `users`
collection) means Phase 3 portal scoping cannot live in the V1 user document. Scoping therefore
lives in dedicated V2 collections plus the per-portal token authority:

| Model | Purpose |
|---|---|
| `V2Customer` | The customer account. `portal` is fixed to `"customer"` by the schema, so a document cannot be claimed by another portal. |
| `V2CustomerOtpChallenge` | OTP challenge with attempt counter and lockout, mirroring the V1 auth semantics. |
| `V2CustomerSession` | Session family: `familyId`, `portal`, hashed refresh token, `revokedAt`. Reuse revocation is scoped by `{ familyId, portal: "customer" }`. |
| `V2CustomerAddress` | Addresses, always queried with `customerId` **and** `portal: "customer"`. |

`CUSTOMER_REFRESH_TTL_MS` is derived from the shared 30-day constant.

### 2.3 Identity service — `server/src/modules/v2/customer/identity.service.ts`

| Function | Behaviour |
|---|---|
| `requestCustomerOtp` | Per-phone/per-IP rate limits and lockout mirror V1; in production the OTP goes through the notification provider seam (unbound → `PROVIDER_NOT_CONFIGURED`); the dev bypass is explicitly non-production and prints no OTP value |
| `verifyCustomerOtp` | Creates the V2 customer on first login, issues a 900 s access token from the **customer** authority, and an httpOnly rotating refresh cookie |
| `rotateCustomerRefreshToken` | The refresh token is a JWT signed by the **same** customer authority with `typ: "refresh"` (never a second auth mechanism), so an access token cannot be replayed as a refresh token. A wrong token hash revokes the whole session family (`revokedAt`) and audits `auth.refresh_reuse_detected` |
| `revokeCustomerRefreshToken` | Logout: revokes the presented session and clears the cookie |
| `getCustomerProfile` / `updateCustomerProfile` | `phoneMasked` only (`maskPhone`), never the raw phone |
| `listCustomerAddresses`, `createCustomerAddress`, `updateCustomerAddress`, `deleteCustomerAddress` | Every read/update/delete filters on `{ _id, customerId, portal: "customer" }`; another customer's address id yields `NOT_FOUND`, never a partial match or someone else's record |

### 2.4 Catalog, store lookup and cart service — `server/src/modules/v2/customer/catalog.service.ts`

| Function | Behaviour |
|---|---|
| `searchCatalog` | Cursor-paginated catalog search returning `{ data, meta: { nextCursor, hasMore, total } }`; money converted from V1 decimal rupees to integer paise (`toPaise`); only `active` medicines |
| `getMedicineDetail` | Medicine detail with Rx flag and DDI flag; unknown/retired → `NOT_FOUND` |
| `findServiceableStores` | Approved + serviceable pharmacies that can supply the requested items, ranked **fulfil-all → ETA → distance** via the frozen `rankServiceableStores`. Publishes `priceRankingUsed: z.literal(false)`, and the store payload carries **no price field at all**, so price ranking is not merely unused — it is not expressible. Stock is reported as `IN_STOCK` / `LOW_STOCK` / `OUT_OF_STOCK` buckets |
| `validateCart` | Store-locked whole-cart revalidation: server-computed line prices and totals, `mrpPaise`/`sellingPaise` per line, a `stockBucket` per line, an `issue` per line (`NONE`, `INSUFFICIENT_STOCK`, `OUT_OF_STOCK`, `UNAVAILABLE_AT_STORE`) and a `cartVersion` that changes when stock or price changes, so a stale client cart is detectable |
| `haversineMeters`, `fallbackEtaMinutes`, `ETA_FALLBACK_METERS_PER_MINUTE = 250` | Straight-line distance and a documented constant ETA fallback, used because B3 leaves `MapsProvider` unbound |

No exact inventory quantity reaches a customer response: lines and stores carry buckets only. Fees
are zero in this phase — the fee policy is Guide-sourced (B1) and is not invented.

### 2.5 Facade wiring — `server/src/modules/v2/routes.ts`

The customer facade is **mounted into the existing V2 router**, not a second router:

- `if (portal === "customer") router.use(createCustomerRoutes());`
- It mounts **before** the generic `/me` isolation echo, because the customer facade owns `/me` as
  the profile endpoint (`ROUTE-MAP.md` §4.1) and would otherwise be shadowed.
- `PORTAL_READINESS` becomes `{ customer: "PARTIAL", pharmacist: "CONTRACT_ONLY", rider: "CONTRACT_ONLY", admin: "CONTRACT_ONLY" }`; the frozen `contractVersion: "v2-phase2"` is unchanged, so implemented surface and contract version are decoupled.
- Still one process, one HTTP server, one auth mechanism.

Endpoint surface (`/api/v2/customer`, customer facade):

| Method | Path | Auth | Capability |
|---|---|---|---|
| `POST` | `/auth/request-otp` | public | — |
| `POST` | `/auth/verify-otp` | public | — |
| `POST` | `/auth/refresh` | refresh cookie | — |
| `POST` | `/auth/logout` | bearer or cookie | — |
| `GET` / `PATCH` | `/me` | bearer | `profile.manage.own` |
| `GET` / `POST` | `/me/addresses` | bearer | `address.manage.own` |
| `PATCH` / `DELETE` | `/me/addresses/:id` | bearer | `address.manage.own` |
| `GET` | `/medicines` | public | — |
| `GET` | `/medicines/:id` | public | — |
| `GET` | `/stores` | public | — |
| `POST` | `/cart/validate` | bearer | `cart.validate` |

Refresh cookie: `__Host-amicure_customer_rt`, `{ httpOnly: true, secure: true, sameSite: "strict", path: "/" }`, no `Domain`, 30-day TTL — host-only by construction.

Zod note: the facade validates with shared schemas but describes them structurally
(`Parsable<TOutput>`), because the server resolves root `zod@4.6.7` while `shared` is built with
`zod@3.25.76`. Importing Zod's types directly into server code produced 17 `tsc` errors; the
structural interface removes the version coupling without weakening validation.

## 3. Contract documents updated

| Document | Change |
|---|---|
| `docs/v2/SHARED-BACKEND-CONTRACT.md` | §2.2 retitled **Refresh tokens — IMPLEMENTED (Consumer Phase 3)**: same-authority `typ:"refresh"`, `familyId` scoping, `auth.refresh_reuse_detected`, `V2Customer*` collections. §6 provider row: `MapsProvider` unbound (B3), Phase 3 uses a documented straight-line fallback |
| `docs/v2/DEPENDENCIES.md` | Customer facade endpoints, refresh rotation/`__Host-` cookies/reuse revocation, portal-scoped `V2Customer*` collections and catalog + store-locked cart moved to **IMPLEMENTED**; store ranking wired by `findServiceableStores`; OTP row records the Phase 3 seam and the non-production dev bypass |
| `docs/API.md` | §12 `readiness` now documents `PARTIAL` for customer and distinguishes the customer profile `/me` from the isolation echo; new **§13 API v2 — Consumer Facade** endpoint table |
| `docs/PROGRESS.md` | Phase 3 row → `✅ COMPLETE` with the measured results and the carried blockers |

## 4. Verification

| Gate | Command | Result |
|---|---|---|
| Lint | `npm run lint` | PASS — 0 errors, monorepo |
| Types | `npm run typecheck` | PASS — client, server, shared |
| Tests (server) | `npx vitest run server` | PASS — **108 / 108** across 14 files |
| Tests (shared) | `npm run test:shared` | PASS — 2 / 2 |
| Build | `npm run build:server` | PASS |

Server tests before Phase 3: **71**. After: **108** (+37). Files: 12 → 14.

New suites:

| Suite | Tests | What it pins |
|---|---|---|
| `server/src/modules/v2/customer/catalog.service.test.ts` | 16 | fulfil-all store wins even when farther; ETA then distance tie-break; `priceRankingUsed === false`; `store.price`/`store.sellingPrice` `undefined`; `mrpPaise 2550` from `mrp: 25.5`; `sellingPaise: null`; every `issue` value; `fees.payablePaise === 4500`; `ddi` absent; `cartVersion` changes after a stock change; 50 cart lines accepted, 51 rejected |
| `server/src/modules/v2/customer/identity.service.test.ts` | 11 | unsafe `returnTo: "//evil.example/steal"` → `null`; `phoneMasked === "*********3210"`; an access token is rejected as a refresh token (`UNAUTHENTICATED`, no session lookup); a wrong token hash revokes the whole `{ familyId, portal: "customer" }` family; a valid token rotates inside the same `familyId`; address read/update/delete always filter on `customerId` + `portal` and return `NOT_FOUND` for another customer |
| `server/src/modules/v2/customer/routes.test.ts` | 10 | unauthenticated `/me` → 401 `UNAUTHENTICATED`; profile served for a customer token; `set-cookie` contains `__Host-amicure_customer_rt=`, `HttpOnly`, and **no** `Domain=`; invalid OTP body → 400 `VALIDATION_ERROR` with `details`; logout clears the cookie and calls `revokeCustomerRefreshToken`; `POST /me/addresses` → 201; 50-line bound rejected at 400; unauthenticated cart validate → 401 |

Updated suite: `server/src/modules/v2/routes.test.ts` (9 tests) — the readiness assertion now
expects `PARTIAL` for the customer, and the "accepts a matching token" probe moved to
`/api/v2/pharmacist/me` (the customer `/me` is now DB-backed).

### 4.1 Exit evidence from the plan

| # | Exit evidence (PLAN §3 Phase 3) | Status | Evidence |
|---|---|---|---|
| 1 | Cross-user cart/address access tests | PASS | `identity.service.test.ts` — address filters carry `customerId` + `portal`; another customer's id → `NOT_FOUND` |
| 2 | Stock change during checkout | PASS | `catalog.service.test.ts` — `cartVersion` differs after an inventory change, so a stale cart is detectable at checkout |
| 3 | Ranking independence from prices | PASS | `priceRankingUsed: z.literal(false)` asserted; no price field exists in the store payload |
| 4 | Missing-item choices | PASS | per-line `issue`: `NONE` / `INSUFFICIENT_STOCK` / `OUT_OF_STOCK` / `UNAVAILABLE_AT_STORE` |
| 5 | 50-item limit | PASS | schema bound `.max(50)` on `CartValidateRequestSchema`; 50 accepted, 51 → 400 |
| 6 | Exact inventory quantities absent from customer responses | PASS | `keysDeep()` walks the whole cart response for forbidden keys; only buckets are serialized |

**Not run / not claimed** (and not reported as passing): every DB-backed and Redis-backed exercise.
No Docker, MongoDB or Redis is available in this environment (recorded in Phase 1 and Phase 2), so
all Phase 3 suites are unit-level with mocked models — see D6. The frozen real staging run belongs
to Phase 8.

## 5. Deviations from the plan

1. **Cart fees are zero.** The fee breakdown is Guide-sourced (B1) and is therefore not invented. The response shape carries the breakdown with `payablePaise` equal to the items subtotal until B1 is resolved.
2. **ETA uses a documented straight-line fallback.** `MapsProvider` is unbound (B3), so `findServiceableStores` computes haversine distance and applies `ETA_FALLBACK_METERS_PER_MINUTE = 250`. The constant is named and exported rather than hidden as a magic number.
3. **Portal scoping lives in `V2Customer*` collections.** B4 blocks the account/role migration on the legacy `users` collection, so `portal` scoping is carried by the dedicated V2 collections plus the per-portal token authority. The migration runner stays ready for the B4 decision.
4. **`POST /me/addresses` returns 201.** The plan does not specify a status; 201 is used for a created sub-resource.
5. **`ddi` is omitted from the cart response.** Full DDI is Phase 6; the field is absent rather than sent as an empty or fabricated finding list.
6. **Contract additions are additive.** `identity.ts` and `catalog.ts` extend the frozen barrel; `V2_CONTRACT_VERSION` and every Phase 2 schema are unchanged (change control: code and document corrected in the same change).
7. **`readiness: "PARTIAL"` for the customer.** Added so the frozen contract version stays `v2-phase2` while the implemented surface is reported honestly.

## 6. Blockers carried forward

| ID | Blocker | Effect on the consumer build |
|---|---|---|
| B1 | Guide + Build Plan absent | Fees stay `0`; no Guide-sourced threshold is implemented |
| B3 | Provider credentials unverified | `MapsProvider` and the OTP/SMS provider stay unbound and throw `PROVIDER_NOT_CONFIGURED`; ETA uses the documented fallback; the dev OTP bypass is non-production only |
| B4 | `pharmacyScope` `'all'` and central-review least-privilege decision | Account/role migration unwritten; Phase 3 scoping stays in `V2Customer*` |
| B6 | Zone key undecided | Flags still resolve against the pilot pin code as the zone key |
| — | No Docker/Redis/MongoDB locally | Every Phase 3 test is unit-level with mocks; the DB-backed and staging runs remain unrun |

**No secret, key or OTP value was copied into any file, log or report.** All placeholders read
`<CHANGE_ME…>`.

## 7. Handoff to Phase 4

Phase 4 (orders, prescriptions, checkout, payment core) starts from a working customer identity,
catalog and store-locked cart:

- Reuse `validateCart` inside checkout; its `cartVersion` is the staleness token the order create path should require.
- Call `rotateCustomerRefreshToken` semantics as-is: refresh stays on the customer authority with `typ:"refresh"`; do not add a second auth mechanism or a second router.
- Enforce concurrency and hold expiry with the idempotency service from Phase 2 (`requireIdempotencyKey`), not a new mechanism.
- Wire `setOrderAccessPredicate` in the realtime transport once order ownership exists.
- Bind `MapsProvider` when B3 credentials exist, then replace the straight-line ETA fallback.
- Prescription upload goes through the storage provider seam; unbound → `PROVIDER_NOT_CONFIGURED`, never a fake success.
