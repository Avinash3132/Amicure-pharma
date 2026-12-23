# V2 Delivery Partner — Phase 4 Report

**Phase:** PHASE 4 — COD Cash Collection, Financial Ledger, Failed Delivery and Recovery  
**Ticket prefix:** `V2-R-04-NN`  
**Status:** PARTIAL (Immutable cash ledger, idempotent COD collection, mismatch exception handling, and Rider UI cash history implemented and typechecked; MongoDB/Redis integration tests & cash-cap policy values pending)

---

## 1. Completed Tickets & Features

- **V2-R-04-01 (Immutable Rider Cash Ledger & Idempotent COD Collection):**
  - Added `V2RiderCashLedger` and `V2DeliveryException` in `server/src/modules/v2/rider/ledger.service.ts`.
  - Implemented `recordCodCollection()` with exact authoritative `codAmountPaise` validation, `idempotencyKey` (`cod:<deliveryId>:<riderId>`), and `COD_MISMATCH` exception recording.
  - Implemented `getRiderCashSummary()` computing `cashInHandPaise` from immutable ledger entries.
- **V2-R-04-02 (Failed Delivery & Recovery):**
  - Implemented `reportDeliveryFailure()` (`CUSTOMER_UNAVAILABLE`, `PHARMACY_PICKUP_FAILED`, `DELIVERY_FAILED_AFTER_PICKUP`) without restocking dispensed medicines.
  - Wired `POST /api/v2/rider/deliveries/:deliveryId/cod-collect`, `POST /api/v2/rider/deliveries/:deliveryId/fail`, and `GET /api/v2/rider/cash/summary` in `server/src/modules/v2/rider/routes.ts`.
- **V2-R-04-03 (Rider Cash History UI):**
  - Updated `apps/rider/src/pages/HistoryPage.tsx` (and synced to `Amicure-Pharma Delivery`) to display `cashInHandPaise` (`₹ tabular-nums`) and immutable ledger entries.

---

## 2. Verification Commands & Results

| Command | Result |
| --- | --- |
| `npm run typecheck:server` | Passed (0 errors) |
| `npx tsc --project apps/rider/tsconfig.json --noEmit` | Passed (0 errors) |
| `npx vitest run server/src/modules/v2/routes.test.ts` | Passed (1 file, 9 tests) |

---

## 3. Next Steps

- Awaiting explicit approval: **`Approved: proceed to Delivery Partner Phase 5`**.
