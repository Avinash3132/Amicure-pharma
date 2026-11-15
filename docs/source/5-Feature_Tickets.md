Amicure Pharma: Feature Ticket List (V1 Backlog)
Hard V1 (pilot-ready) | Draft v0.1 | 2 October 2026 | Sources: Feature Ticket List V1, PRD V1
How to use Sprint map S0 S1 S2 S3 S4 S5 S6 S7 S8 S9 Pilot ready

1. How to use this list

Topic

How it works

Points

Estimates are story points (1, 2, 3, 5, 8) for a team of 2-4 people. Each ticket fits inside one 2-week sprint.

Ticket parts

Each ticket has acceptance criteria (the conditions for "done"), the PRD requirement IDs it covers, and the tickets it depends on.

Definition of done Implemented, tested (unit and integration), error-handled, documented, code-reviewed and merged. This applies to every ticket.

Sprint rhythm

2-week sprints. Demo working software at every review. Do a compliance check at every review. The retrospective records one improvement.

Risks first

Sprint 0 spikes must close before the sprint that needs them: OTP provider before Sprint 1 (V1-104), DDI data before Sprint 2 (V1-202), inventory concurrency before Sprint 3 (V1-304).

2. Sprint map

Sprint 0 1 2 3 4 5 6 7 8 9

Outcome Scope freeze, design and risk spikes Frontend shell, backend foundation, authentication Medicine catalog, search, seed data Pharmacy onboarding, nearby view, inventory Cart, order creation, delivery slots Prescription upload and pharmacist queue Pharmacy dashboard, order lifecycle, notifications Razorpay/COD, payment state, reconciliation Admin, audit, integration hardening E2E testing, security, load checks, pilot readiness Total

Tickets V1-000 - V1-007 V1-101 - V1-105 V1-201 - V1-205 V1-301 - V1-305 V1-401 - V1-405 V1-501 - V1-505 V1-601 - V1-605 V1-701 - V1-705 V1-801 - V1-805 V1-901 - V1-906

Points 29 21 16 19 16 19 16 15 14 23 188

Amicure Pharma: Feature Ticket List | Draft v0.1

Page 1

Sprint 0: Scope freeze, design and risk spikes
8 tickets, 29 points.

ID

Ticket and acceptance criteria

Covers

V1-000

Scope freeze and PRD sign-off. PRD v1.0 reviewed and approved. Out-of-scope list agreed by everyone. One zone (pin-code cluster) chosen.

PRD �1

V1-001

Repository and CI foundation. Client/server TypeScript monorepo. Lint and format. CI runs lint, typecheck, tests and build on every PR.

E2, NFR-08

V1-002

MongoDB schema and indexes. All collections from the data model created. Unique, TTL and 2dsphere/text indexes in place. Seed script runs.

E3, AD5

V1-003

Wireframes. Customer flow and pharmacy console wireframes reviewed against the Frontend Specification.

FE spec �5

V1-004

Spike: inventory concurrency. Prototype of atomic conditional reserve. Parallel-request test proves no oversell. Pattern documented for V1-304.

FR-INV-02

V1-005

Spike: DDI source and Indian master data. DDI source chosen (budget-driven). Top-2,000 SKU sample master built. Rule for missing data documented.

FR-DDI, H9

V1-006

Spike: OTP/SMS provider. Provider shortlisted and tested in sandbox. SMS template (DLT) registration plan written.

FR-AUTH-01

V1-007

Environments, secrets and health endpoints. Dev/staging/prod set up. Secrets in a managed store. /healthz and /readyz live. No secrets in the repo.

NFR-01, Sec �7

Pts Needs 355 V1-001 33 V1-002 523 V1-001

Sprint 1: Frontend shell, backend foundation, authentication
5 tickets, 21 points.

ID

Ticket and acceptance criteria

Covers

Pts Needs

V1-101

Frontend shell. Routing. CustomerLayout (bottom tabs) and ConsoleLayout (sidebar). Design tokens and light/dark theme applied.

FE �2-4

5 V1-001, V1-003

V1-102

Role guard and lazy chunks. Signed-out users go to /login and return afterwards. Cross-role URLs blocked. Each workspace is a lazy chunk.

FE �4

3 V1-101

V1-103

Backend foundation. Modular monolith with the

AD1

modules from AD1. Middleware chain: auth, rbac,

ratelimit, validate, errorHandler. pino request IDs.

5 V1-001

V1-104

Auth API. request-otp and verify-otp rate-limited per phone + IP with lockout. JWT access + rotating hashed refresh tokens in sessions (TTL). Refresh-reuse detection.

FR-AUTH-01..03

5 V1-006, V1-103

Amicure Pharma: Feature Ticket List | Draft v0.1

Page 2

ID V1-105

Ticket and acceptance criteria
Login screen. Phone field, auto-advancing 6-digit OTP boxes that accept paste, resend countdown, inline errors, lockout message.

Covers FR-AUTH-01

Pts Needs
3 V1-101, V1-104

Sprint 2: Medicine catalog, search, seed data
5 tickets, 16 points.

