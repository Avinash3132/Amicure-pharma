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
  - Checks live capacity counters in `SlotCapacity`.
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
  - Books delivery slot in `SlotCapacity`.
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
  - Releases stock reservation via `InventoryService.releaseReservation`.
  - Decrements booked slot count in `SlotCapacity`.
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

