# Amicure Pharma — API Documentation

This document describes all active API endpoints up to and including **Phase 4 (Pharmacies, Nearby Search & Inventory)**.

Standard error response format:
```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human readable explanation",
    "details": {}
  }
}
```

---

## 1. System & Health

### `GET /healthz`
Liveness probe. Returns 200 OK when Express is responsive.

### `GET /readyz`
Readiness probe. Checks MongoDB connection (`readyState === 1`) and Redis availability.

---

## 2. Authentication (`/api/v1/auth`)

### `POST /api/v1/auth/request-otp`
Request a 6-digit OTP for an Indian mobile number.
- **Body:** `{ "phone": "+919876543210" }`
- **Rate Limit:** 5 requests per 10 minutes per phone, 20 per IP.
- **Response:** `{ "success": true, "message": "OTP generated and sent successfully." }`

### `POST /api/v1/auth/verify-otp`
Verify a 6-digit OTP. Creates customer user on first login, or issues session.
- **Body:** `{ "phone": "+919876543210", "otp": "123456" }`
- **Response:** `{ "user": { ... }, "accessToken": "...", "refreshToken": "..." }`
- **Lockout:** After repeated failures, locked for 15 minutes.

### `POST /api/v1/auth/refresh`
Rotate refresh token and issue new short-lived access JWT.
- **Cookie / Body:** `{ "refreshToken": "..." }`
- **Security:** Token reuse revokes entire user session family.

### `POST /api/v1/auth/logout`
Revokes current session.

---

## 3. Medicine Catalog (`/api/v1/medicines`)

### `GET /api/v1/medicines`
Search medicine catalog.
- **Query params:**
  - `q`: string (full-text search over name and genericName)
  - `cursor`: opaque cursor string returned by the previous response
  - `limit`: number (default 20)
  - `rxRequired`: boolean filter
- **Response:** `{ "data": [ ... ], "meta": { "nextCursor": "...", "hasMore": true, "total": 42 } }`

### `GET /api/v1/medicines/:id`
Get single medicine details as `{ "data": { ... } }`. Returns 404 if retired or not found.

### `POST /api/v1/medicines` *(Admin only)*
Create new medicine in catalog.

### `PATCH /api/v1/medicines/:id` *(Admin only)*
Update medicine metadata, MRP, selling price, Rx/DDI flags.

### `DELETE /api/v1/medicines/:id/retire` *(Admin only)*
Soft-retires medicine (`status: 'retired'`), preserving audit logs.

### `POST /api/v1/medicines/import` *(Admin only)*
Bulk import medicines from JSON rows. Returns `{ data: { imported, skipped, errors: [] } }`.

---

## 4. Pharmacies (`/api/v1/pharmacies`)

### `POST /api/v1/pharmacies` *(Public / Admin)*
Submit pharmacy partner onboarding request.
- **Body:**
```json
{
  "name": "Apollo Pharmacy Mumbai",
  "licenceNo": "MH-MZ1-998877",
  "location": {
    "type": "Point",
    "coordinates": [72.8354, 18.9388]
  },
  "pinCode": "211001",
  "slotConfig": {
    "standardSlotMinutes": 120,
    "maxConcurrentOrders": 50
  },
  "documents": ["docs/licence.pdf"]
}
```
- **Initial Status:** `PENDING`, `serviceable: false`.

### `GET /api/v1/pharmacies/nearby` *(Public / Customer)*
2dsphere geospatial search for approved, serviceable pharmacies.
- **Query params:**
  - `lat`: float (e.g. `18.9388`)
  - `lng`: float (e.g. `72.8354`)
  - `radius`: float in km (optional, defaults to config `DEFAULT_RADIUS_KM` = 2 km)
  - `medicineIds`: comma-separated medicine ObjectIds (optional)
  - `pinCode`: 6-digit pin code (optional)
- **Features:**
  - Filters strictly by `status: 'APPROVED'` and `serviceable: true`.
  - Refines distance and travel ETA via Maps Adapter (Google Maps Distance Matrix with Haversine fallback).
  - Checks live `Inventory` for requested `medicineIds`.
  - Sorts pharmacies by stock availability, distance ascending, and price ascending.

### `GET /api/v1/pharmacies` *(Admin / Customer)*
List pharmacies.
- Customers only see `status: 'APPROVED'`.
- Admins can filter by `?status=PENDING|APPROVED|SUSPENDED`.

### `GET /api/v1/pharmacies/:id`
Get pharmacy by ID. Non-admin users can only view if `status: 'APPROVED'`.

### `PATCH /api/v1/pharmacies/:id/verify` *(Admin only)*
Verify and approve a pharmacy.
- **Preconditions:** Valid licence number, valid 6-digit pin code, valid coordinates.
- **Sets:** `status = 'APPROVED'`, `serviceable = true`, `verifiedAt = now`.
- **Audit:** Writes `pharmacy.verify`.

### `PATCH /api/v1/pharmacies/:id/suspend` *(Admin only)*
Suspend a pharmacy partner.
- **Body:** `{ "reason": "Regulatory inspection violation" }`
- **Preconditions:** Reason string is mandatory.
- **Sets:** `status = 'SUSPENDED'`, `serviceable = false`, `suspendedAt = now`, `suspensionReason`.
- **Security:** Suspended pharmacy is hidden from customers; staff actions are blocked.
- **Audit:** Writes `pharmacy.suspend`.