ID

Ticket and acceptance criteria

Covers

V1-201

Catalog and search API. GET /medicines with debounced text search over name/generic, pagination. Detail endpoint returns Rx and DDI flags.

FR-MED-01/02

V1-202

Seed top-2,000 SKU master. Curated Indian master imported with rxRequired and ddiCovered flags. Text index verified.

FR-MED-03

V1-203

Search results UI. MedicineCard list, skeletons, empty state that suggests spelling or generic alternatives.

FR-MED-01

V1-204

Medicine detail screen. Name, composition, pack, MRP, Rx badge, DDI flag. Pharmacy list teaser with distance.

FR-MED-02

V1-205

Admin medicine CRUD and bulk import. Create, update, retire with flags. CSV import validates before saving and reports row errors.

FR-MED-04

Pts Needs 3 V1-002
3 V1-005, V1-201
3 V1-101, V1-201
2 V1-203
5 V1-103, V1-102

Sprint 3: Pharmacy onboarding, nearby view, inventory
5 tickets, 19 points.

ID

Ticket and acceptance criteria

Covers

Pts Needs

V1-301

Pharmacy onboarding API. Captures licence number, GeoJSON location, pin code, slot config and documents. Status is PENDING until verified.

FR-PHR-01

3 V1-103

V1-302

Admin pharmacy verify / suspend. Verification fields required before approve. Suspend asks for a reason. Only APPROVED pharmacies appear to customers.

FR-PHR-02

3 V1-301, V1-205

V1-303

Nearby pharmacy query. 2dsphere geo query: APPROVED, serviceable, in-zone, with stock for cart items. Ranked by distance, then price.

FR-PHR-03

5 V1-002, V1-302

V1-304

Inventory core. Atomic conditional reserve. Multi-item transaction. Commit at PACKED. Release on reject/cancel. Tests enforce onHandQty reservedQty.

FR-INV-02..04

5 V1-004, V1-002

V1-305

Pharmacy inventory UI. Searchable table, inline qty/price edit. Edits below reserved are blocked with an explanation. lastVerifiedAt shown.

FR-INV-01/05

3 V1-304, V1-102

Amicure Pharma: Feature Ticket List | Draft v0.1

Page 3

Sprint 4: Cart, order creation, delivery slots
5 tickets, 16 points.

ID

Ticket and acceptance criteria

Covers

V1-401

Cart store. Zustand cart (items + chosen pharmacy) saved in localStorage. Checked against the server on load and before checkout.

FE �7

V1-402

Cart UI. Quantity steppers capped by stock. DDI alerts visible without a tap. Delivery fee and totals. Out-of-stock items offer swap or removal.

FR-DDI-01/03

V1-403

Order creation API. Validates stock, books slot, reserves inside one transaction. Idempotency-Key makes retries safe. Order starts in the right state (Rx vs non-Rx).

FR-ORD-01, FR-DLV-02

V1-404

SlotPicker. 2-hour option with earliest window. Scheduled windows by day. Full windows disabled with a reason.

FR-DLV-01/02

V1-405

Checkout screen. Map-validated address, SlotPicker, Razorpay-or-COD choice, summary. Double-submit disabled. Stock conflict opens the re-route sheet.

FE �5.1, FR-ORD-05

Pts Needs 2 V1-101
3 V1-401, V1-304
5 V1-304, V1-303
3 V1-403
3 V1-402, V1-404

Sprint 5: Prescription upload and pharmacist queue
5 tickets, 19 points.

ID

Ticket and acceptance criteria

Covers

Pts Needs

V1-501

Prescription upload API. Type and size checks. Private-bucket storage. QUEUED record with status index. Signed-URL generation for reviewers.

FR-PRX-01..03

5 V1-103

V1-502

PrescriptionUploader UI. Camera, gallery or PDF. Preview, retake, ~1600px compression, progress, retry. Clear "awaiting pharmacist review" message.

FR-PRX-01

3 V1-501, V1-101

V1-503

Pharmacist queue UI. Oldest first, age badge, polls every 15 s, shows who is reviewing to prevent double work.

FR-PRX-03

3 V1-102

V1-504

Pharmacist review screen. Zoomable image via signed URL. Requested-items checklist. DDI flags. Approve confirms items. Reject needs reason code + note. Each view and decision audited.

FR-PRX-04

5 V1-503, V1-501

V1-505

Server-side Rx gate. An order with an Rx item cannot leave PENDING_PRESCRIPTION without an APPROVED review. Enforced in the state machine. Negative tests pass.

FR-PRX-05

3 V1-403, V1-504

Amicure Pharma: Feature Ticket List | Draft v0.1

Page 4

Sprint 6: Pharmacy dashboard, order lifecycle, notifications
5 tickets, 16 points.

ID

Ticket and acceptance criteria

Covers

Pts Needs

V1-601

Pharmacy orders dashboard. Tabs: New, Accepted, Packed, Out for delivery, Done. Polls every 15 s. Slot and age on each row. Only valid next actions shown.

