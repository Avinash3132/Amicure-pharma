# Amicure Pharma: PRD V1.0 — Sign-off

**Status:** Draft — awaiting stakeholder sign-off.
**Product lead:** Avinash
**Date:** 2026-10-06

---

## 1. Product identity

| Field              | Value                                                |
| ------------------ | ---------------------------------------------------- |
| Product name       | **Amicure Pharma**                                   |
| Environment prefix | `AMICURE_`                                           |
| Database name      | `amicure_pharma`                                     |
| npm scope          | `@amicure/*`                                         |
| Primary zone       | **[ZONE PLACEHOLDER — to be chosen by stakeholder]** |

---

## 2. MUST list (V1 ship blockers)

Every item below is a V1 MUST. Each maps to a PRD requirement ID (FR-) and a Phase ticket.

### Login & sessions

| ID         | MUST                                                                                                                         | Phase            |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| FR-AUTH-01 | Customer logs in with mobile number + 6-digit OTP; rate-limited per phone and per IP with lockout                            | Phase 2 (V1-104) |
| FR-AUTH-02 | Short-lived JWT access token (in-memory) + refresh token in httpOnly, Secure, SameSite cookie, rotated on use, stored hashed | Phase 2          |
| FR-AUTH-03 | `sessions` collection tracks refresh tokens; TTL index cleans expired entries                                                | Phase 2          |
| FR-AUTH-04 | 401 pauses queue, refreshes once, retries; cart preserved, user returns to prior screen                                      | Phase 2          |
| FR-AUTH-05 | Four roles enforced server-side: customer, pharmacy_staff, pharmacist, admin                                                 | Phase 2          |

### Medicine catalog

| ID        | MUST                                                                           | Phase                |
| --------- | ------------------------------------------------------------------------------ | -------------------- |
| FR-MED-01 | Debounced search over name + generic name; skeletons + empty-state suggestions | Phase 3 (V1-201/203) |
| FR-MED-02 | Detail page: name, composition, pack size, MRP, Rx badge, DDI flag             | Phase 3              |
| FR-MED-03 | Seeded from curated Indian medicine master (top 2,000 SKUs); text index        | Phase 3              |
| FR-MED-04 | Admin: create, update, retire, bulk-import with validation                     | Phase 3 (V1-205)     |

### Pharmacies

| ID        | MUST                                                                                                               | Phase            |
| --------- | ------------------------------------------------------------------------------------------------------------------ | ---------------- |
| FR-PHR-01 | Onboarding: licence number, GeoJSON location, pin code, slot config, documents                                     | Phase 4 (V1-301) |
| FR-PHR-02 | Only APPROVED pharmacies visible or can take orders; suspension requires a reason                                  | Phase 4          |
| FR-PHR-03 | Nearby: APPROVED, serviceable, in-zone, stock-present; ranked by distance then price; Google Maps refines ETA only | Phase 4 (V1-303) |

### Inventory

| ID        | MUST                                                                                                          | Phase            |
| --------- | ------------------------------------------------------------------------------------------------------------- | ---------------- |
| FR-INV-01 | Record: `pharmacyId` + `medicineId` unique; onHand >= reserved                                                | Phase 4 (V1-304) |
| FR-INV-02 | Atomic conditional reserve: one per-item update matching `onHandQty - reservedQty >= qty`, `$inc reservedQty` | Phase 4          |
| FR-INV-03 | Multi-item reserves inside a single transaction                                                               | Phase 4          |
| FR-INV-04 | Commit at PACKED; release on reject, cancel, or timeout                                                       | Phase 4          |
| FR-INV-05 | Staff blocked from editing below reserved; `lastVerifiedAt` visible                                           | Phase 4 (V1-305) |
| FR-INV-06 | Hold expires (default 15 min) via delayed job + sweeper                                                       | Phase 7 (V1-605) |

### Prescriptions

| ID        | MUST                                                                            | Phase            |
| --------- | ------------------------------------------------------------------------------- | ---------------- |
| FR-PRX-01 | Upload image/PDF; browser type + size check; images compressed to ~1600px       | Phase 6 (V1-501) |
| FR-PRX-02 | Private bucket; signed URLs; every view/decision audited                        | Phase 6          |
| FR-PRX-03 | QUEUED record: oldest-first, age badge, "who is reviewing" marker               | Phase 6 (V1-503) |
| FR-PRX-04 | Review: zoomable image, checklist, DDI flags, approve/reject with reason + note | Phase 6 (V1-504) |
| FR-PRX-05 | Order with Rx item cannot leave `PENDING_PRESCRIPTION` without APPROVED review  | Phase 6 (V1-505) |

### Orders

| ID        | MUST                                                                                                                 | Phase                               |
| --------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| FR-ORD-01 | Order creation checks stock, books slot, reserves (non-Rx) or waits for approval (Rx); `Idempotency-Key` per attempt | Phase 5 (V1-403)                    |
| FR-ORD-02 | Status moves only through guarded steps; end states: REJECTED, CANCELLED, EXPIRED                                    | Phase 5                             |
| FR-ORD-03 | Status changes write `statusHistory` + audit entry; version-based optimistic concurrency                             | Phase 5                             |
| FR-ORD-04 | Cancel until packed; releases reservation + refunds if captured                                                      | Phase 5                             |
| FR-ORD-05 | Re-route offer on reject/stock conflict (not a dead end)                                                             | Phase 5 (V1-401) / phase 9 (V1-805) |
| FR-ORD-06 | Order detail: stepper, items, pharmacy, slot, payment status, rejection reason; 10 s polling while active            | Phase 7 (V1-603)                    |
| FR-ORD-07 | One pharmacy per order in V1                                                                                         | Phase 5                             |