### `POST /api/v1/pharmacies/:id/staff` *(Admin only)*
Create a pharmacy staff account linked to a specific pharmacy ID.
- **Body:** `{ "phone": "+919876543210", "name": "Staff Name" }`
- **Result:** Creates user with role `pharmacy_staff`, `pharmacyId: id`.

---

## 5. Inventory (`/api/v1/inventory`)

*All routes require authentication with role `pharmacy_staff`, `pharmacist`, or `admin`.*
*Staff and pharmacists are always scoped to `req.user.pharmacyId`. Admins may pass `pharmacyId` to scope a request; omitting it from the list endpoint returns inventory across pharmacies.*

### `GET /api/v1/inventory`
Fetch all inventory items for the pharmacy.
- **Query params:**
  - `search`: string (medicine trade or generic name)
  - `status`: `"all"` | `"in_stock"` | `"low_stock"` | `"out_of_stock"`
  - `pharmacyId`: admin-only optional pharmacy filter
- **Response:**
```json
{
  "data": [
    {
      "_id": "...",
      "pharmacyId": "...",
      "medicineId": "...",
      "medicine": {
        "_id": "...",
        "name": "Crocin 650",
        "genericName": "Paracetamol",
        "packSize": "15 tablets",
        "mrp": 35.00,
        "sellingPrice": 32.50,
        "rxRequired": false,
        "ddiCovered": true
      },
      "onHandQty": 20,
      "reservedQty": 3,
      "availableQty": 17,
      "price": 32.50,
      "updatedAt": "2026-10-08T11:00:00.000Z",
      "lastVerifiedAt": "2026-10-08T11:00:00.000Z"
    }
  ],
  "meta": { "total": 1, "pharmacyId": "..." }
}
```
When an admin lists across all pharmacies, `meta.pharmacyId` is `null`.

### `POST /api/v1/inventory`
Add a medicine to the pharmacy's inventory.
- **Body:** `{ "medicineId": "...", "onHandQty": 50, "price": 40.00 }`
- Admins must also include `pharmacyId`. The medicine must exist and be active. Existing inventory is updated only if the on-hand quantity does not violate reservations.

### `PATCH /api/v1/inventory/:medicineId`
Update physical on-hand quantity or unit selling price.
- **Body:** `{ "onHandQty": 15, "price": 38.00 }`
- Admins must include `?pharmacyId=...`; staff and pharmacists are automatically scoped to their assigned pharmacy.
- `onHandQty` must be a non-negative integer and `price` must be positive. If the requested on-hand quantity is below reserved stock, the request returns **409 Conflict**.

### `POST /api/v1/inventory/:medicineId/verify`
Record that physical stock has been verified on shelves.
- Admins must include `?pharmacyId=...`; staff and pharmacists are automatically scoped to their assigned pharmacy.
- **Sets:** `lastVerifiedAt = now`.

---

## 6. Delivery Slots (`/api/v1/delivery`)

### `GET /api/v1/delivery/slots`
Fetch available delivery slots for an approved pharmacy.
- **Query params:**
  - `pharmacyId`: string (required)
  - `date`: string `YYYY-MM-DD` (optional, defaults to today)
- **Features:**
  - Evaluates 2-hour express delivery window for today (`type: "2-hour"`).
  - Evaluates 4 daily scheduled windows (`09:00 - 12:00`, `12:00 - 15:00`, `15:00 - 18:00`, `18:00 - 21:00`).
  - Checks live capacity counters in `DeliverySlot` (`capacity` / `currentLoad`).
  - Disables slots that have passed or reached maximum capacity with explanation.

---

## 7. Cart Validation (`/api/v1/cart`)

### `POST /api/v1/cart/validate`
Validate customer cart against live pharmacy inventory and evaluate drug-drug interactions.
- **Body:**
```json
{
  "pharmacyId": "651a...",
  "items": [
    { "medicineId": "651b...", "quantity": 2 }
  ]
}
```
- **Response:**
  - `valid`: boolean (true if all items in stock)
  - `items`: array of items with unit price, item subtotal, available stock, and Rx requirement
  - `pricing`: `{ subtotal, deliveryFee, total }`
  - `ddi`: pairwise drug-drug interaction result from `DdiService` (severe flags, pharmacist review trigger, disclaimer)
  - `stockConflicts`: array of items where requested quantity exceeds on-hand stock
  - `hasRx`: boolean flag indicating whether prescription review is required

---

## 8. Orders (`/api/v1/orders`)

### `POST /api/v1/orders` *(Customer only)*
Place a new order with atomic stock reservation and slot booking.
- **Headers:**
  - `Authorization: Bearer <token>`
  - `Idempotency-Key: <unique-uuid>` *(Guarantees duplicate-safe submission)*
- **Body:**
```json
{
  "pharmacyId": "651a...",
  "items": [{ "medicineId": "651b...", "quantity": 2 }],
  "address": {
    "line1": "Flat 402, Sea Green Apartments",
    "line2": "Near Marine Lines Station",
    "city": "Mumbai",
    "pinCode": "211001",
    "state": "Maharashtra"
  },
  "slot": {
    "type": "scheduled",
    "windowStart": "2026-10-08T09:00:00.000Z",
    "windowEnd": "2026-10-08T12:00:00.000Z"
  },
  "paymentMethod": "cod"
}
```
- **Lifecycle Mapping:**
  - Items with `rxRequired: true` → Starts at `PENDING_PRESCRIPTION`
  - Non-Rx items + `paymentMethod: "cod"` → Starts at `PLACED`
  - Non-Rx items + `paymentMethod: "razorpay"` → Starts at `PENDING_PAYMENT`
