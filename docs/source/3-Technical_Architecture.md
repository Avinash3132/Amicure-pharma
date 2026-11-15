# Amicure Pharma: Technical Architecture Document

Hard V1 (pilot-ready) | Draft v0.1 | 2 October 2026 | Sources: Tech Stack & Workflow PDF, V1 Agile Build Guide PDF

[Scope](#scope)[Decisions](#decisions)[System](#context)[Stack](#stack)[Modules](#modules)[Data](#data)[Flows](#flows)[API](#api)[Security](#security)[Operations](#ops)[Open items](#open)

## 1. Purpose and scope

This document defines how Amicure Pharma Hard V1 is built: one pin-code cluster, mobile OTP login, medicine search, nearby verified pharmacies, cart and order, Razorpay and COD, pharmacy dashboard, admin panel, prescription upload with manual pharmacist review, 2-hour and scheduled delivery, and a drug-interaction (DDI) check for the top 2,000 SKUs.

**Deferred (not designed here):** AI chatbot/RAG, OCR, voice, video, emergency SOS, donation, health records, blockchain, Socket.IO, and the FastAPI AI service. Where a choice below is my recommendation rather than something from your two PDFs, it is marked *(proposed)*.

## 2. Architecture decisions

| ID | Decision | Reason |
| --- | --- | --- |
| AD1 | Modular monolith: one Express + TypeScript deployable, strict module boundaries. BullMQ workers run from the same codebase. | Matches the source plan; split services only with a clear technical reason. |
| AD2 | Order status uses polling. No Socket.IO in V1. | V1 guide defers Socket.IO. |
| AD3 | Payment state and order state are separate records with separate lifecycles. | Definition of Done item 6. |
| AD4 | Prescription rule is enforced on the server: an order with an Rx item cannot leave `PENDING_PRESCRIPTION` without an approved review. | "Never auto-dispense from raw input." |
| AD5 | Inventory is `onHandQty` + `reservedQty`, changed only through atomic conditional updates. | Prevents overselling under concurrent orders. |
| AD6 | Notifications, reservation expiry and payment reconciliation run as BullMQ jobs. | Async SMS/WhatsApp (H13); keeps request paths fast. |
| AD7 | Prescription files live in a private bucket and are served by short-lived signed URLs *(proposed: S3, Mumbai region)*. | Protected file access (H15). |
| AD8 | Missing DDI data routes the order to pharmacist verification. It never passes silently. | H9. |
| AD9 | One pharmacy per order in V1. | Hard V1 flow selects one medicine and pharmacy; multi-pharmacy fulfilment is later. |

## 3. System context

```mermaid
flowchart TB
  SPA["React + Vite SPA: customer, pharmacy, pharmacist, admin"] -->|REST + JWT| API["Express + TypeScript API"]
  API --> DB[("MongoDB Atlas")]
  API --> RD[("Redis")]
  RD --> W["BullMQ workers"]
  W --> DB
  API --> FS["Private file storage"]
  API --> RZP["Razorpay"]
  RZP -->|webhooks| API
  API --> MAPS["Google Maps Platform"]
  API --> OTP["OTP provider"]
  W --> MSG["SMS / WhatsApp provider"]
```

## 4. Technology stack (V1)

| Layer | Choice | Notes |
| --- | --- | --- |
| Frontend | React + Vite + TypeScript, Tailwind CSS, shadcn/ui, Zustand, TanStack Query | See the Frontend Specification. |
| API | Node.js + Express + TypeScript | REST, versioned under `/api/v1`. |
| Validation | Zod *(proposed)* | Shared request schemas; rejects bad input at the edge. |
| Database | MongoDB Atlas (replica set) | Replica set gives multi-document transactions. |
| Cache / jobs | Redis + BullMQ | Queues, rate-limit store, delayed jobs. |
| Auth | Mobile OTP, JWT access + refresh, RBAC | Real OTP provider replaces the Easy V1 stub. |
| Payments | Razorpay + COD | Server-side order creation, webhook verification. |
| Maps | Google Maps Platform | Geocoding and ETA; nearby search uses MongoDB geo queries first. |
| Files | Private S3 bucket *(proposed)* | Cloudinary was the alternative in your stack PDF. |
| Observability | pino logs, Sentry, health endpoints *(proposed)* | Request IDs on every log line. |
| Testing | Vitest, Supertest, Playwright | Unit, integration, golden-path E2E; load tool to be chosen. |

## 5. Backend modules

```
server/src/
  modules/ auth users medicines pharmacies inventory prescriptions
           ddi orders payments delivery notifications admin audit
  middleware/ (auth, rbac, rateLimit, validate, errorHandler)
  jobs/ (queues, workers)   config/   utils/
```

| Module | Responsibility | Key rules |
| --- | --- | --- |
| auth | OTP request/verify, token issue/refresh, sessions | Rate-limited; refresh tokens rotate. |
| medicines | Catalog, search, Rx flag, DDI coverage flag | Curated Indian medicine master. |
| pharmacies | Onboarding, verification, location, serviceability | Only `APPROVED` pharmacies can take orders. |
| inventory | Stock, reservations, last-verified time | Atomic reserve, commit, release. |
| prescriptions | Upload, review queue, approve/reject | Reviewer must hold the pharmacist role. |
| ddi | Pairwise interaction lookup | Unknown medicine means verify, not pass. |
| orders | Creation, state machine, status history | Transitions only through the guard table in section 7.1. |
| payments | Razorpay orders, webhooks, COD, reconciliation | Idempotent webhook handling. |
| delivery | 2-hour and scheduled slots, capacity | Slot booked at order creation. |
| notifications | Template + channel dispatch via queue | Retries with backoff; every send is logged. |
| admin / audit | Partner verification, catalog/order control; append-only audit log | Every pharmacist, admin and system action is logged. |

## 6. Data model

| Collection | Key fields | Indexes / constraints |
| --- | --- | --- |
| users | phone, role, name, addresses\[\], status, pharmacyId (staff) | unique phone |
| sessions | userId, refreshTokenHash, expiresAt, revokedAt | TTL on expiresAt |
| medicines | name, genericName, composition\[\], manufacturer, packSize, mrp, rxRequired, ddiCovered | text index; rxRequired |
| pharmacies | name, licenceNo, location (GeoJSON), pinCode, status, serviceable, verifiedAt, slotConfig | 2dsphere; status |
| inventory | pharmacyId, medicineId, onHandQty, reservedQty, price, lastVerifiedAt, updatedBy | unique (pharmacyId, medicineId); onHandQty ≥ reservedQty |
| reservations | orderId, pharmacyId, items\[\], status (HELD, COMMITTED, RELEASED), expiresAt | orderId; expiresAt |
| prescriptions | customerId, fileKey, status, reviewerId, reviewedAt, reason, approvedItems\[\] | status + createdAt (queue) |
| orders | customerId, pharmacyId, items\[\], totals, address, slot, status, statusHistory\[\], prescriptionId, paymentId, version | customerId; pharmacyId + status |
| payments | orderId, method, status, razorpayOrderId, razorpayPaymentId, amount, events\[\] | unique orderId |
| webhookEvents | eventId, type, receivedAt, processedAt | unique eventId |
| ddiRules | medicineA, medicineB, severity, source, note | unique ordered pair |
| slotCapacity | pharmacyId, date, window, capacity, booked | unique (pharmacyId, date, window) |
| auditLogs, notificationLogs | actor, role, action, entity, ts / channel, template, status, attempts | entity + ts |

## 7. Key flows

### 7.1 Order lifecycle

```mermaid
stateDiagram-v2
  [*] --> PENDING_PRESCRIPTION: Rx item in cart
  [*] --> PENDING_PAYMENT: online, no Rx
  [*] --> PLACED: COD, no Rx
  PENDING_PRESCRIPTION --> PENDING_PAYMENT: approved, online
  PENDING_PRESCRIPTION --> PLACED: approved, COD
  PENDING_PRESCRIPTION --> REJECTED: pharmacist rejects
  PENDING_PAYMENT --> PLACED: payment captured
  PENDING_PAYMENT --> EXPIRED: hold timeout
  PLACED --> ACCEPTED
  PLACED --> REJECTED: pharmacy rejects
  ACCEPTED --> PACKED
  PACKED --> OUT_FOR_DELIVERY
  OUT_FOR_DELIVERY --> DELIVERED
  PLACED --> CANCELLED
  ACCEPTED --> CANCELLED
  DELIVERED --> [*]
```

| Transition | Actor | Guard |
| --- | --- | --- |
| Prescription approved | Pharmacist | Review status APPROVED; items covered; stock reserved |
| PENDING_PAYMENT to PLACED | System (webhook) | Signature verified; payment CAPTURED |
| PLACED to ACCEPTED | Pharmacy staff | Own pharmacy only; reservation still held |
| Any to REJECTED | Pharmacy staff / pharmacist | Reason required; release reservation; offer re-route |
| ACCEPTED to PACKED | Pharmacy staff | Commit stock: decrement onHandQty and reservedQty |
| PACKED to OUT_FOR_DELIVERY | Pharmacy staff | Slot valid |
| OUT_FOR_DELIVERY to DELIVERED | Pharmacy staff | COD marked collected when applicable |
| Any to CANCELLED | Customer (before PACKED) / admin | Release reservation; refund if captured |

Every transition writes `statusHistory` and an audit log, and uses the order `version` field for optimistic concurrency.

### 7.2 Inventory reservation

- Reserve with one conditional update per item: match when `onHandQty - reservedQty ≥ qty`, then `$inc reservedQty`. Zero matches means insufficient stock.
- Multi-item orders reserve inside a transaction so a partial reservation never survives.
- Non-Rx orders reserve at creation. Rx orders reserve after pharmacist approval.
- Online-payment holds expire after a configurable window, 15 minutes by default *(proposed)*, via a delayed job plus a periodic sweeper.
- On pharmacy rejection or insufficient stock, release the hold and re-run pharmacy selection for a re-route offer.

### 7.3 Payments

```mermaid
sequenceDiagram
  participant C as Customer SPA
  participant A as API
  participant R as Razorpay
  C->>A: POST /orders (Idempotency-Key)
  A->>A: reserve stock, create order
  C->>A: POST /payments/create
  A->>R: create Razorpay order (server-side)
  A-->>C: razorpayOrderId
  C->>R: pay in Razorpay Checkout
  R-->>A: webhook payment.captured
  A->>A: verify signature, dedupe event, order PLACED
  C->>A: poll GET /orders/:id
  A-->>C: status PLACED
```

- The webhook is the source of truth. The browser callback only prompts the SPA to poll.
- Duplicate deliveries are ignored through the unique `webhookEvents.eventId`.
- A scheduled job compares Razorpay's records with `payments` and flags mismatches for admin.
- COD: payment is `COD_PENDING` until the pharmacy marks it collected at delivery.
- Payment statuses: CREATED, PENDING, CAPTURED, FAILED, REFUNDED, COD_PENDING, COD_COLLECTED.

### 7.4 Prescription review

Customer uploads an image or PDF (type and size checked, stored privately). A `QUEUED` record appears in `/pharmacist/prescriptions`. The pharmacist views the file through a signed URL, confirms the items, then approves or rejects with a reason. Approval reserves stock and moves the order forward. Each view and decision is audited.

### 7.5 Pharmacy selection, DDI and slots

- **Nearby pharmacies:** filter to `APPROVED` and serviceable, run a geo query within a radius, require stock for the cart items, rank by distance then price, and use Google Maps only to refine the ETA.
- **DDI:** check every pair among cart items. A `ddiCovered=false` item flags the order for pharmacist verification. Severe interactions require pharmacist acknowledgement before acceptance.
- **Slots:** 2-hour delivery is offered only when the pharmacy is open and has capacity. Scheduled delivery uses fixed windows from `slotConfig`. Capacity counters change atomically with order creation and cancellation.

## 8. API surface

Conventions: `/api/v1`, JSON, Zod validation, error shape `{ error: { code, message, details } }`, cursor pagination, and an `Idempotency-Key` header on `POST /orders` and `POST /payments/create`.

| Group | Endpoints | Roles |
| --- | --- | --- |
| Auth | POST /auth/request-otp, /auth/verify-otp, /auth/refresh | Public |
| Medicines | GET /medicines, /medicines/:id | Any signed-in |
| Pharmacies | GET /pharmacies/nearby, /pharmacies/:id | Customer |
| Inventory | GET /pharmacies/:id/inventory; PATCH /inventory/:id | Read: customer; write: pharmacy staff (own) |
| Prescriptions | POST /prescriptions; GET /pharmacist/prescriptions; PATCH /prescriptions/:id/review | Customer; pharmacist |
| Orders | POST /orders; GET /orders/:id; PATCH /orders/:id/status | Customer; pharmacy staff |
| Payments | POST /payments/create; POST /payments/webhook | Customer; Razorpay (signature) |
| Admin | POST /admin/pharmacies; PATCH /admin/pharmacies/:id/verify; CRUD /admin/medicines | Admin |

## 9. Security and compliance

| Area | Control |
| --- | --- |
| OTP | Rate limits per phone and per IP, attempt lockout, short expiry, no OTP in logs. |
| Tokens | Short-lived access token kept in memory; refresh token in an httpOnly, Secure, SameSite cookie, rotated on use, stored hashed *(proposed lifetimes: 15 minutes / 30 days)*. |
| RBAC | Roles: customer, pharmacy_staff, pharmacist, admin. Pharmacy staff are scoped to their own pharmacy on every query. |
| Files | Private bucket, signed URLs of a few minutes, type and size limits, access logged. |
| Platform | Helmet, strict CORS, secrets in a managed store, rate limiting on all public routes, dependency scanning in CI. |
| Data | Encryption at rest and in transit, Atlas backups with point-in-time restore, minimal personal data in logs. |
| Audit | Append-only `auditLogs` for pharmacist, admin and system actions. |

**Compliance (H1).** Licensing, registered-pharmacist arrangements and partner agreements are a separate workstream and must progress before real medicine sales. Prescriptions are sensitive health data, so have counsel review privacy obligations (India's DPDP Act 2023 among them). I am not a lawyer; this document does not settle those questions.

## 10. Jobs, environments and testing

| Queue | Trigger | Behavior |
| --- | --- | --- |
| notifications | Order and prescription events | SMS/WhatsApp send, retries with backoff, logged |
| reservation-expiry | Delayed job per online order, plus sweeper | Release stock, mark order EXPIRED |
| payment-reconcile | Scheduled | Compare provider and DB, flag mismatches |

- **Environments:** development, staging (sandbox providers), production. CI runs lint, typecheck, tests and build on every pull request.
- **Monitoring:** `/healthz` and `/readyz`, error tracking, alerts on payment failures, webhook errors and queue backlog.
- **Exit-criteria metrics:** record completed orders, active pharmacies and pharmacist rejection rate from day one, since the source plan's pilot targets depend on them.
- **Testing:** unit and integration tests per module, concurrency tests for reservations, webhook replay tests, the golden-path E2E (search, cart, prescription, approval, checkout, fulfilment, delivery), plus security and load checks in Sprint 9.

## 11. Open items

- Product name is settled as Amicure Pharma. The palette images still carry an older title and should be re-exported.
- OTP and SMS/WhatsApp providers, including India's SMS template registration requirements and WhatsApp template approval.
- DDI source and the Indian medicine master dataset.
- Pharmacist model: each partner's own pharmacist, or a central platform pharmacist.
- Who delivers: pharmacy riders or a delivery partner. This document assumes the pharmacy updates delivery status.
- Hosting target and region; the choice of file storage provider.
- Re-route behavior after a rejection, COD limits, and the hold-expiry window.