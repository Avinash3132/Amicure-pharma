# Amicure Pharma V2 — Shared Backend Contract

**Owner:** Consumer prompt (V2-C-02) — the mandatory shared-contract checkpoint.
**Status:** FROZEN after Phase 2. Later portals read this document; they do not redefine
endpoints, collections, payloads or permissions.
**Code of record:** `shared/src/v2/*` (types, schemas, limits) and the server modules listed in
each section. Where this document and the code disagree, the code wins and this document is
corrected in the same change.

> Values marked **UNRESOLVED** are blocked on a missing source (see `PLAN-CONSUMER.md` §4 and
> `DEPENDENCIES.md`). They are recorded, never invented.

---

## 1. Portals, roles and process topology

Four applications — `customer` (Consumer), `pharmacist`, `rider`, `admin` — are served by one
Express modular monolith. Consumer↔customer and Delivery Partner↔rider are **label mappings**,
not extra roles.

| Portal | Role(s) | API prefix | Socket namespace | Access-token TTL |
|---|---|---|---|---|
| customer | `customer` | `/api/v2/customer` | `/customer` | 900 s |
| pharmacist | `store_staff`, `pharmacist` | `/api/v2/pharmacist` | `/pharmacist` | 900 s |
| rider | `rider` | `/api/v2/rider` | `/rider` | 900 s |
| admin | `admin`, `super_admin` | `/api/v2/admin` | `/admin` | 600 s |

Definition: `shared/src/v2/portal.ts` — `PORTAL_ROLES`, `isRoleAllowedInPortal`,
`SOCKET_NAMESPACE_BY_PORTAL`, `API_PREFIX_BY_PORTAL`, `ACCESS_TOKEN_TTL_SECONDS`.

### 1.1 Capability matrix

`shared/src/v2/portal.ts` defines `CAPABILITIES`, `ROLE_CAPABILITIES` and `can()`.

| Capability | customer | store_staff | pharmacist | rider | admin | super_admin |
|---|---|---|---|---|---|---|
| `order.read.own`, `order.create`, `cart.validate` | ● | | | | | |
| `profile.manage.own`, `address.manage.own`, `prescription.upload` | ● | | | | | |
| `inventory.read.store`, `inventory.edit.store`, `inventory.freshness.store` | | ● | ● | | | |
| `prescription.review` / `.approve` / `.reject`, `ddi.acknowledge`, `emergency.confirm` | | | ● | | | |
| `delivery.transition`, `delivery.cod.collect` | | | | ● | | |
| `store.application.review`, `audit.read`, `reconciliation.execute` | | | | | ● | ● |
| `zone.flags.configure` | | | | | | ● |

**Hard rule:** `PHARMACIST_ONLY_CAPABILITIES` are refused for any role other than `pharmacist`,
including `admin` and `super_admin`, and the check lives in the permission guard
(`server/src/middleware/portal-auth.ts`), not only in routing. `store_staff` must never inherit a
clinical capability.

### 1.2 Process topology and `PORTAL_MODE`

`PORTAL_MODE` ∈ `all | customer | pharmacist | rider | admin` (default `all`). Only the selected
portal's facade and socket namespace are mounted. `all` is **refused in production**
(`server/src/config/portal.ts`), because admin must run behind its own private ingress.

The portal a request belongs to is resolved from the **trusted Host header mapping only**
(`PORTAL_HOST_MAP`, or the development default). `X-Forwarded-Host` and any client-supplied
portal field are ignored.

Isolation is enforced on three axes and every mismatch is denied:

1. **Host → portal** — `portalContext` (`server/src/middleware/portal-context.ts`).
2. **API prefix → portal** — the facade asserts `req.portal === portal`, else `PORTAL_MISMATCH`.
3. **Token → portal** — signature, audience *and* the `portal` claim must match the facade, else
   `PORTAL_MISMATCH` or `UNAUTHENTICATED` (`server/src/config/auth.ts`).

The admin facade is additionally refused unless `isAdminIngressPrivate()` is true.

---

## 2. Identity and session contract

### 2.1 Access tokens

- HS256, per-portal signing key and key id, per-portal audience `amicure-pharma:<portal>`.
- Issuer `amicure-pharma`; claims `sub` (account id), `role`, `portal`, `sid` (session/token
  family id), `jti`.