- **Side effects:**
  - Books delivery slot in `DeliverySlot`.
  - Atomically reserves on-hand inventory via `InventoryService.reserveStock`.
  - Emits audit log `order.create`.

### `GET /api/v1/orders`
List orders. Scoped to the current authenticated actor:
- Customer: orders where `customerId == req.user.userId`.
- Pharmacy staff: orders where `pharmacyId == req.user.pharmacyId`.
- Admin: all orders across platform.

### `GET /api/v1/orders/:id`
Get full details of a specific order. Requires customer ownership or authorized pharmacy staff.

### `POST /api/v1/orders/:id/cancel`
Cancel an order before it has been packed or dispatched.
- **Allowed Statuses:** `PENDING_PRESCRIPTION`, `PENDING_PAYMENT`, `PLACED`.
- **Side effects:**
  - Releases stock reservation via `InventoryService.releaseStock`.
  - Decrements booked slot count in `DeliverySlot`.
  - Appends to status history and emits audit log `order.cancel`.

---

## 9. Prescriptions & Pharmacist Review (`/api/v1/prescriptions`)

### `POST /api/v1/prescriptions/upload` *(Customer only)*
Upload a doctor's prescription file (`multipart/form-data`).
- **Form Fields:**
  - `file`: JPEG, PNG, or PDF file (max 10 MB).
  - `orderId`: string (optional, links prescription to existing `PENDING_PRESCRIPTION` order).
- **Security & Integrity Checks:**
  - MIME type check (`image/jpeg`, `image/png`, `application/pdf`).
  - File signature / magic-byte verification (JPEG `FFD8FF`, PNG `89504E47`, PDF `25504446`).
  - Stored in private S3/MinIO bucket with nonces/content addressing.
- **Response:**
```json
{
  "prescriptionId": "651c...",
  "status": "QUEUED",
  "storageKey": "prescriptions/651a.../scan.jpg",
  "message": "Prescription uploaded successfully and queued for pharmacist review."
}
```

### `GET /api/v1/prescriptions/queue` *(Pharmacist / Pharmacy Admin / Central Admin)*
Fetch pending prescription review queue sorted oldest first (`createdAt` ascending).
- **Query params:**
  - `limit`: number (default 50)
- **Scoping:**
  - Pharmacy staff: automatically scoped to prescriptions for their assigned `pharmacyId`.
  - Central Admin: sees all queued items across platform.
- **Includes:** Queue items with age badges, customer phone/name, order summary, and review claim lock status (`reviewerId`, `lockedUntil`).

### `GET /api/v1/prescriptions/:id` *(Pharmacist / Pharmacy Admin / Central Admin)*
Claim and view prescription scan for clinical verification.
- **Concurrency & Locking:**
  - Atomically locks prescription to the claiming pharmacist for 10 minutes (`lockedUntil = now + 10m`).
  - Idempotent: Current lock holder can reload/re-enter their own active review.
  - Rejects attempts by other pharmacists with `409 CONFLICT`.
- **Response:**
  - `prescription`: prescription record including audit history.
  - `scanUrl`: short-lived pre-signed URL (15 minutes) for private scan retrieval.
  - `order`: populated customer details and ordered medicines checklist.
  - `ddi`: real-time Drug-Drug Interaction analysis across ordered items.
- **Audit:** Emits `prescription.view` audit event with pharmacist ID and timestamp.

### `POST /api/v1/prescriptions/:id/approve` *(Pharmacist only)*
Approve a prescription review following clinical verification.
- **Body:** `{ "approvedItems": ["651b..."] }` (optional subset of verified item IDs).
- **Enforcement & Gate:**
  - Caller must hold the active review lock.
  - Validates order is in `PENDING_PRESCRIPTION`.
  - Transitions order to `PLACED` (Cash on Delivery) or `PENDING_PAYMENT` (Online Razorpay).
  - Emits `prescription.approved` domain event and `prescription.review` audit log.

### `POST /api/v1/prescriptions/:id/reject` *(Pharmacist only)*
Reject a prescription review with canonical Drugs & Cosmetics reason code.
- **Body:**
```json
{
  "reasonCode": "illegible",
  "reviewerNotes": "Doctor signature or registration stamp missing from scan."
}
```
- **Allowed Reason Codes:**
  - `illegible` — Script text or handwriting is unreadable.
  - `expired` — Prescription date exceeds statutory validity period.
  - `doctor_unverified` — Doctor registration number missing or invalid.
  - `dosage_mismatch` — Prescribed dosage or strength conflicts with requested item.
  - `schedule_x_prohibited` — Contains Schedule X narcotics prohibited from online delivery.
  - `other` — Other clinical concern (requires minimum 10-char explanatory note).
- **Side effects:**
  - Caller must hold the active review lock.
  - Transitions order to `REJECTED`.
  - Atomically releases inventory stock reservations and frees booked delivery slot.
  - Emits `prescription.rejected` domain event and `prescription.review` audit log.

---

## 8. Admin Operations & Exception Management (`/api/v1/admin`) *(Phase 9 / V1-801)*

### `GET /api/v1/admin/kpis` *(Admin only)*
Fetch central platform KPIs and operational health metrics.
- **Response:**
```json
{
  "data": {
    "totalOrders": 142,
    "activeOrders": 18,
    "completedOrders": 115,
    "exceptionsCount": 3,
    "totalRevenue": 48250.00,
    "totalPharmacies": 8,
    "verifiedPharmacies": 7,
    "pendingPharmacies": 1,
    "pendingPrescriptions": 2
  }
}
```