FE �5.2

3 V1-102, V1-403

V1-602

Order detail actions. Accept/reject (reason required), mark packed, out for delivery, delivered, COD collected. Each change writes statusHistory + audit, and is version-checked.

FR-ORD-02/03

5 V1-601, V1-304

V1-603

Customer order tracking. OrderStatusStepper with distinct end states. Polls every 10 s while active. Cancel allowed until packed. Rejection reason shown.

FR-ORD-04/06

3 V1-101, V1-602

V1-604

Notifications queue. Order and Rx events queue SMS/WhatsApp. Retries with backoff. Every send logged (channel, template, status, attempts).

FR-NTF-01/02

3 V1-103

V1-605

Reservation expiry. Delayed job + sweeper expire unpaid holds (15 min default), release stock, mark orders EXPIRED. Unit-tested.

FR-INV-06

2 V1-304

Sprint 7: Razorpay/COD, payment state, reconciliation
5 tickets, 15 points.

ID

Ticket and acceptance criteria

Covers

Pts Needs

V1-701

Razorpay integration. Server creates the Razorpay order after reservation. Checkout opens in the browser. Test-mode keys in staging.

FR-PAY-01

3 V1-403

V1-702

Webhook pipeline. Signature verified on the raw body. Events stored uniquely (eventId); duplicates ignored. Payment state machine wired to order changes.

FR-PAY-02/04

5 V1-701

V1-703

"Confirming payment" screen. After Checkout, the screen polls the server only. Survives page refresh. Error state offers retry without double charge.

FR-PAY-03

2 V1-702

V1-704

COD flow. COD_PENDING until the pharmacy marks it collected at delivery. Audit entry for each marking.

FR-PAY-05

2 V1-602

V1-705

Reconciliation job. Scheduled comparison of Razorpay records against the payments collection. Mismatches appear in the admin exception view.

FR-PAY-06

3 V1-702

Amicure Pharma: Feature Ticket List | Draft v0.1

Page 5

Sprint 8: Admin, audit, integration hardening
5 tickets, 14 points.

ID

Ticket and acceptance criteria

Covers

V1-801

Admin orders and exceptions. Order list with filters for payment mismatch, stuck order, rejected prescription. Detail links to order and payment.

FR-ADM-03

V1-802

Audit log viewer. Append-only log searchable by actor, role, action and entity. Admin only. Export for compliance checks.

FR-ADM-04

V1-803

Security hardening pass. Rate-limit review on all public routes. CORS allowlist. Helmet headers. Secrets audit. Clean dependency scan.

Sec �7, C4-C7

V1-804

Notification templates approved. DLT registration done. WhatsApp templates approved. Final copy for each event.

FR-NTF-01

V1-805

Re-route offer UX. On pharmacy rejection or stock conflict, offer another pharmacy with price and stock comparison. Customer confirms or cancels.

FR-ORD-05

Pts Needs 3 V1-702
3 V1-103
3 V1-104, V1-702
2 V1-604, V1-006
3 V1-602, V1-303

Sprint 9: E2E testing, security, load checks, pilot readiness
6 tickets, 23 points.

ID

Ticket and acceptance criteria

Covers

Pts Needs

V1-901

Golden-path E2E. Playwright test covers search, cart, Rx upload, pharmacist approval, payment (Razorpay test mode), fulfilment, delivered. Phone and desktop, both themes. Runs in CI.

DoD-10, NFR-08

5 All of sprints 1-8

V1-902

ASVS Level 2 self-assessment. Every applicable ASVS 5.0 area marked pass / fail / N-A. Failures fixed or risk-accepted in writing.

Sec �10

5 V1-803

V1-903

Load checks. Order-burst and polling-load tests pass within agreed limits. Bottlenecks tuned or documented.

NFR-02

3 V1-901

V1-904

Pen test and fixes. Independent pen test done. All critical and high findings fixed and re-checked before pilot.

Sec C10

5 V1-902

V1-905

Pilot readiness pack. Exit metrics tracked (orders, pharmacies, rejection rate, mismatches). Runbooks written (incident, refund, stock conflict). Real partner pharmacies trained and shown a demo.

PRD �3/�9

3 V1-901

V1-906

Compliance sign-off. Checklist C1-C12 evidenced and signed. Go/no-go recorded for the pilot zone.

Sec �12

2 V1-902, V1-904

Amicure Pharma: Feature Ticket List | Draft v0.1

Page 6

Ready for pilot (Sprint 9 exit)
� All MUST requirements in the PRD are built and working in staging. � The 10-point Definition of Done from the Agile Guide is met, including the golden-path E2E. � Security checklist C1-C12 is signed, and pen test critical findings are closed. � Exit metrics are measured before the first real order. � The pilot zone has 3-5 active APPROVED pharmacies with trained staff.
Sprint discipline
If a sprint runs over, never silently drop a MUST requirement. Split the ticket or move the whole story. A demo without error handling and audit logging is not done.

Amicure Pharma: Feature Ticket List | Draft v0.1

Page 7