- TTL per §1. Access tokens live in client memory only and are never persisted to storage.
- Environment: `V2_JWT_KEY_<PORTAL>` and `V2_JWT_KID_<PORTAL>`. **Required in production**;
  development falls back to a clearly labelled non-secret key so the shells boot.
- Signing is refused when the role does not belong to the portal.

### 2.2 Refresh tokens — IMPLEMENTED (Consumer Phase 3)

The customer refresh flow is implemented in `server/src/modules/v2/customer/identity.service.ts`
and `models.ts`. It uses the **same per-portal authority as the access token** (never a second
auth mechanism): the refresh token is a JWT signed with the customer key and customer audience,
carrying `typ: "refresh"`, so an access token can never be replayed as a refresh token.

- Rotating refresh tokens, hashed at rest (`sha256`), delivered in a `__Host-` cookie:
  `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`, host-only (no `Domain`).
- Reuse of a rotated token revokes the whole session family (`familyId`), and the event is
  audited as `auth.refresh_reuse_detected`.
- Cookie isolation across portals depends on same-origin reverse proxying of `/api` and
  `/socket.io` per portal.
- Portal scoping lives in the `V2Customer*` collections, not in the legacy `users` collection
  (see §2.3).

Phase 1 characterization tests (`server/src/modules/auth/service.characterization.test.ts`) pin
the V1 behaviour that is preserved unchanged; the V2 flow is a separate implementation.

### 2.3 Account migration — BLOCKED (B4)

Adding `portal` to accounts, sessions and challenges, and replacing the unique phone index with a
unique `(phone, portal)` index, is blocked on the `pharmacyScope` `'all'` least-privilege
decision. `server/src/migrations/` provides the runner; the migration is registered by the owning
phase.

---

## 3. HTTP conventions

- **Money** is integer paise everywhere on the wire and in the database
  (`shared/src/v2/money.ts`). Display converts to rupees at the edge, Asia/Kolkata.
- **Timestamps** are stored UTC and transmitted as ISO-8601 UTC strings. Display is Asia/Kolkata.
- **Pagination** uses an opaque cursor: `?limit=&cursor=` and
  `{ data, meta: { nextCursor, hasMore, total } }` (`shared/src/v2/base.ts`).
- **Mutations** that can be retried require an `Idempotency-Key` header (8–200 chars). The stored
  key is scoped `resource:actorId:key`; a reused key with a different body is
  `IDEMPOTENCY_CONFLICT`, a concurrent retry is `IDEMPOTENCY_IN_PROGRESS`, and a failed attempt
  releases its claim (`server/src/modules/idempotency/service.ts`).
- **Optimistic concurrency:** state-changing commands carry the caller's `version`; a stale value
  is `VERSION_CONFLICT`.
- **Totals, eligibility, authorization and next actions are computed server-side.** Clients never
  receive a rule they must apply themselves.
- **`/api/v1` is frozen.** It keeps its existing shape and error contract. V2 authorization is
  never bypassed by a V1 route, and delivery ownership is unchanged.

### 3.1 Error contract

Every `/api/v2` failure returns:

```json
{ "error": { "code": "STABLE_CODE", "message": "safe human text", "details": [{ "path": "cart.0.quantity", "message": "…" }], "requestId": "…" } }
```

`details` carries field-level validation paths only — never secrets, personal data, prescription
content or location. Codes and their HTTP statuses: `shared/src/v2/errors.ts`
(`ApiErrorCodeSchema`, `httpStatusForCode`). Domain code throws `PortalError`; anything else is
rendered as `INTERNAL_ERROR` and logged with the correlation id
(`server/src/middleware/v2-error-handler.ts`).

---

## 4. Domain invariants