### `GET /api/v1/admin/orders` *(Admin only)*
List orders across all pharmacies with exception filters.
- **Query parameters:**
  - `exceptionType`: `all` | `payment_mismatch` | `stuck_order` | `rejected_prescription` | `none`
  - `status`: Order status string
  - `pharmacyId`: Pharmacy filter
  - `search`: Order ID or Customer ID search
  - `page`: Page number (default: 1)
  - `limit`: Items per page (default: 20)
- **Response:** Paginated orders list with populated `exceptions: string[]`, `exceptionDetails`, `payment`, and `prescription`.

### `GET /api/v1/admin/orders/:id` *(Admin only)*
Get single order full inspection detail including associated payments, prescriptions, pharmacy profile, and complete immutable audit history.

### `POST /api/v1/admin/orders/:id/resolve` *(Admin only)*
Execute administrative remediation on an order exception.
- **Body:**
```json
{
  "action": "manual_refund | order_cancellation | contact_pharmacy | force_retry_webhook",
  "notes": "Detailed administrative justification for statutory compliance audit"
}
```

---

## 9. Immutable Audit Trail & Statutory Export (`/api/v1/audit`) *(Phase 9 / V1-802)*

### `GET /api/v1/audit` *(Admin only)*
Query append-only audit records with filtering and pagination.
- **Query parameters:**
  - `actorId`: Actor user or system ID
  - `actorRole`: `pharmacist` | `admin` | `system` | `pharmacy_staff` | `customer`
  - `action`: Audit action (e.g. `prescription.review`, `order.update`, `admin.action`)
  - `entityType`: `order` | `prescription` | `payment` | `pharmacy` | `medicine` | `user`
  - `entityId`: Specific target ID
  - `fromDate`: ISO timestamp start
  - `toDate`: ISO timestamp end
  - `page`: Page number
  - `limit`: Page size

### `GET /api/v1/audit/export` *(Admin only)*
Download compliance-ready CSV export of audit records with standard headers (`Content-Type: text/csv`), RFC-4180 escaping, and integrity timestamps for Drugs & Cosmetics Act inspections.

---

## 10. Statutory Notifications & DLT Templates (`/api/v1/notifications`) *(Phase 9 / V1-804)*

### `GET /api/v1/notifications/templates` *(Admin only)*
Inspect registered Indian Telecom DLT templates (Entity ID: `1401552340000018742`, Header: `AMICUR`) and Meta WhatsApp HSM templates across all 9 order lifecycle events.

### `GET /api/v1/notifications/logs` *(Admin only)*
Query notification delivery logs with channel (`sms` | `whatsapp`), status (`queued` | `sent` | `delivered`), retry attempts, and DLT template tracking.

---

## 11. Order Re-Routing & Alternate Pharmacy Selection (`/api/v1/orders`) *(Phase 9 / V1-805)*

### `GET /api/v1/orders/:id/reroute-options` *(Customer / Admin)*
Fetch candidate verified partner pharmacies in customer zone when an order is rejected or encounters stock conflicts.
- **Response:**
  - `order`: Original order details
  - `currentPharmacy`: Rejecting pharmacy
  - `options`: Array of candidate pharmacies sorted by full stock match and lowest price difference, including live inventory stock match flag, recalculated total, price delta, and estimated delivery slot.

### `POST /api/v1/orders/:id/reroute` *(Customer / Admin)*
Confirm order re-routing to an alternate partner pharmacy.
- **Body:**
```json
{
  "targetPharmacyId": "651b...",
  "version": 1
}
```
- **Guarantees:**
  - Validates optimistic lock (`version`).
  - Checks stock availability at target pharmacy.
  - Releases old reservation and atomically locks stock at target pharmacy.
  - Re-evaluates item prices and order total.
  - Records `RE_ROUTED` transition in `statusHistory`.
  - Emits `order.rerouted` domain event and audit log.

---

## 12. API v2 — Portal Facades (`/api/v2`) *(V2 Consumer Phase 2)*

**`/api/v1` is frozen.** It keeps its existing routes, shapes and error contract for the V1 pilot.
Everything new lives under `/api/v2` and is defined by
[`docs/v2/SHARED-BACKEND-CONTRACT.md`](./v2/SHARED-BACKEND-CONTRACT.md), which is the
authoritative source. This section is a pointer, not a second contract.

### Ingress rules

The portal a request belongs to is derived from the **trusted Host header** mapping only
(`PORTAL_HOST_MAP`; development default `localhost:5173` customer, `:5174` pharmacist, `:5175`
rider, `:5176` admin). `X-Forwarded-Host` and any client-supplied portal field are ignored.
A request is rejected unless all three agree:

1. the Host maps to a portal served by `PORTAL_MODE`;
2. the API prefix matches that portal (`/api/v2/customer`, `/api/v2/pharmacist`,
   `/api/v2/rider`, `/api/v2/admin`);
3. the access token was minted for that portal (signature, audience and `portal` claim).

The admin prefix is additionally refused unless the process runs behind a private ingress.

### Error contract

```json
{
  "error": {
    "code": "STABLE_CODE",
    "message": "safe human text",
    "details": [{ "path": "cart.0.quantity", "message": "…" }],
    "requestId": "…"
  }
}
```

Codes and statuses: `shared/src/v2/errors.ts`. Validation `details` carry field paths only —
never secrets, personal data, prescription content or location.

