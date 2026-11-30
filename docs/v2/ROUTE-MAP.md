# Amicure Pharma — Four-Portal Route Map

**Produced by:** V2-C-01 (Phase 1 audit), 2026-11-20
**Repository:** `gerr9n/Amicure-pharma` @ `b375353bc808f6a1ad1335b35ffbf3c9a192bb9e`
**Status legend:** `LIVE` = implemented and reachable in this checkout · `CLIENT_ONLY` = client
calls it, no server implementation exists · `PLANNED` = owned by a later V2 ticket, not yet built

---

## 1. Portals, ingress and identity

| Portal | Canonical identity | Planned dev port | Planned ingress | Owner prompt |
|---|---|---|---|---|
| Consumer | `customer` | 5173 (existing client) | public | **Consumer (this plan)** |
| Pharmacist (incl. store staff) | `pharmacist`, `store_staff` | 5174 | public | Pharmacist prompt |
| Delivery Partner | `rider` | 5175 | public | Delivery Partner prompt |
| Admin | `admin`, `super_admin` | 5176 | **private only** (VPN / identity-aware gate) | Admin prompt |

Label mappings — not extra roles: Consumer↔customer, Delivery Partner↔rider.

`store_staff` must not inherit pharmacist clinical permissions.

---

## 2. Role → permission matrix

Existing V1 roles in `server/src/middleware/auth.ts`: `customer`, `pharmacy_staff`, `pharmacist`, `admin`.

| Capability | customer | store_staff | pharmacist | rider | admin |
|---|---|---|---|---|---|
| Read own orders | ✅ | — | — | — | ✅ (scoped) |
| Read own cart/profile/address | ✅ | — | — | — | — |
| Place order | ✅ | — | — | — | — |
| Upload prescription | ✅ | — | — | — | — |
| Approve/reject prescription | — | ❌ **never** | ✅ | — | ❌ (needs pharmacist) |
| Acknowledge DDI severity | — | ❌ **never** | ✅ | — | — |
| Edit store inventory | — | ✅ (own store) | ✅ (own store) | — | — |
| Set stock freshness | — | ✅ (own store) | ✅ (own store) | — | — |
| View customer phone / full address | ✅ (own) | — | ❌ **never** | — | ❌ |
| View medicine names / Rx / DDI | ✅ (own) | ✅ | ✅ | ❌ **never** | ❌ |
| Delivery transitions (`OUT_FOR_DELIVERY`, `DELIVERED`) | — | — | ❌ **never for V2** | ✅ | ❌ **cannot bypass** |
| Collect COD / post cash entry | — | — | — | ✅ | — |
| Approve store applications | — | — | — | — | ✅ |
| Configure zone flags | — | — | — | — | ✅ (`super_admin`) |
| Read audit log | — | — | — | — | ✅ |

`pharmacy_staff` → `store_staff`/`pharmacist` migration is a Phase 2 deliverable and must
not upgrade unverified staff.

---

## 3. `/api/v1` — frozen surface (current checkout)

| Method | Path | Auth | Handler | Status |
|---|---|---|---|---|
| GET | `/healthz` | none | `index.ts` | LIVE |
| GET | `/readyz` | none | `index.ts` | LIVE |
| POST | `/api/v1/auth/request-otp` | none | `auth/routes` | LIVE |
| POST | `/api/v1/auth/verify-otp` | none | `auth/routes` | LIVE |
| POST | `/api/v1/auth/refresh` | cookie | `auth/routes` | LIVE |
| POST | `/api/v1/auth/logout` | cookie | `auth/routes` | LIVE |
| GET | `/api/v1/medicines` | none | `medicines/routes` | LIVE |
| GET | `/api/v1/medicines/:id` | none | `medicines/routes` | LIVE |
| POST | `/api/v1/medicines` | admin | `medicines/routes` | LIVE |
| POST | `/api/v1/medicines/import` | admin | `medicines/routes` | LIVE |
| POST | `/api/v1/pharmacies` | none | `pharmacies/routes` | LIVE |
| GET | `/api/v1/pharmacies/nearby` | none | `pharmacies/routes` | LIVE |
| GET | `/api/v1/inventory` | store roles | `inventory/routes` | LIVE |
| POST | `/api/v1/inventory` | store roles | `inventory/routes` | LIVE |
| PATCH | `/api/v1/inventory/:medicineId` | store roles | `inventory/routes` | LIVE |
| POST | `/api/v1/inventory/:medicineId/verify` | store roles | `inventory/routes` | LIVE |
| GET | `/api/v1/inventory/pharmacy/:pharmacyId` | store roles | `inventory/routes` | LIVE |
| PATCH | `/api/v1/inventory/:id/stock` | store roles | `inventory/routes` | LIVE |
| POST | `/api/v1/inventory/reserve` | admin | `inventory/routes` | LIVE |
| DELETE | `/api/v1/inventory/:id` | store roles | `inventory/routes` | LIVE |
| POST | `/api/v1/orders` | customer | `orders/routes` | LIVE (no reservation, no Rx gate, no payment) |
| GET | `/api/v1/orders/mine` | customer | `orders/routes` | LIVE |
| GET | `/api/v1/orders/:id` | customer/admin | `orders/routes` | LIVE |
| GET | `/api/v1/delivery/slots` | none | `delivery/routes` | LIVE |