| # | Invariant | Owner of enforcement |
|---|---|---|
| 1 | A normal order has exactly one store and one leg | Domain transaction, embedded order-field database validators, tests, scheduled consistency checker |
| 2 | Multi-item stock is reserved atomically; `onHandQty >= reservedQty` always | Inventory service + database validator |
| 3 | Stock commits at `PACKED`; releases on valid reject / cancel / expiry | Order + inventory services |
| 4 | 15-minute payment hold | `PAYMENT_HOLD_MINUTES` |
| 5 | 2 km nearby default | `DEFAULT_NEARBY_RADIUS_METERS` |
| 6 | Rx orders cannot pass `PENDING_PRESCRIPTION` without an authorized pharmacist decision | `RX_GATE_STATE` + prescription service |
| 7 | Re-routing requires customer confirmation, revalidation and a new valid reservation; medicines are never auto-substituted | Order service |
| 8 | DDI copy never says "safe"; missing coverage or `UNKNOWN` severity requires pharmacist verification; `SEVERE` requires explicit acknowledgement | `shared/src/v2/commerce.ts` (`DDI_COPY`, `DDI_FORBIDDEN_WORDS`, `severityFromFindings`) |
| 9 | Order / payment / leg / delivery are distinct, guarded state machines | `shared/src/v2/order.ts` transition guards |
| 10 | COD never waits for a captured-payment webhook; it has an explicit authorized path that still honours stock, review and slot gates | Order service — `server/src/modules/v2/orders/order.service.ts` (Phase 4) |
| 11 | Razorpay raw-body signature verification and deduplicated webhooks determine online payment state; browser callbacks only show "Confirming payment" | `shared/src/v2/payment.ts`, `server/src/modules/v2/orders/payment.service.ts` (Phase 4) |
| 12 | Refunds are idempotent and total refunds ≤ capture | `assertRefundWithinCapture` + `payment.service.issueRefund` (Phase 4) |
| 13 | Delivery transitions drive `OUT_FOR_DELIVERY` / `DELIVERED`; pharmacists cannot set either in V2; completion requires a valid customer OTP and applicable cash checks | Delivery contract |
| 14 | Emergency fulfilment is a pharmacist-confirmed exception, ≤3 stores, one rider, one payment total, flag OFF | Phase 5 (flag blocked) |
| 15 | A saved medicine template is owner-scoped and is a suggestion only: it carries no price, stock or approval into a new order, and every apply revalidates prices, stock, slots and prescriptions (`TEMPLATE_REVALIDATION_RULES`, `TEMPLATE_APPLY_FLOW`) | `shared/src/v2/templates.ts`, `server/src/modules/v2/customer/template.service.ts` (Phase 6) |
| 16 | DDI coverage is dataset-versioned and honest: incomplete coverage or `UNKNOWN` escalates to `UNKNOWN` (never a fabricated `NONE`/all-clear) and never downgrades a detected `SEVERE`/`MODERATE`; the cart publishes only `{severity, message, requiresPharmacistVerification}` | `shared/src/v2/ddi.ts`, `server/src/modules/v2/customer/ddi.service.ts` (Phase 6) |
| 17 | A reminder is owner-scoped and delivery is idempotent by construction: a fire is claimed by inserting its `(reminderId, fireAt)` event (the durable `reminderFireKey`) **before** any send, so a restart or retry drops the duplicate; a dose older than `REMINDER_STALE_DROP_MINUTES` is dropped, not delivered late; only refill reminders respect the IST quiet window; the server never suggests a dosage | `shared/src/v2/reminder.ts`, `server/src/modules/v2/customer/reminder.service.ts` (Phase 7) |
| 18 | A reminder channel is used only if the customer has granted that channel's consent purpose; the server resolves the consented channels and then the first channel in `REMINDER_CHANNEL_FALLBACK_ORDER` that has a live target, and otherwise skips honestly (`SKIPPED_OPT_OUT`) rather than sending; revoking a channel consent **is** the opt-out; a push token is retired once unseen for `DEVICE_TOKEN_STALE_DAYS` | `shared/src/v2/reminder.ts`, `server/src/modules/v2/customer/consent.service.ts`, `device.service.ts` (Phase 7) |

State machines, transition tables and the reason/severity vocabularies live in
`shared/src/v2/order.ts`, `shared/src/v2/payment.ts`, `shared/src/v2/prescription.ts`,
`shared/src/v2/commerce.ts`; the additive Phase 5/6/7 contracts live in `shared/src/v2/tracking.ts`,
`shared/src/v2/templates.ts`, `shared/src/v2/ddi.ts` and `shared/src/v2/reminder.ts`. Do not restate
them in portal code.