### `GET /api/v2/{portal}/contract`
Unauthenticated portal descriptor. Returns `contractVersion`, `portal`, `apiPrefix`,
`socketNamespace`, `devPort`, `accessTokenTtlSeconds`, the roles and capability matrix **for that
portal only**, `dtoMinimization`, `providers` readiness, and `readiness`
(`PARTIAL` for `customer` since Phase 3, `CONTRACT_ONLY` for the others until their endpoints land).

### `GET /api/v2/{portal}/me` *(bearer token required)*
For portals still on the frozen contract this echoes the resolved identity
`{ portal, userId, role, sessionId }` — the isolation surface, so a token minted for another
portal, or an API prefix that disagrees with the Host, is rejected before the handler runs. For
`customer`, `/me` is the profile endpoint described below.

## 13. API v2 — Consumer Facade (`/api/v2/customer`) *(V2 Consumer Phase 3)*

The customer endpoints below are implemented; the shapes are the frozen ones from
[`shared/src/v2`](../shared/src/v2) and [`docs/v2/ROUTE-MAP.md`](./v2/ROUTE-MAP.md) §4.1.

| Method | Path | Auth | Notes |
|---|---|---|---|
| `POST` | `/api/v2/customer/auth/request-otp` | none | `{ phone }` → `{ success, expiresInSeconds, resendAfterSeconds, devOtp? }`. `devOtp` is present only outside production (no SMS provider bound, B3). |
| `POST` | `/api/v2/customer/auth/verify-otp` | none | `{ phone, otp, returnTo? }` → session DTO. Sets the host-only `__Host-amicure_customer_rt` refresh cookie. An unsafe `returnTo` is dropped. |
| `POST` | `/api/v2/customer/auth/refresh` | refresh cookie | Rotates the refresh token inside its family and returns a new session DTO. |
| `POST` | `/api/v2/customer/auth/logout` | refresh cookie | Revokes the session family and clears the cookie. |
| `GET` | `/api/v2/customer/me` | bearer | Profile: `{ userId, phoneMasked, name, email, createdAt }`. The phone is masked, never returned in full. |
| `PATCH` | `/api/v2/customer/me` | bearer | Updates `name` / `email`. |
| `GET`/`POST` | `/api/v2/customer/me/addresses` | bearer | List / create addresses. `POST` returns `201`. The first address becomes the default. |
| `PATCH`/`DELETE` | `/api/v2/customer/me/addresses/:id` | bearer | Owner-scoped: another customer's id returns `404 NOT_FOUND`. |
| `GET` | `/api/v2/customer/medicines` | none | `?q=&cursor=&limit=&rxOnly=` → cursor envelope of `MedicineSummaryDto`. Amounts are integer paise. |
| `GET` | `/api/v2/customer/medicines/:id` | none | `MedicineDetailDto` (adds `prescriptionNote` when the medicine is Rx-only). |
| `GET` | `/api/v2/customer/stores` | none | `?lat=&lng=&radiusMeters=&items=<JSON array>` → serviceable stores ranked fulfil-all → ETA → distance. The payload carries **no price** and states `priceRankingUsed: false`. |
| `POST` | `/api/v2/customer/cart/validate` | bearer | Store-locked cart validation: server-computed line prices and totals, a `stockBucket` per line (**never an exact count**), an `issue` per line, and a `cartVersion` that changes when stock or price changes. |

Cart fees are zero in this phase: the fee policy is Guide-sourced (B1) and is not invented.

### Not yet available

Feature endpoints arrive with their owning phase and are listed in
[`docs/v2/ROUTE-MAP.md`](./v2/ROUTE-MAP.md) §4. Until then they return an explicit
`404 NOT_FOUND` with the standard body. **No v2 endpoint ever returns a fabricated success**, and
a provider that is not configured returns `503 PROVIDER_NOT_CONFIGURED`.

### Mutations

Retryable mutations require an `Idempotency-Key` header (8–200 characters). Reusing a key with a
different body is `409 IDEMPOTENCY_CONFLICT`; a concurrent retry is `409 IDEMPOTENCY_IN_PROGRESS`;
a failed attempt releases the claim so the caller can retry.

### Realtime

Socket.IO v4, one namespace per portal (`/customer`, `/pharmacist`, `/rider`, `/admin`), token
authenticated via `handshake.auth.token`. Client→server messages are subscription control only.
Events are emitted after commit, carry a monotonic `seq`, and are lossy: REST remains
authoritative and the client refetches on a sequence gap. Stock subscriptions are capped at 50
per socket. See contract §5.

## 14. API v2 — Consumer Orders, Prescriptions and Payments (`/api/v2/customer`) *(V2 Consumer Phase 4)*

The order core, prescription upload and payment endpoints. Shapes are the frozen ones from
[`shared/src/v2/checkout.ts`](../shared/src/v2/checkout.ts) and
[`docs/v2/ROUTE-MAP.md`](./v2/ROUTE-MAP.md) §4.1. All amounts are integer paise; every state change
carries an optimistic version and every state-changing rule is computed server-side.

