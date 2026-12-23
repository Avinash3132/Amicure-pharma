# V2 Delivery Partner — Phase 2 Report

**Phase:** PHASE 2 — Rider Availability, Dispatch and Atomic Delivery Offers  
**Ticket prefix:** `V2-R-02-NN`  
**Status:** PARTIAL (Backend availability, atomic offer claim, and Rider UI duty switch + offer card implemented and typechecked; 200-rider concurrency load test and Socket.IO `/rider` namespace integration pending)

---

## 1. Completed Tickets & Features

- **V2-R-02-01 (Rider Availability Management):**
  - Added `V2RiderAvailability` model and `setRiderAvailability()` in `server/src/modules/v2/rider/dispatch.service.ts`.
  - Enforces `status === "approved"` and `consentLocation === true` before going online.
  - Added `PATCH /api/v2/rider/availability` in `server/src/modules/v2/rider/routes.ts`.
- **V2-R-02-02 (Atomic Delivery Offers & Claim):**
  - Added `V2DeliveryOffer` model with 45-second expiry (`OFFER_WINDOW_SECONDS = 45`).
  - Implemented `getCurrentOffer()`, `acceptDeliveryOffer()` (atomic `findOneAndUpdate` on `V2DeliveryOffer` + atomic `activeDeliveryId: null` guard on `V2RiderAvailability` with rollback on conflict), and `rejectDeliveryOffer()`.
  - Added `GET /api/v2/rider/offers/current`, `POST /api/v2/rider/offers/:offerId/accept`, and `POST /api/v2/rider/offers/:offerId/reject`.
- **V2-R-02-03 (Rider UI Duty Switch & Offer Card):**
  - Updated `apps/rider/src/pages/DashboardPage.tsx` (and synced to `Amicure-Pharma Delivery`) with the tokenized Online/Offline duty switch and 45-second Delivery Offer card (`Accept Offer` / `Reject` buttons, `min-h-[48px]`, `Express 2-Hr` badge, `₹ tabular-nums` COD display).

---

## 2. Verification Commands & Results

| Command | Result |
| --- | --- |
| `npm run typecheck:server` | Passed (0 errors) |
| `npx tsc --project apps/rider/tsconfig.json --noEmit` | Passed (0 errors) |

---

## 3. Remaining Dependencies & Next Steps

- **200-Rider Concurrency Test & Socket.IO `/rider` Namespace:** Pending MongoDB/Redis staging environment.
- **Next Step:** Awaiting explicit approval: **`Approved: proceed to Delivery Partner Phase 3`**.