### Payments

| ID        | MUST                                                                                                                            | Phase            |
| --------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| FR-PAY-01 | Server creates Razorpay order after stock reserved; browser opens Checkout                                                      | Phase 8 (V1-701) |
| FR-PAY-02 | Webhook is source of truth; signature verified; dedupe by `webhookEvents.eventId`                                               | Phase 8 (V1-702) |
| FR-PAY-03 | Browser shows "Confirming payment", polls; survives page refresh                                                                | Phase 8 (V1-703) |
| FR-PAY-04 | Payment statuses: CREATED, PENDING, CAPTURED, FAILED, REFUNDED, COD_PENDING, COD_COLLECTED; stored separately from order status | Phase 8          |
| FR-PAY-05 | COD = COD_PENDING until pharmacy marks collected                                                                                | Phase 8 (V1-704) |
| FR-PAY-06 | Scheduled reconciliation job compares provider vs. DB; flags mismatches                                                         | Phase 8 (V1-705) |

### Drug interactions

| ID        | MUST                                                                                    | Phase                      |
| --------- | --------------------------------------------------------------------------------------- | -------------------------- |
| FR-DDI-01 | Cart checks every pair among items using curated rules for 2,000 SKUs                   | Phase 5 (via V1-005 spike) |
| FR-DDI-02 | `ddiCovered=false` item → pharmacist verification; never silent                         | Phase 5                    |
| FR-DDI-03 | DDI alerts visible in cart/checkout, no tap; missing data says "pharmacist will verify" | Phase 5                    |

### Delivery slots

| ID        | MUST                                                                        | Phase                |
| --------- | --------------------------------------------------------------------------- | -------------------- |
| FR-DLV-01 | 2-hour only while pharmacy open + has capacity; scheduled from `slotConfig` | Phase 5 (V1-403/404) |
| FR-DLV-02 | Atomic capacity counters; full windows disabled with a reason               | Phase 5              |

### Notifications

| ID        | MUST                                                   | Phase            |
| --------- | ------------------------------------------------------ | ---------------- |
| FR-NTF-01 | Events → queue; retries with backoff                   | Phase 7 (V1-604) |
| FR-NTF-02 | Every send logged: channel, template, status, attempts | Phase 7          |

### Admin

| ID        | MUST                                                                    | Phase            |
| --------- | ----------------------------------------------------------------------- | ---------------- |
| FR-ADM-01 | Pharmacy list/detail; verify/suspend with reason                        | Phase 4 (V1-302) |
| FR-ADM-02 | Medicine CRUD with Rx + DDI flags; bulk import validates first          | Phase 3/8        |
| FR-ADM-03 | Order list with exception filters: payment mismatch, stuck, rejected Rx | Phase 9 (V1-801) |
| FR-ADM-04 | Append-only audit log for pharmacist, admin, system actions             | Phase 9 (V1-802) |

### Non-functional MUSTs

| ID     | MUST                                                                                                                               |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| NFR-01 | `/healthz` and `/readyz` monitored; background jobs keep request paths fast                                                        |
| NFR-02 | Entry bundle under 200 KB gzipped; LCP under 2.5 s on mid-range phone 4G                                                           |
| NFR-03 | WCAG 2.2 AA: focus rings, 44 px touch targets, labelled fields, aria-live, reduced-motion                                          |
| NFR-04 | Responsive: 640/768/1024; customer 360 px first                                                                                    |
| NFR-05 | Multi-document transactions on replica set; order `version` field for optimistic concurrency                                       |
| NFR-06 | Append-only audit for pharmacist, admin, system actions; prescription file access logged                                           |
| NFR-07 | English only in V1; strings in constants                                                                                           |
| NFR-08 | Unit + integration per module; concurrency tests; webhook replay; golden-path E2E (phone + desktop, both themes); axe checks in CI |

---

## 3. Out-of-scope list (deferred — never built in V1)

- AI chatbot / RAG
- Prescription OCR
- Voice input / text-to-speech
- Video consultations
- Emergency SOS
- Smart reminders
- Medicine donation
- Health records / ABDM
- Blockchain
- Real-time Socket.IO (V1 uses polling)
- Barcode scanning
- Price comparison beyond nearest 3 prices
- Orders split across pharmacies
- Multiple UI languages
- All V2–V4 roadmap features
- The FastAPI AI service (explicitly excluded)
- Health record / ABDM linking

---

## 4. Zone choice

**Pilot zone:** 211001
(single pin-code cluster for all nearby / delivery logic)

---

## 5. Sign-off

By signing below, stakeholders confirm they have read and agree to this PRD, the out-of-scope list, and the zone above.

| Name    | Role               | Signature | Date        |
| ------- | ------------------ | --------- | ----------- |
| Avinash | Product Lead       | Avinash   | 06-Oct-2026 |
| Arshil  | Engineering Lead   | Arshil    | 06-Oct-2026 |
| Avinash | Legal / Compliance | Avinash   | 06-Oct-2026 |
| Arshil  | Pharmacy Partner   | Arshil    | 06-Oct-2026 |

## 6. Provider Keys (Reference)

**Google Maps API Key:** `AIzaSyDERvRmmAcopqXvds9lDvGjYSniYr6AzPo`  
**OTP Provider:** (to be chosen — see guidance below)  
**SMS/WhatsApp Provider:** (to be chosen — see guidance below)  
**Storage Provider:** (to be chosen — see guidance below)  
**Razorpay Keys:** (to be provided before Phase 8)

---

**Status:** **SIGNED** — Phase 2 will not begin until this is signed and the zone is chosen.