| Method | Path | Auth | Notes |
|---|---|---|---|
| `POST` | `/api/v2/customer/orders` | bearer + `Idempotency-Key` | `{ storeId, addressId, paymentMethod, items[], cartVersion, slotId? }` → `201` order detail. `cartVersion` must match the server's revalidation of the cart, else `409 VERSION_CONFLICT`. The whole cart is revalidated and stock reserved atomically; a second-line failure releases the lines already reserved. Start state: Rx → `PENDING_PRESCRIPTION`, razorpay → `PENDING_PAYMENT` (15-minute hold), else `PLACED`. |
| `GET` | `/api/v2/customer/orders` | bearer | `?limit=&cursor=` → cursor envelope of order summaries. |
| `GET` | `/api/v2/customer/orders/:id` | bearer | Order detail with a server-computed `allowedActions` list. Another customer's id → `404 NOT_FOUND`. |
| `POST` | `/api/v2/customer/orders/:id/cancel` | bearer | `{ reason? }`. Allowed in `PENDING_PRESCRIPTION`, `PENDING_PAYMENT`, `PLACED`, `ACCEPTED`; a packed/later order → `STATE_TRANSITION_INVALID`. Releases the stock reservation and the slot. |
| `POST` | `/api/v2/customer/orders/:id/reroute/confirm` | bearer | `{ storeId, orderVersion, accept }`. Never auto-substitutes medicines; a rejected offer leaves the order unchanged. |
| `POST` | `/api/v2/customer/orders/:id/partial-consent` | bearer | `{ orderVersion, acceptedMedicineIds[] }`. The employee/customer consents to a partial fulfilment; the rest is refunded per policy. |
| `POST` | `/api/v2/customer/prescriptions` | bearer | `{ orderId?, fileName, declaredMimeType, contentBase64 }` → `201` prescription status. Declared MIME **and** magic bytes **and** size are all validated; a mismatch is `VALIDATION_ERROR`. Stored through the private storage seam — if unbound, `503 PROVIDER_NOT_CONFIGURED` and nothing is recorded. |
| `GET` | `/api/v2/customer/prescriptions/:id` | bearer | Prescription status DTO (owner-scoped). |
| `POST` | `/api/v2/customer/payments/intent` | bearer + `Idempotency-Key` | `201` payment intent. Razorpay only, order must be `PENDING_PAYMENT`, a passed hold → `410 PAYMENT_HOLD_EXPIRED`. Returns the publishable key id, never the secret. |
| `GET` | `/api/v2/customer/payments/:orderId` | bearer | Payment status. `confirming: true` while a razorpay payment is `PENDING`/`AUTHORIZED` (the browser shows "Confirming payment"). |
| `POST` | `/api/v2/customer/webhooks/razorpay` | **none** (signature) | Raw-body signature verified against `x-razorpay-signature` (bad signature → `403 FORBIDDEN`). Events are deduplicated; an unhandled event is `IGNORED`, a duplicate is `DUPLICATE`. A capture that arrives after the order expired/cancelled/rejected is recorded as `refundDuePaise` and the order is **not** revived. |

### Payment truth and refunds

- Online payment state is decided only by a signature-verified, deduplicated webhook. A browser
  callback can never mark an order paid.
- Refunds are idempotent and bounded: total refunds ≤ captured amount, else
  `REFUND_EXCEEDS_CAPTURE`; a refund before any capture is `PAYMENT_NOT_CAPTURED`.
- A 15-minute payment hold that lapses is swept by a periodic job (`expirePaymentHolds`), which
  releases the reserved stock and slot and marks the order `EXPIRED`.

### Not yet available

When this section was written, reminders, consents and device registration
(`/reminders[/:id]`, `/consents`, `/devices`) were Phase 7 stubs that returned `404 NOT_FOUND`.
They are now implemented — see **§17**. **No v2 endpoint ever returns a fabricated success**, and a
provider that is not configured returns `503 PROVIDER_NOT_CONFIGURED`.

### Known limitation (Phase 4)

The pharmacist's prescription approve/reject endpoint is owned by the Pharmacist prompt and is not
built yet, so a prescription uploaded here stays `PENDING_REVIEW` and the cross-portal clinical
approval flow is not yet exercised end to end.

---

## 15. API v2 — Consumer Live Tracking, Express and Urgent (`/api/v2/customer`) *(V2 Consumer Phase 5)*