### 4.1 DTO minimization

`DTO_MINIMIZATION` (`shared/src/v2/portal.ts`) is the allowlist rule set every facade must apply:

- Riders never receive medicine names, generic names, prescriptions, DDI or reminder data.
- Pharmacists never receive customer phone numbers or the full delivery address/geo.
- Customers receive **stock buckets** (`IN_STOCK` / `LOW_STOCK` / `OUT_OF_STOCK`), never exact
  on-hand or reserved counts.

Rider-facing order DTOs additionally strip `RIDER_FORBIDDEN_ORDER_FIELDS` (`shared/src/v2/order.ts`).

---

## 5. Realtime contract

Transport: Socket.IO v4 with the Redis adapter (`server/src/realtime/server.ts`). Sockets never
perform business mutations.

| Event | Emitted when | Payload |
|---|---|---|
| `v2:order.updated` | order DTO changed | minimized order DTO |
| `v2:order.state_changed` | guarded transition committed | `OrderStateChangedPayload` |
| `v2:payment.updated` | payment state committed | payment status DTO |
| `v2:delivery.location` | rider location accepted while `OUT_FOR_DELIVERY` | `DeliveryLocationPayload` |
| `v2:stock.updated` | stock bucket changed | `StockUpdatedPayload` |
| `v2:prescription.updated` | review decision committed | prescription status DTO |

Rules (`shared/src/v2/realtime.ts`):

- Envelope `{ event, seq, ts, orderId?, data }`; `seq` is monotonic per order and `ts` is UTC.
- Events are emitted **only after commit**.
- Client→server messages are subscription control only (`v2:order.subscribe`,
  `v2:stock.subscribe`, `v2:stock.unsubscribe`).
- **Stock subscriptions are capped at 50 per socket** (`MAX_STOCK_SUBSCRIPTIONS`).
- Rooms are server-selected: `order:<orderId>`, `stock:<medicineId>`, `actor:<userId>`.
- Order-room access is **deny-all until the order service registers its ownership predicate**
  (`setOrderAccessPredicate`); an unbound deployment cannot leak another customer's stream. The
  order module now **registers** that predicate at boot (`registerOrderRealtimeAccess` in
  `v2/orders/realtime.ts`, called from `server/src/index.ts`, Phase 5): a socket joins `order:<id>`
  only when `loadOwnedOrder` succeeds for that actor, and any other portal is refused without a
  lookup.
- On a sequence gap, reconnect or outage the client refetches over REST and resumes polling
  (`REALTIME_GAP_POLICY`). REST is authoritative.
- Revoked, expired and suspended sessions are force-disconnected
  (`disconnectPortalActor`), wired from refresh-reuse detection and logout.

---

## 6. Provider contract

`server/src/providers/types.ts` is the seam; `server/src/providers/index.ts` is the registry and
the configuration guard. Domain code depends on the interface, never on an SDK.