### 3.1 Client-called but absent on the server

| Method | Path | Client caller | Status |
|---|---|---|---|
| POST | `/api/v1/cart/validate` | `cart.store.validateWithServer` | CLIENT_ONLY → Phase 3 |
| POST | `/api/v1/prescriptions/upload` | `api/prescriptions.ts` | CLIENT_ONLY → Phase 4 |
| GET | `/api/v1/prescriptions/queue` | `api/prescriptions.ts` | CLIENT_ONLY → Pharmacist prompt |
| GET | `/api/v1/prescriptions/:id` | `api/prescriptions.ts` | CLIENT_ONLY → Pharmacist prompt |
| PATCH | `/api/v1/prescriptions/:id/review` | `api/prescriptions.ts` | CLIENT_ONLY → Pharmacist prompt |
| GET | `/api/v1/pharmacies` | `api/pharmacies.ts` | CLIENT_ONLY (list) |
| GET | `/api/v1/pharmacies/:id` | `api/pharmacies.ts` | CLIENT_ONLY |
| PATCH | `/api/v1/pharmacies/:id/verify` | `api/pharmacies.ts` | CLIENT_ONLY → Admin prompt |
| PATCH | `/api/v1/pharmacies/:id/suspend` | `api/pharmacies.ts` | CLIENT_ONLY → Admin prompt |
| POST | `/api/v1/pharmacies/:pharmacyId/staff` | `api/pharmacies.ts` | CLIENT_ONLY → Pharmacist prompt |
| PATCH | `/api/v1/medicines/:id` | `api/medicines.ts` | CLIENT_ONLY |
| DELETE | `/api/v1/medicines/:id/retire` | `api/medicines.ts` | CLIENT_ONLY |
| GET | `/api/v1/admin/kpis` | `api/admin.ts` | CLIENT_ONLY → Admin prompt |
| GET | `/api/v1/admin/orders` | `api/admin.ts` | CLIENT_ONLY → Admin prompt |
| GET | `/api/v1/admin/orders/:orderId` | `api/admin.ts` | CLIENT_ONLY → Admin prompt |
| POST | `/api/v1/admin/orders/:orderId/resolve` | `api/admin.ts` | CLIENT_ONLY → Admin prompt |
| GET | `/api/v1/audit` | `api/admin.ts` | CLIENT_ONLY → Admin prompt |
| GET | `/api/v1/notifications/templates` | `api/admin.ts` | CLIENT_ONLY → Admin prompt |
| GET | `/api/v1/notifications/logs` | `api/admin.ts` | CLIENT_ONLY → Admin prompt |
| GET | `/api/v1/orders/:orderId/reroute-options` | `api/admin.ts` | CLIENT_ONLY → Admin prompt |
| POST | `/api/v1/orders/:orderId/reroute` | `api/admin.ts` | CLIENT_ONLY → Admin prompt |

**Frozen-surface rule:** these `/api/v1` paths must never be extended to bypass V2
authorization or delivery ownership. Legacy transitions are scoped by order version
during migration.

---

## 4. `/api/v2` — target facades

All paths are prefixed with `/api/v2`. Each facade is served from the **same** Express
source; `PORTAL_MODE` decides which routers are mounted. A shared backend does not mean
publicly exposing admin endpoints.

### 4.1 `/api/v2/customer` — Consumer-owned (this plan)