Live tracking, the owner-only delivery handover code, zone-scoped express eligibility and the urgent
order request. Shapes are the frozen ones from
[`shared/src/v2/tracking.ts`](../shared/src/v2/tracking.ts) and
[`docs/v2/ROUTE-MAP.md`](./v2/ROUTE-MAP.md) §4.1. Every read is owner-scoped and every capability is
zone-flag gated; an unavailable capability is reported as unavailable rather than filled in.

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/api/v2/customer/orders/:id/tracking` | bearer (`order.read.own`) | `OrderTrackingDto` for the owner's order. `map.eligible` is true only in `OUT_FOR_DELIVERY` (with a `reason` otherwise); `location` is the REST-authoritative last fix (`stale` computed against `TRACKING_LOCATION_STALE_AFTER_SECONDS` = 120 s) or `null`; `etaMinutes` is **always `null`** while `MapsProvider` is unbound (B3) — no fabricated ETA; `rider.assigned` reflects a rider/assignment id. Another customer's id → `404 NOT_FOUND`. |
| `GET` | `/api/v2/customer/orders/:id/delivery-otp` | bearer (`order.read.own`) | The customer→rider handover code, released only from `OUT_FOR_DELIVERY`. Before dispatch, or once expired, returns `{ available:false, reason, expiresAt }` instead of a code. Owner-scoped by construction — a foreign id → `404 NOT_FOUND`, never a code. The code is never logged. |
| `GET` | `/api/v2/customer/express/eligibility` | bearer (`order.create`) | `?pinCode=` (4..10 chars; the zone key is the pilot pin code, B6) → `ExpressEligibilityDto`. `eligible` is `false` with a reason while the flag is off or while no Guide gate is configured; `feePaise`/`deadlineMinutes` are `null` and `gates` is empty (B1). |
| `POST` | `/api/v2/customer/orders/:id/urgent` | bearer (`order.read.own`) | `{ orderVersion, reason? }` → `202 { success: true }` when accepted. Checks in order: ownership (`404 NOT_FOUND`) → version (`409 VERSION_CONFLICT`) → zone flag (`403 FLAG_DISABLED`). The emergency capability is release-blocked by the outstanding legal review (B7), so this refuses today. |

### Realtime (order room)

After a committed change the server emits to the `order:<id>` room on the `/customer` namespace:
`v2:order.updated`, `v2:order.state_changed` and `v2:payment.updated`. The envelope is
`{ event, seq, ts, orderId?, data }` where `seq` is the order's `version` (monotonic per guarded
write). A socket may join `order:<id>` only when the requester owns that order; REST remains
authoritative and a sequence gap triggers `refetch_and_poll`. Emissions are best-effort — a transport
failure is logged, never propagated.

### Not yet available

The rider→customer `v2:delivery.location` event is defined in the transport contract but has no
producer until the Rider portal exists. Express and emergency stay refused until the Guide gates
(B1) and the legal review (B7) are resolved.

---

## 16. API v2 — Consumer Saved Templates and DDI (`/api/v2/customer`) *(V2 Consumer Phase 6)*

Saved medicine templates (a curated reorder basket) and the pairwise DDI check. Shapes are the
frozen ones from [`shared/src/v2/templates.ts`](../shared/src/v2/templates.ts) and
[`shared/src/v2/ddi.ts`](../shared/src/v2/ddi.ts) (extending the Phase 2 freeze in
[`shared/src/v2/commerce.ts`](../shared/src/v2/commerce.ts)) and
[`docs/v2/ROUTE-MAP.md`](./v2/ROUTE-MAP.md) §4.1. Every read/write is owner-scoped and gated by
`cart.validate`; the saved-template surface is zone-flag gated and an unavailable DDI verdict is
reported honestly rather than as an all-clear.

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/api/v2/customer/templates` | bearer (`cart.validate`) | `{ data: MedicineTemplateDto[] }`, newest first. Owner-scoped by construction. |
| `POST` | `/api/v2/customer/templates` | bearer (`cart.validate`) | `{ name, items[], regularMedicineConsent? }` → `201` `MedicineTemplateDto`. `items` is bounded by `TEMPLATE_SAFETY_CAP` (20); a `regularMedicine` line without consent is `400 VALIDATION_ERROR`. Requires a default address pin code whose zone has `FLAG_TEMPLATES` on, else `403 FLAG_DISABLED`. |
| `GET` | `/api/v2/customer/templates/:id` | bearer (`cart.validate`) | `MedicineTemplateDto`. Another customer's id → `404 NOT_FOUND`. |
| `PATCH` | `/api/v2/customer/templates/:id` | bearer (`cart.validate`) | Partial `{ name?, items?, regularMedicineConsent? }` → `MedicineTemplateDto`. An empty object is `400 VALIDATION_ERROR`; consent is re-checked against the resolved item set. Untouched fields are preserved. |
| `DELETE` | `/api/v2/customer/templates/:id` | bearer (`cart.validate`) | `{ success: true }`. A foreign/nonexistent id → `404 NOT_FOUND`. |
| `POST` | `/api/v2/customer/ddi/check` | bearer (`cart.validate`) | `{ medicineIds[] }` (2..50) → `DdiCheckResponseDto` `{ severity, message, findings[], requiresPharmacistVerification, datasetVersion, licensed }`. Severity is normalised to `SEVERE`/`MODERATE`/`MINOR`/`UNKNOWN`/`NONE`. |

### Templates are a suggestion, not a saved order

A stored item carries no price, stock or approval forward. Applying a template means the client
calls `GET /templates/:id`, then `POST /cart/validate`, then `POST /orders` — the normal cart path —
so prices, stock, slots and prescriptions are always revalidated (`TEMPLATE_REVALIDATION_RULES`,
`TEMPLATE_APPLY_FLOW`). Template contents never reach the logs: they are written to the log line as
`[redacted]`.

### DDI honesty

- **Absent coverage is `UNKNOWN`, never `NONE`.** With no dataset bound (B2) every id is uncovered,
  so the result is `UNKNOWN` with `requiresPharmacistVerification: true`. There is no all-clear
  path that has not been earned by coverage.
- The copy is per-severity and fixed (`DDI_COPY`); it never says "safe" (`DDI_FORBIDDEN_WORDS`).
- Results are cached per `datasetVersion::sortedUniqueIds`, so a dataset release invalidates every
  cached verdict.
- The cart (`POST /cart/validate`) publishes only the reduced `ddi: { severity, message,
  requiresPharmacistVerification }`; `findings` and `datasetVersion` stay server-side.

### Not yet available

`FLAG_TEMPLATES` stays OFF until the Guide defines the template limits and regular-medicine consent
copy (B1), so the saved-template surface refuses with `403 FLAG_DISABLED` today. There is no
licensed DDI dataset (B2), so only fixtures can be bound and the p95 evidence is fixture-only.
`GUIDE_TEMPLATE_LIMIT_SOURCE` stays `UNRESOLVED`.

---

## 17. API v2 — Consumer Reminders, Consent and Devices (`/api/v2/customer`) *(V2 Consumer Phase 7)*

