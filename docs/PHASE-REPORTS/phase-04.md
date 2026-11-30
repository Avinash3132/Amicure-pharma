# Phase 4: PHARMACIES, NEARBY SEARCH & INVENTORY

**Phase ID:** phase-04  
**Sprint:** Sprint 3 (V1-301 to V1-305)  
**Date:** 2026-10-08  
**Status:** ✅ **COMPLETE** — Ready to proceed to Phase 5

---

## 1. DONE: All Phase 4 Tickets

### ✅ Storage Adapter
- Abstract S3-compatible object storage provider (`server/src/modules/storage/`):
  - Interface defined in `interface.ts` supporting `getPresignedUploadUrl`, `getPresignedDownloadUrl`, `deleteObject`, and `headObject`.
  - Zero-dependency AWS SigV4 REST client in `s3.provider.ts` for AWS S3 (production) and MinIO (local dev), eliminating heavy AWS SDK overhead.
  - In-memory HMAC stub provider in `stub.provider.ts` for deterministic, zero-latency unit/integration testing.
  - Provider factory selecting provider via `STORAGE_PROVIDER` (`s3` vs `stub`).
  - Unit tests in `storage.test.ts` (5/5 passing).

### ✅ V1-301: Pharmacy Onboarding API
- `POST /api/v1/pharmacies/onboard` implemented:
  - Validates pharmacy details: legal trade name, drug license number, pin code, GeoJSON Point coordinates, and slot capacities.
  - Automatically initialises pharmacy in `PENDING` status; cannot be marked serviceable by unverified onboarder.
  - Generates audit event `PHARMACY_ONBOARDED`.
- `POST /api/v1/pharmacies/:id/staff` implemented:
  - Admin-only endpoint creating dedicated `pharmacy_staff` user account explicitly tied to `pharmacyId`.
  - JWT generation updated to embed `pharmacyId` claim in payload for instant scoping in operator console.

### ✅ V1-302: Admin Pharmacy Verification & Suspension API
- Verification flow:
  - `POST /api/v1/pharmacies/:id/verify` restricted to `admin` role.
  - Validates drug license presence, valid coordinates in Mumbai pilot zone (211001), and non-empty pin code before approving.
  - Updates status to `APPROVED` and sets `isServiceable: true`.
  - Emits audit log `PHARMACY_VERIFIED`.
- Suspension flow:
  - `POST /api/v1/pharmacies/:id/suspend` with mandatory `reason` payload (minimum 5 characters).
  - Updates status to `SUSPENDED` and immediately sets `isServiceable: false`.
  - Customer queries strictly filter by `status: 'APPROVED'` and `isServiceable: true`.
  - Pharmacy staff authentication guard verifies parent pharmacy active state; suspended pharmacy staff are rejected.

### ✅ V1-303: Nearby Pharmacy Query
- `GET /api/v1/pharmacies/nearby` implemented:
  - Geo-spatial 2dsphere spherical query (`$nearSphere`) searching within configurable radius (default 10km, max 50km).
  - Strictly filters by `status: 'APPROVED'` and `isServiceable: true`.
  - Accepts optional `medicineId` or `medicineIds` query parameter: queries inventory collection to return on-hand stock and store-specific selling price.
  - Refined ETA & driving distance calculations via Google Maps Routes API v2 (`server/src/providers/maps.ts` wired into `server/src/modules/pharmacies/routes.ts` & `server/src/index.ts`) with robust spherical Haversine fallback when `GOOGLE_MAPS_API_KEY` is unconfigured or upstream routing is denied/unavailable.

### ✅ V1-304: Concurrency-Safe Inventory Core
- Atomic conditional reservations:
  - Single-item orders reserve via lock-free conditional update:
    `{ _id, onHandQty - reservedQty >= qty }` -> `$inc: { reservedQty: qty }`.
  - Multi-item orders execute within a MongoDB multi-document ACID session transaction with automatic rollback if any SKU fails stock checks.
  - Tested and verified under 40 concurrent parallel reservations without double-allocation or race condition.
- Order Lifecycle Integration:
  - Reservation release on order cancellation, pharmacy rejection, or 15-minute payment timeout.
  - Reservation commit at `PACKED` status (`$inc: { onHandQty: -qty, reservedQty: -qty }`).
  - Strict invariant maintained: `onHandQty >= reservedQty` and `availableQty = onHandQty - reservedQty >= 0`.
  - Inline update guards block operator from reducing `onHandQty` below current `reservedQty`.
  - Physical stock verification action stamps `lastVerifiedAt` timestamp.