| Kind | Interface | Required env | Registered by |
|---|---|---|---|
| `payment` | `PaymentProvider` | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Consumed by Phase 4 (`v2/orders/payment.service.ts`); provider unbound until B3 credentials exist |
| `storage` | `StorageProvider` | `STORAGE_ENDPOINT`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY` | Consumed by Phase 4 (`v2/orders/prescription.service.ts`); provider unbound until B3 credentials exist |
| `maps` | `MapsProvider` | `GOOGLE_MAPS_API_KEY` | Adapter implemented in `server/src/providers/maps.ts` and registered when `GOOGLE_MAPS_API_KEY` is set; live API calls remain gated on B3 (GCP Routes API enablement/billing), with Phase 3/V1 falling back to straight-line Haversine and Phase 5 tracking reporting `etaMinutes: null` when no live route ETA is available |
| `notification` | `NotificationProvider` | any of `SMS_API_KEY`, `WHATSAPP_API_KEY`, `FCM_SERVICE_ACCOUNT` | Consumed by Phase 7 (`v2/customer/reminder.service.ts`); provider unbound until B3/B8 credentials and approvals exist, so a fire returns `PROVIDER_NOT_CONFIGURED` |

- An unbound-provider call throws `PROVIDER_NOT_CONFIGURED` (503). It never returns a fabricated
  success.
- `assertProvidersConfiguredInProduction()` runs at boot: an unconfigured provider is fatal in
  production and only reported elsewhere.
- `providerReadiness()` is exposed on each portal's `/contract` descriptor.

---

## 7. Feature flags

`shared/src/v2/flags.ts` + `server/src/config/flags.ts` (Mongoose `Zone` model).

Zone flags, **all default OFF**: `FLAG_REALTIME`, `FLAG_RIDERS`, `FLAG_EXPRESS`,
`FLAG_EMERGENCY`, `FLAG_TEMPLATES`, `FLAG_REMINDERS`, `FLAG_SHORTAGE`.

- Enforced server-side (`requireZoneFlag`, throwing `FLAG_DISABLED`) **and** in the UI.
- A flag carrying an outstanding release blocker is forced OFF even when an override row enables
  it, and the ignored override is reported (`FLAG_RELEASE_BLOCKERS`, `getZoneFlags`).
  `FLAG_TEMPLATES` additionally stays OFF until the Guide defines the template limits (B1), which is
  why the saved-template surface refuses with `FLAG_DISABLED` today, and `FLAG_REMINDERS` stays OFF
  until the FCM/WhatsApp/DLT approvals and consent text exist (B8), so the reminder surface refuses
  with `FLAG_DISABLED` today.
- Zone identity is **UNRESOLVED** (B6): the pilot pin code is used as the zone key until decided.

---

## 8. Audit

`shared/src/v2/audit.ts` (vocabulary) + `server/src/modules/audit/*` (Mongoose, append-only).

- Every record carries portal, actor id and role, action, resource and resource id, a redacted
  reason, the correlation id and a UTC timestamp.
- The collection is append-only: the schema refuses updates and deletes.
- `REDACTED_FIELD_NAMES` (OTP, codes, tokens, phone, card/UPI, prescription content, signed URLs,
  templates, location trails, lat/lng) are replaced by `[redacted]` before insert and before
  logging.
- A failed audit write is logged but never fails the request.

---

## 9. Migrations

`server/src/migrations/` — additive, idempotent, dry-run by default.

- `npm run migrate` reports what would change; `npm run migrate -- --apply` writes.
- Applied ids are recorded in the `migrationrecords` ledger; re-running resumes rather than
  replays.
- Nothing runs on server boot. Production mutation requires an explicit authorization, a backup
  and a rollback plan (plan guardrail 5).

---

## 10. Running the portals locally

| Surface | Port | Notes |
|---|---|---|
| customer app | 5173 | existing Vite app, unchanged by D1 |
| pharmacist app | 5174 | shell in Phase 2; feature work is the Pharmacist prompt |
| rider app | 5175 | shell in Phase 2 |
| admin app | 5176 | private ingress concept; deny-by-default facade |
| API (v1 + v2) | 3000 | `PORT`. A portal-scoped process (e.g. admin) runs with `PORT=4000` |

Development host mapping defaults to the table above
(`server/src/config/portal.ts`, `DEFAULT_DEV_HOST_MAP`).

**Deviation recorded:** the plan lists API 4000 alongside V1 on 3000. Phase 2 serves both `/api/v1`
and `/api/v2` from one process and one HTTP server because the realtime transport attaches to a
single HTTP server; port 4000 is the documented port for a `PORTAL_MODE`-scoped V2-only instance
(and the admin instance). No V1 behaviour changed.

---

## 11. Change control

- A shared change is compatible, documented here, covered by tests for **every** affected portal,
  and accompanied by an additive migration where necessary.
- One ticket owner at a time for `server/`, `shared/` and this document. Never run parallel
  coding sessions against the shared backend.
- Names in `shared/src/v2` are canonical once this document is frozen. A later portal reads them;
  it does not redefine them.

## Addendum: v2-pharmacist-1

Compatible pharmacy extension: see [Pharmacist API](../pharmacist/API.md). Existing V2 commerce/catalog/inventory/slots remain authoritative. New portal account/session/application/lease/receipt/shortage/normal-leg records and additive prescription review metadata do not redefine checkout or payment authority. Session-aware pharmacist API replaces the Phase-2 identity echo; its socket namespace is disabled pending session lifecycle checks. Admin-only credential approval is separate from clinical prescription decisions.