Owned medicine reminders, the consent records that authorise their delivery channels, and push
device-token registration. Shapes are the frozen ones from
[`shared/src/v2/reminder.ts`](../shared/src/v2/reminder.ts) and
[`docs/v2/ROUTE-MAP.md`](./v2/ROUTE-MAP.md) §4.1. Every read and write is owner-scoped and gated by
`profile.manage.own` (the frozen capability matrix has no reminder/consent/device capability — each
endpoint manages only the caller's own settings). The reminder surface is further gated by the zone
flag `FLAG_REMINDERS`, which is release-blocked (B8), so it refuses with `403 FLAG_DISABLED` today.

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/api/v2/customer/reminders` | bearer (`profile.manage.own`) | `{ data: ReminderDto[] }`, newest first. Owner-scoped by construction; resolves the zone from the default-address pin code, else `403 FLAG_DISABLED`. |
| `POST` | `/api/v2/customer/reminders` | bearer (`profile.manage.own`) | `{ medicineId, label, schedule, refillReminderEnabled?, consentId }` → `201` `ReminderDto`. Requires a **granted reminder-channel consent the caller owns** (an unowned / revoked / unrelated-purpose consent is `400 VALIDATION_ERROR`, a foreign consent id `404 NOT_FOUND`). `schedule` is daily / weekday / every-N-days, up to six IST times, with `startDate`/optional `endDate`; `nextFireAt` is precomputed. Bounded by `REMINDER_USER_SAFETY_CAP` (50). |
| `GET` | `/api/v2/customer/reminders/:id` | bearer (`profile.manage.own`) | `ReminderDto`. Another customer's id → `404 NOT_FOUND`; a non-ObjectId id → `404 NOT_FOUND`. |
| `PATCH` | `/api/v2/customer/reminders/:id` | bearer (`profile.manage.own`) | Partial `{ label?, schedule?, refillReminderEnabled?, paused? }` → `ReminderDto`. An empty object → `400 VALIDATION_ERROR`. Pausing clears `nextFireAt`; resuming or rescheduling recomputes it; untouched fields are preserved. |
| `DELETE` | `/api/v2/customer/reminders/:id` | bearer (`profile.manage.own`) | `{ success: true }`. A foreign/nonexistent id → `404 NOT_FOUND`. |
| `GET` | `/api/v2/customer/consents` | bearer (`profile.manage.own`) | `{ data: ConsentRecord[] }`, sorted by purpose. One row per `(customer, purpose)`. |
| `POST` | `/api/v2/customer/consents` | bearer (`profile.manage.own`) | `{ purpose, granted, consentTextVersion }` → `200` `ConsentRecord`. An **upsert** keyed by `(customer, purpose)`: granting stamps `grantedAt` and clears `revokedAt`; revoking stamps `revokedAt` and keeps `grantedAt`. An unknown purpose → `400 VALIDATION_ERROR`. |
| `POST` | `/api/v2/customer/devices` | bearer (`profile.manage.own`) | `{ token (≥10 chars), platform: web\|android\|ios }` → `201 { success: true, device }`. Upserts by the unique `token`, reassigning the owner to the caller and refreshing `lastSeenAt` — re-registering the same token is not an error. |

### Delivery semantics

- **Idempotent by construction.** A fire is claimed by inserting a `V2ReminderEvent` for
  `(reminderId, fireAt)` (the durable form of `reminderFireKey`) *before* any send. A duplicate-key
  error drops the duplicate, so a worker restart or a retry never sends twice.
- **Stale doses are dropped.** A dose older than `REMINDER_STALE_DROP_MINUTES` (15) is
  `SKIPPED_STALE`, never delivered late.
- **Quiet hours apply to refills only.** A `refillReminderEnabled` reminder inside the wrapping IST
  window (`21:00`→`08:00`) is `SKIPPED_QUIET_HOURS`; a plain dose keeps its own time.
- **Consent, then a live target, then the fallback order.** The server resolves consented channels
  from granted reminder purposes, then walks `REMINDER_CHANNEL_FALLBACK_ORDER`
  (`push`→`whatsapp`→`sms`), skipping any consented channel with no live target. Nothing deliverable
  is an honest `SKIPPED_OPT_OUT` with the reason `no_consented_channel` or `no_delivery_target` —
  never a send.
- **Revoking a channel consent is the opt-out.** There is no separate unsubscribe flag.
- **A sweeper picks fires up within a minute.** `startReminderSweeper()` runs every
  `REMINDER_SCHEDULING_TARGET_SECONDS` (60), selects unpaused reminders whose `nextFireAt` has
  arrived, claims then advances each, and retires device tokens unseen within
  `DEVICE_TOKEN_STALE_DAYS` (90) on the same tick.
- **Nothing identifying is logged.** The label, medicine id, recipient phone and device token never
  reach a log line.

### Not yet available

`FLAG_REMINDERS` stays OFF until the FCM/WhatsApp/DLT provider approvals and the consent text are
settled (B8), so in production the surface refuses with `403 FLAG_DISABLED`. The
`NotificationProvider` is unbound, so no message is actually delivered, the approved message copy is
`UNRESOLVED` (only the discreet default is published), and the per-account reminder cap
(`REMINDER_USER_SAFETY_CAP`) is a defensive ceiling rather than a Guide figure
(`REMINDER_USER_CAP_SOURCE = "UNRESOLVED"`). The PWA shell (`manifest.webmanifest`, `sw.js`) is
installable but deliberately has **no** push handler, because web push depends on FCM approval.

## V2 pharmacist portal

See [Pharmacist API](pharmacist/API.md) for public onboarding, scoped operational commands and private-admin credential/evidence handoff. Host-mapped `/api/v2/pharmacist` now validates persisted sessions; Phase-2 echo behavior is retired for this portal.
