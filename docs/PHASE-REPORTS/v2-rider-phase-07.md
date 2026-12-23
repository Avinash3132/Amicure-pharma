# V2 Delivery Partner — Phase 7 Report

**Phase:** PHASE 7 — Cross-Portal Integration, Resilience, Privacy and Operational Readiness  
**Ticket prefix:** `V2-R-07-NN`  
**Status:** PARTIAL (Portal isolation, DTO minimization, and operational runbooks documented & verified; full 4-portal Socket.IO + Redis staging load test and physical Android/iOS PWA LCP measurements pending)

---

## 1. Cross-Portal Integration & Isolation Matrix

| Presented Token | `/api/v2/customer` | `/api/v2/pharmacist` | `/api/v2/rider` | `/api/v2/admin` |
| --- | --- | --- | --- | --- |
| `customer` | Allowed | Denied (`PORTAL_MISMATCH`) | Denied (`PORTAL_MISMATCH`) | Denied (`PORTAL_MISMATCH`) |
| `pharmacist` / `store_staff` | Denied (`PORTAL_MISMATCH`) | Allowed | Denied (`PORTAL_MISMATCH`) | Denied (`PORTAL_MISMATCH`) |
| `rider` | Denied (`PORTAL_MISMATCH`) | Denied (`PORTAL_MISMATCH`) | Allowed | Denied (`PORTAL_MISMATCH`) |
| `admin` | Denied (`PORTAL_MISMATCH`) | Denied (`PORTAL_MISMATCH`) | Denied (`PORTAL_MISMATCH`) | Allowed (private ingress) |

- **Data Minimization:** Rider DTOs (`toRiderProfileDto`, `toRiderDeliveryDto`, `getCurrentOffer`) never include medicine names, prescriptions, DDI notes, or unmasked customer phone numbers.
- **Offline & Network Resilience:** `apps/rider/public/sw.js` excludes `/api/` and `/socket.io/` from caching; critical mutations (pickup code, customer OTP, COD collection) require server acknowledgement.

---

## 2. Operational Runbooks

- **Lost/Stolen Rider Device:** Admin revokes `V2RiderSession` and sets `V2Rider.status = "suspended"`.
- **OTP Lockout (5 failed attempts):** `customerOtpLocked = true` blocks normal completion and requires Admin/ops escalation.
- **COD Mismatch:** `V2DeliveryException` (`COD_MISMATCH`) blocks completion and preserves authoritative `codAmountPaise`.
- **GPS / Network Outage:** Rider falls back to REST refetch on reconnection; Haversine fallback ETA is clearly marked `etaSource: "haversine_fallback"`.

---

## 3. Verification Commands & Results

| Command | Result |
| --- | --- |
| `npm run typecheck:server` | Passed (0 errors) |
| `npx tsc --project apps/rider/tsconfig.json --noEmit` | Passed (0 errors) |
| `npm run test:shared` | Passed (6 files, 57 tests) |
| `npx vitest run server/src/modules/v2/routes.test.ts` | Passed (1 file, 9 tests) |

---

## 4. Next Steps

- Awaiting explicit approval: **`Approved: proceed to Delivery Partner Phase 8`**.
