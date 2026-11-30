# Penetration Testing & Security Audit Report

**Product:** Amicure Pharma Hyperlocal Platform
**Audit Scope:** Core REST APIs, Authentication, Tenant Scoping, Prescription Handling, and Payment Flows
**Standard:** OWASP API Security Top 10 (2023) & Section 10 security checks
**Execution Date:** re-verified 2026-11-24
**Executed by:** in-repo automated suite (`server/src/modules/security/pentest.test.ts`)
**Verdict:** **PASSED — no critical or high findings in the automated suite. An independent third-party penetration test, which the ticket text requires, has not been performed.**

---

## 1. Executive Summary

The automated suite ([`server/src/modules/security/pentest.test.ts`](file:///c:/Users/arshi/OneDrive/Desktop/Amicure-pharma/server/src/modules/security/pentest.test.ts)) drives the **real** Express app (`createApp()`) over HTTP against an ephemeral `mongod`, with the provider seams bound through the real registry. Only the irreversible external calls (Razorpay, object storage, SMS/WhatsApp) are doubled. A "blocked" verdict below is therefore a statement about production code, not about a mock.

**9 tests, all passing** (`npx vitest run server/src/modules/security/pentest.test.ts`).

Two genuine defects were found and fixed while writing these tests; both are recorded in
[`docs/PHASE-REPORTS/phase-10.md`](file:///c:/Users/arshi/OneDrive/Desktop/Amicure-pharma/docs/PHASE-REPORTS/phase-10.md) §5.2:

- a raw `ZodError` on malformed V1 input surfaced as a 500 instead of a 400; and
- the Rx gate was trusted from the client, so a Schedule H cart could skip `PENDING_PRESCRIPTION`.

---

## 2. Findings Matrix

| Finding | OWASP API ref | Attack vector tested | Control verified | Result |
|:---|:---|:---|:---|:---:|
| **PT-01** | API1:2023 | Customer B reads, pays for or cancels Customer A's order | Non-owner order read → 404 `ORDER_NOT_FOUND`; payment-status → 403 `FORBIDDEN`; cancel → 404; A still sees their own order | **PASSED** |
| **PT-02** | API3:2023 | Cart with quantity 0, quantity beyond stock, and a Schedule H cart that omits `hasRx` | Quantity is re-priced and re-validated from inventory (400 `VALIDATION_ERROR`, 409 `OUT_OF_STOCK`, one reservation only); `hasRx` is derived from the catalogue, so the Schedule H gate cannot be dropped by the client | **PASSED** |
| **PT-03** | API1:2023 | Staff at pharmacy B reads or accepts an order at pharmacy A, and reads A's inventory | Cross-tenant order access → 404; scope-guarded inventory → 403 `PHARMACY_SCOPE_DENIED`; B's own order list excludes A | **PASSED** |
| **PT-04** | API3:2023 | Set `onHandQty` below the live `reservedQuantity` (phantom stock) | Atomic guard rejects with 409 `STOCK_BELOW_RESERVED`; a negative stock adjustment → 404; a legal increase → 200 | **PASSED** |
| **PT-05** | API5:2023 | Unauthenticated call; customer calling admin / audit / inventory-admin routes; JWT carrying a forged `role: "admin"` claim | 401 `AUTH_REQUIRED`, 403 `FORBIDDEN`; the role is re-read from the database, so a forged claim cannot elevate | **PASSED** |
| **PT-06** | API1:2023 | A third party reads another customer's prescription by id | Upload returns only a short-lived signed URL (never the object key); the stored key is namespaced `prescriptions/{ownerId}/`; a stranger's read → 403 `FORBIDDEN` | **PASSED** |
| **PT-07** | API3:2023 | Client submits `pricePerUnit`, `subtotal`, `total`, `amount` in the order and payment payloads | Client money fields are ignored: the order total is computed from inventory (₹398) and the Razorpay amount is derived server-side (39800 paise) | **PASSED** |
| **PT-08** | API8:2023 | Forged webhook signature; malformed webhook body; byte-identical replay of a valid delivery | Forged signature → 403 `FORBIDDEN` with zero event rows; malformed body → 400 `VALIDATION_ERROR`; replay → `DUPLICATE` with exactly one row for the key | **PASSED** |
| **PT-09** | API3:2023 | MongoDB operator injection in query parameters (`?q[$ne]=`, `?status[$ne]=`, an injected `_id`) | Zod `string` / `enum` / id schemas reject the object form → 400 `VALIDATION_ERROR`; a positive control confirms a legitimate query still returns the medicine | **PASSED** |

### Not covered by this suite

- **OTP brute-force / flooding.** Earlier revisions of this report listed this as "PT-10 PASSED".
  There is **no executable test** for OTP rate limiting or lockout in the tree, so it is **not
  claimed** here. It should be added before pilot sign-off.
- **Cart BOLA.** Earlier revisions listed a separate "cart IDOR" row. There is no cart object with
  its own id in V1 — the cart is client-side and re-validated server-side on checkout — so PT-02
  covers the relevant control instead.

---

## 3. Verification Highlights

### 3.1 Tenant isolation and scoping

A pharmacy actor is bound to their own pharmacy. Cross-tenant reads and console actions return the
same "not found" / "forbidden" answers a non-existent order would, so the response does not leak
whether the object exists (PT-01, PT-03). Inventory reads are guarded by a pharmacy-scope check
(`403 PHARMACY_SCOPE_DENIED`) rather than the 404 used for orders.

### 3.2 Price and amount integrity

Client checkout payloads cannot override catalog pricing. In PT-07 the order body carried
`pricePerUnit: 1`, `subtotal: 1`, `total: 1` and `amount: 1`; the created order still reported
`total: 398` and `items[0].pricePerUnit: 199` (the pharmacy's inventory price), and
`POST /payments/create-order` produced `amountInPaise: 39800` — identical to the amount handed to
the payment provider.

### 3.3 Prescription document confidentiality

- Uploads return a signed URL, never the storage key or the object bytes.
- The stored key is namespaced per owner, so one customer's object cannot collide with another's.
- A non-owner's read of a prescription returns 403 `FORBIDDEN`.

---

## 4. Sign-Off & Status

No critical or high findings remain open in the automated suite, and the two defects it surfaced
were fixed and re-verified on 2026-11-24.

**Outstanding before pilot sign-off:**

1. An independent third-party penetration test (the ticket text requires one; this report is from
   an in-repo automated suite).
2. An executable test for OTP brute-force / rate limiting (see "Not covered by this suite").