| Method | Path | Ticket | Status |
|---|---|---|---|
| POST | `/auth/request-otp` | V2-C-02 | LIVE |
| POST | `/auth/verify-otp` | V2-C-02 | LIVE |
| POST | `/auth/refresh` | V2-C-02 | LIVE |
| POST | `/auth/logout` | V2-C-02 | LIVE |
| GET | `/me` | V2-C-03 | LIVE |
| GET/POST/PATCH/DELETE | `/me/addresses[/:id]` | V2-C-03 | LIVE |
| GET | `/medicines` | V2-C-03 | LIVE |
| GET | `/medicines/:id` | V2-C-03 | LIVE |
| GET | `/stores` (serviceable, ranked) | V2-C-03 | LIVE |
| POST | `/cart/validate` | V2-C-03 | LIVE |
| POST | `/orders` | V2-C-04 | LIVE |
| GET | `/orders` | V2-C-04 | LIVE |
| GET | `/orders/:id` | V2-C-04 | LIVE |
| POST | `/orders/:id/cancel` | V2-C-04 | LIVE |
| POST | `/orders/:id/reroute/confirm` | V2-C-04 | LIVE |
| POST | `/orders/:id/partial-consent` | V2-C-04 | LIVE |
| POST | `/prescriptions` | V2-C-04 | LIVE |
| GET | `/prescriptions/:id` | V2-C-04 | LIVE |
| POST | `/payments/intent` | V2-C-04 | LIVE |
| GET | `/payments/:orderId` | V2-C-04 | LIVE |
| POST | `/webhooks/razorpay` (raw body, unauthenticated, signature-verified) | V2-C-04 | LIVE |
| GET | `/orders/:id/tracking` | V2-C-05 | LIVE |
| GET | `/orders/:id/delivery-otp` (owner-only) | V2-C-05 | LIVE |
| GET | `/express/eligibility` | V2-C-05 | LIVE |
| POST | `/orders/:id/urgent` | V2-C-05 | LIVE |
| GET/POST/PATCH/DELETE | `/templates[/:id]` | V2-C-06 | LIVE |
| POST | `/ddi/check` | V2-C-06 | LIVE |
| GET/POST/PATCH/DELETE | `/reminders[/:id]` | V2-C-07 | LIVE |
| GET/POST | `/consents` | V2-C-07 | LIVE |
| POST | `/devices` (FCM token registration) | V2-C-07 | LIVE |

### 4.2 Other facades (not owned by this plan)

| Facade | Key paths | Owner prompt |
|---|---|---|
| `/api/v2/pharmacist` | store applications, staff invitations, inventory editing/freshness, prescription review, emergency sourcing, shortage aggregation | Pharmacist |
| `/api/v2/rider` | rider applications, dispatch, delivery transitions, pickup/delivery codes, location/ETA, cash ledger | Delivery Partner |
| `/api/v2/admin` | approvals, zone config, moderation/exceptions, reconciliation/settlement, audit queries | Admin |

When Consumer scope needs one of these, the endpoint is left **disabled** (not fake-success)
and its dependency is recorded in `docs/v2/DEPENDENCIES.md`.

---

## 5. Socket.IO namespaces

| Namespace | Portal | Auth | Status |
|---|---|---|---|
| `/customer` | Consumer | customer token, `portal=customer` claim | LIVE (V2-C-02 transport; V2-C-05 order-room usage) |
| `/pharmacist` | Pharmacist | pharmacist/store_staff token | PLANNED (Pharmacist prompt) |
| `/rider` | Delivery Partner | rider token | PLANNED (Delivery Partner prompt) |
| `/admin` | Admin | admin token, private ingress only | PLANNED (Admin prompt) |

Rules: server-selected rooms only; ≤50 validated stock subscriptions; versioned events
emitted **after commit** with `event`, `orderId` (where relevant), `seq`, `ts`, minimized
data; REST remains authoritative; sockets never perform business mutations; revoked/expired/
suspended sessions are disconnected.

---

## 6. Isolation matrix (token × prefix × namespace)

| Presented token | `/api/v2/customer` | `/api/v2/pharmacist` | `/api/v2/rider` | `/api/v2/admin` | `/customer` | `/pharmacist` | `/rider` | `/admin` |
|---|---|---|---|---|---|---|---|---|
| customer | ✅ | ❌ DENY | ❌ DENY | ❌ DENY | ✅ | ❌ DENY | ❌ DENY | ❌ DENY |
| pharmacist / store_staff | ❌ DENY | ✅ | ❌ DENY | ❌ DENY | ❌ DENY | ✅ | ❌ DENY | ❌ DENY |
| rider | ❌ DENY | ❌ DENY | ✅ | ❌ DENY | ❌ DENY | ❌ DENY | ✅ | ❌ DENY |
| admin | ❌ DENY | ❌ DENY | ❌ DENY | ✅ (private ingress) | ❌ DENY | ❌ DENY | ❌ DENY | ✅ (private ingress) |

Mismatch = deny. Also deny: expired/revoked sessions, suspended accounts, cross-store/
customer/rider resource IDs, forged Host / `X-Forwarded-*` headers, and DTO over-exposure.