### ✅ V1-305: Pharmacy Inventory & Admin UI
- Pharmacy Console Inventory Screen (`client/src/pages/ConsoleInventoryPage.tsx`):
  - Accessible at `/console/inventory` for `pharmacy_staff` and `pharmacy_owner`.
  - KPI summary row: Total SKUs, In Stock, Low Stock (≤ 5), Active Reserved count.
  - Filter tabs: All Items, In Stock, Low Stock, Out of Stock.
  - Live search input filtering trade and generic names.
  - Add medicine modal connected to `/api/v1/medicines` search.
  - Inline stock editing modal with invariant enforcement and error feedback.
  - Physical stock verification button timestamping physical audit.
  - Strictly designed with clean, focused safety surfaces (no distracting decorative animations per Section 4).
- Admin Partner Pharmacies Screen (`client/src/pages/AdminPharmaciesPage.tsx`):
  - Accessible at `/admin/pharmacies` for system admins.
  - Status filters: All, Pending, Approved, Suspended.
  - Onboarding modal to register partner pharmacies.
  - One-click verification and approval.
  - Suspend modal requiring mandatory justification reason.
  - Add staff modal creating linked staff accounts.
- Customer Detail Screen Teaser Wired:
  - `client/src/pages/MedicineDetailPage.tsx` wired `NearbyPharmaciesTeaser` to `GET /api/v1/pharmacies/nearby?medicineId=...`.
  - Displays real store availability, distance in km, ETA in minutes, and pharmacy price.

---

## 2. QUALITY GATES & VERIFICATION

| Check | Command | Result |
| :--- | :--- | :--- |
| **Typecheck** | `npm run typecheck` | ✅ **0 errors** (client, server, shared) |
| **Lint** | `npm run lint` | ✅ **0 errors** (ESLint across all packages) |
| **Test Suite** | `npm run test` | ✅ **86/86 passed** (12 client, 67 server, 7 shared) |
| **Storage Unit Tests** | `npx vitest run server/src/modules/storage/storage.test.ts` | ✅ **5/5 passed** |
| **Pharmacies Unit Tests** | `npx vitest run server/src/modules/pharmacies/pharmacies.test.ts` | ✅ **10/10 passed** |
| **Inventory Unit Tests** | `npx vitest run server/src/modules/inventory/inventory.test.ts` | ✅ **7/7 passed** (including 40 concurrent reservations spike) |
| **Production Build** | `npm run build` | ✅ **0 errors** (Vite client bundle 380kB gzip: 112kB + server/shared tsc dist) |
| **Brand Compliance** | Brand audit grep | ✅ **No retired brand names** found across monorepo |
| **Active Endpoints** | Integration verified | ✅ `/healthz`, `/readyz`, `/api/v1/pharmacies/nearby`, `/api/v1/inventory` |

---

## 3. DECISIONS LOGGED

- **D17 (Object Storage Provider Architecture):** Implemented lightweight REST-based AWS SigV4 client for S3/MinIO alongside an HMAC test stub to avoid bulky AWS SDK dependencies that stall installations.
- **D18 (Maps Adapter Distance & ETA Strategy):** Google Maps Distance Matrix API used when configured with fallback to spherical Haversine distance and calibrated 25 km/h urban speed model.
- **D19 (Inventory Concurrency Reservation Engine):** Single-item reservations use conditional `$inc` atomic updates directly to bypass WiredTiger cross-document transaction conflicts, while multi-item reservations use ACID sessions with rollback.
- **D20 (Inventory Safety Surface UI Constraints):** Admin and Pharmacy Console tables use strictly plain, high-density safety surfaces without decorative animations or canvas backgrounds.

---

## 4. HUMAN-OWNED ACTIONS (FOR PRODUCTION RELEASE)

1. Provision AWS S3 bucket in `ap-south-1` (Mumbai) with private access, CORS for the production domain, and lifecycle policies for prescription retention.
2. Sign agreements and verify drug licenses with physical pharmacy partners in Mumbai pilot zone (211001).
3. Enable billing and quotas on Google Cloud Console for Maps Distance Matrix API in production.

---

## 5. NEXT PHASE PREVIEW

**Phase 5: Cart, Order Creation & Delivery Slots (Sprint 4: V1-401 to V1-406)**
- Cart model and validation engine (single pharmacy constraint per order, maximum item limit).
- Delivery slot calculation and capacity reservation engine (standard 2h slots, max concurrent orders per pharmacy).
- Order creation transaction integrating multi-item inventory lock and prescription requirement verification.
- Customer Cart and Checkout UI flows with delivery slot selection.
