Amicure Pharma: Product Requirements Document
Hard V1 (pilot-ready) | Draft v0.1 | 2 October 2026 | Sources: PRD V1, Technical Architecture Document, Feature Ticket List
Scope Problem Goals Roles Requirements Quality UX rules Flows Release Open items

1. Purpose and scope
This document says what Amicure Pharma V1 must do. It is the single place for product scope: every feature and rule in V1 comes from here. How it is built is in the Technical Architecture Document. In what order it is built is in the Feature Ticket List.
In one line V1 has one job: prove the full loop. A customer searches a medicine, orders from a nearby verified pharmacy, passes pharmacist review if needed, pays, and gets delivery. The pharmacy can fulfil the order because its stock is accurate.

1.1 What is in V1

Area

What V1 includes

Zone

One zone only: a single pin-code cluster. Nearby pharmacies and delivery promises apply only inside it.

Login

Mobile number + OTP. Safe login tokens (JWT access + refresh). Four user roles.

Catalog

Medicine search and a medicine detail page with an Rx-required badge and a drug-interaction (DDI) coverage flag.

Pharmacies

Nearby list of approved, serviceable pharmacies with stock and ETA. One pharmacy per order.

Cart and order

Cart with stock re-check, DDI alerts, delivery fee and totals. Order creation reserves stock in one step and is safe to retry.

Payments

Razorpay (UPI/card) and Cash on Delivery (COD). Payment status is kept separate from order status.

Prescriptions

Upload an image or PDF. Stored privately. A pharmacist approves or rejects. The server blocks Rx orders until approved. No OCR.

Delivery

2-hour and scheduled slots, with a capacity count per pharmacy.

Pharmacy console

Accept/reject orders, pack, out for delivery, delivered, COD collected, edit inventory.

Admin panel

Verify or suspend pharmacies, manage medicines (including bulk import), handle problem orders, read the audit log.

Safety

Drug-interaction check for the top 2,000 medicines. Unknown medicines always go to a pharmacist, never pass silently.

Notifications

SMS/WhatsApp messages sent through a queue. Every send is logged.

Amicure Pharma: Product Requirements Document | Draft v0.1

Page 1

1.2 What is not in V1 (deferred)
AI chatbot/RAG, prescription OCR, voice input and text-to-speech, video consultations, emergency SOS, smart reminders, medicine donation, health records / ABDM linking, blockchain, real-time Socket.IO (V1 uses polling), barcode scanning, price comparison beyond the 3 nearest prices, orders split across pharmacies, multiple UI languages (English only, text kept in string constants), and all V2-V4 roadmap features.

2. Background and problem
From the project report: 65% of elderly Indians cannot use existing pharmacy apps well. Emergency patients lack quick night-time access. Chronic patients miss doses without reminders. Rural delivery can take 3-5 days.
Amicure Pharma's edge is hyperlocal delivery from licensed partner chemists within a 2 km radius: 2-hour standard delivery in V1, with 10-30 minute express later. Pharmacist-checked prescriptions are the legal and trust advantage.
Competitors (Tata 1mg ~30% share, PharmEasy ~16%, Apollo 24|7 ~12%, Netmeds ~9%) run national dark-store models. None owns a hyperlocal chemist network or a pharmacist-led verification story.

3. Goals and success metrics
3.1 Product goals
· Prove customers will order from local pharmacies through the platform. · Prove pharmacies will join, keep stock accurate, and fulfil orders. · Operate legally: licences in progress before any consumer sale, and a pharmacist in every prescription
loop.

3.2 Pilot exit targets

Metric

Target

Completed orders in the pilot zone

500+

Active pharmacy partners

10

Prescriptions rejected by pharmacists

Under 5% of Rx orders

Net Promoter Score

Above 40

Tracked from day one: completed orders, active pharmacies, rejection rate, payment mismatches. These are business targets, not software guarantees.

Amicure Pharma: Product Requirements Document | Draft v0.1

Page 2

4. User roles

Role Customer
Pharmacy staff Pharmacist
Admin
System

Who Patient or caregiver ordering medicines
Owner or employee of a partner pharmacy

Main workspace
Mobile app: Home/Search, Cart, Checkout, Orders, Profile
Console: orders, order detail, inventory

Registered pharmacist (partner's own or central -- open item)

Review console: queue and review

Platform operator

Console: pharmacies, medicines, orders, audit

Razorpay webhooks, queue workers, scheduled jobs

None (automatic)

Can do
Search, order, upload prescriptions, track, pay, cancel before packed
Accept/reject orders; mark packed, out for delivery, delivered; collect COD; edit own inventory only
View prescriptions by signed link; approve/reject with reason; see DDI flags
Verify/suspend pharmacies, manage catalog and bulk import, resolve order exceptions, read audit logs
Receive webhooks (signature-checked), expire reservations, reconcile payments, send notifications

5. Functional requirements
Every requirement below is a MUST: a V1 ship blocker. Requirement IDs (like FR-AUTH-01) are used by the Feature Ticket List.

5.1 Login and sessions (FR-AUTH)

ID

Requirement

FR-AUTH-01

Customer logs in with mobile number + 6-digit OTP. OTP request and verify are rate-limited per phone and per IP, with lockout after repeated failures.

FR-AUTH-02

On success the user gets a short-lived JWT access token (kept in memory) and a refresh token in an httpOnly, Secure, SameSite cookie. The refresh token changes on every use and is stored hashed.

FR-AUTH-03

A sessions collection tracks refresh tokens with expiry and revocation. A TTL index cleans old ones.

FR-AUTH-04

On a 401, the API client pauses requests, refreshes once, then retries. If the session expires, the cart is kept and the user returns to where they were.

FR-AUTH-05

Four roles are enforced on the server for every request: customer, pharmacy_staff, pharmacist, admin.

Amicure Pharma: Product Requirements Document | Draft v0.1

Page 3

5.2 Medicine catalog (FR-MED)

ID

Requirement

FR-MED-01

Medicine search (debounced) over name and generic name. Shows loading skeletons, and an empty state that suggests spelling or generic alternatives.

FR-MED-02

Medicine detail shows name, composition, pack size, MRP, Rx-required badge and DDI-coverage flag.

FR-MED-03

Catalog is seeded from a curated Indian medicine master (top 2,000 SKUs for V1) with a text index.

FR-MED-04

Admin can create, update and retire medicines, and bulk-import with validation before saving.

5.3 Pharmacies (FR-PHR)

ID

Requirement

FR-PHR-01

Onboarding captures licence number, GeoJSON location, pin code, slot configuration and verification documents.

FR-PHR-02

Only APPROVED pharmacies are shown to customers or can receive orders. Admin can suspend, and must give a reason.

FR-PHR-03

Nearby search keeps only pharmacies that are APPROVED, serviceable and in the zone, and that have stock for the cart items. Ranked by distance, then price. Google Maps only refines the ETA.

5.4 Inventory (FR-INV)

ID

Requirement

FR-INV-01

Each inventory record has pharmacyId + medicineId (unique), onHandQty, reservedQty, price, lastVerifiedAt, updatedBy. Rule: onHandQty is always at least reservedQty.

FR-INV-02

Reserving stock is one atomic conditional update per item: match where onHandQty - reservedQty  qty, then add to reservedQty. No match means not enough stock.

FR-INV-03

Multi-item orders reserve inside one transaction, so a partial reservation never survives.

FR-INV-04

Stock is committed (both quantities reduced) at PACKED. It is released on reject, cancel or timeout.

FR-INV-05

Staff cannot edit stock below the reserved quantity; the screen explains why. lastVerifiedAt is visible.

FR-INV-06

Stock held for online payment expires after a set time (default 15 minutes), using a delayed job plus a regular sweeper.

Amicure Pharma: Product Requirements Document | Draft v0.1

Page 4

5.5 Prescriptions (FR-PRX)

ID

Requirement

FR-PRX-01

Customer uploads an image or PDF. Type and size are checked in the browser; images are compressed to about 1600 px on the longest side.

FR-PRX-02

Files go to a private bucket. Every view or decision uses a short-lived signed URL and is audited.

FR-PRX-03

An upload creates a QUEUED prescription in the pharmacist queue: oldest first, with an age badge and a "who is reviewing" marker to avoid double work.

FR-PRX-04

Pharmacist reviews with a zoomable image, item checklist and DDI flags. Approve confirms the items. Reject needs a reason code and a note.

FR-PRX-05

Server rule: an order with an Rx item cannot leave PENDING_PRESCRIPTION without an approved review.

5.6 Orders (FR-ORD)

ID

Requirement

FR-ORD-01

Order creation checks cart stock, books a slot, then reserves stock (non-Rx) or waits for approval (Rx). An Idempotency-Key makes retries safe.

FR-ORD-02

Order status moves only through guarded steps (see section 8.1). End states: REJECTED, CANCELLED, EXPIRED.

FR-ORD-03

Every status change writes statusHistory and an audit entry, and uses the version field to prevent conflicting updates.

FR-ORD-04

Customer can cancel until the order is packed. Cancelling releases the reservation and refunds if payment was captured.

FR-ORD-05

If a pharmacy rejects or stock conflicts, the hold is released and the customer gets a re-route offer, not a dead end.

FR-ORD-06

Order detail shows stepper, items, pharmacy, slot, payment status and rejection reason. The customer screen polls every 10 s while the order is active.

FR-ORD-07

One pharmacy per order in V1. Split orders are deferred.

5.7 Payments (FR-PAY)

ID

Requirement

FR-PAY-01

The server creates the Razorpay order after stock is reserved. The browser then opens Razorpay Checkout.

FR-PAY-02

The webhook is the source of truth. Its signature is verified, and duplicate deliveries are ignored using a unique webhookEvents.eventId.

FR-PAY-03

The browser callback only shows "Confirming payment" and starts polling. This screen survives a page refresh.

FR-PAY-04

Payment statuses: CREATED, PENDING, CAPTURED, FAILED, REFUNDED, COD_PENDING, COD_COLLECTED. Stored separately from order status.

FR-PAY-05

COD stays COD_PENDING until the pharmacy marks it collected at delivery.

FR-PAY-06

A scheduled job compares Razorpay records with the payments collection and flags mismatches to admin.

Amicure Pharma: Product Requirements Document | Draft v0.1

Page 5

5.8 Drug interactions (FR-DDI)

ID

Requirement

FR-DDI-01

The cart checks every pair of items using curated rules for the 2,000 covered SKUs.

FR-DDI-02

Any item with ddiCovered=false sends the order for pharmacist verification. Severe interactions need pharmacist acknowledgement before acceptance.

FR-DDI-03

DDI alerts show in cart and checkout without a tap. When data is missing, the text says a pharmacist will verify.

5.9 Delivery slots (FR-DLV)

ID

Requirement

FR-DLV-01

2-hour delivery is offered only while the pharmacy is open and has capacity. Scheduled delivery uses fixed windows from slotConfig.

FR-DLV-02

Slot capacity counters change atomically with order creation and cancellation. Full windows are disabled and show a reason.

5.10 Notifications (FR-NTF)

ID

Requirement

FR-NTF-01

Order and prescription events add SMS/WhatsApp jobs to a queue, with retries and backoff.

FR-NTF-02

Every send attempt is logged: channel, template, status, attempts.

5.11 Admin (FR-ADM)

ID

Requirement

FR-ADM-01

Pharmacy list and detail with verification data. Approve or suspend with confirmation and a reason.

FR-ADM-02

Medicine create/update/retire with Rx and DDI-coverage flags. Bulk import validates before saving.

FR-ADM-03

Order list with exception filters: payment mismatch, stuck order, rejected prescription.

FR-ADM-04

Append-only audit log for pharmacist, admin and system actions.

Amicure Pharma: Product Requirements Document | Draft v0.1

Page 6

6. Non-functional requirements

ID NFR-01 NFR-02
NFR-03 NFR-04 NFR-05 NFR-06 NFR-07 NFR-08

Requirement
Availability. Pilot-grade uptime. /healthz and /readyz are monitored. Alerts for payment failures, webhook errors and queue backlog.
Performance (proposed). Customer entry bundle under 200 KB gzipped. LCP under 2.5 s on a mid-range phone over 4G. Notifications, expiry and reconciliation run as background jobs so requests stay fast.
Accessibility. WCAG 2.2 AA: visible focus ring, touch targets at least 44 px, labelled fields, aria-live status regions, reduced motion respected.
Responsive. Breakpoints 640/768/1024. Customer screens designed for 360 px first. Consoles use sidebar + tables from 1024 and stay usable at 768.
Data integrity. Multi-document transactions on a MongoDB Atlas replica set. Orders use a version field for optimistic concurrency.
Auditability. Every pharmacist, admin and system action is logged append-only. Prescription file access is logged.
Internationalisation-ready. English only in V1, with text kept in string constants for later translation.
Testability. Unit and integration tests per module, reservation concurrency tests, webhook replay tests, golden-path E2E (Playwright) on phone and desktop in both themes, axe accessibility checks in CI.

7. UX rules
These come from the Frontend Specification. · Rx-required items carry the Rx badge in search, cart and checkout. · Rx orders cannot be paid or placed until a pharmacist approves. A banner always shows the next step. · Say that a registered pharmacist reviews the prescription. Never imply automatic verification. · Re-check stock when the cart opens and at checkout. Handle conflicts with a re-route offer, not a dead end. · DDI warnings are always visible in the cart, never hidden behind a tap. · After the Razorpay window closes, show "Confirming payment" and poll the order. Trust only the server
status. · Show prices in rupees using Intl.NumberFormat, both MRP and selling price. Show times in IST. · Reject, cancel and suspend actions ask for confirmation and a reason. · Button labels name the action ("Place order", "Approve prescription") and the same name is used in toasts. · Stock badges read In stock / Low / Out. Customers never see exact counts.

Amicure Pharma: Product Requirements Document | Draft v0.1

Page 7

8. Key flows
8.1 Order lifecycle
An order can only move along the steps below. Who may do each step, and the checks, are in the Technical Architecture Document, section 7.1.

From PENDING_PRESCRIPTION PENDING_PRESCRIPTION PENDING_PAYMENT PENDING_PAYMENT PLACED PLACED ACCEPTED PACKED OUT_FOR_DELIVERY
Any step before PACKED

To PENDING_PAYMENT REJECTED PLACED EXPIRED ACCEPTED REJECTED PACKED OUT_FOR_DELIVERY DELIVERED
CANCELLED

What triggers it Pharmacist approves; stock is reserved Pharmacist rejects the prescription Payment captured (confirmed by webhook) Stock hold times out before payment Pharmacy accepts Pharmacy rejects (customer gets a re-route offer) Pharmacy packs; stock is committed Pharmacy sends it out; slot must be valid Pharmacy confirms delivery (COD marked collected if applicable) Customer or admin cancels; stock released; refund if captured

8.2 Prescription review
· Customer uploads an image or PDF. Type and size are checked and the image is compressed. · The file is stored privately and a QUEUED record appears in the pharmacist queue. · The pharmacist opens it through a signed URL, confirms the items, then approves or rejects with a reason. · Approval reserves stock and moves the order forward. · Every view and decision is audited.

9. Release criteria
9.1 Definition of Done (from the V1 Agile Guide)
· Customer can sign in and search the medicine catalog. · Customer can see nearby participating pharmacies and stock. · Customer can create an order from the cart. · Prescription-required orders cannot skip pharmacist review. · Pharmacy can accept/reject orders and update inventory. · Payment state is stored and reconciled separately from order state. · Orders reach delivery only through valid status steps. · Admin can manage medicines, pharmacies and orders.
Amicure Pharma: Product Requirements Document | Draft v0.1

Page 8

· Important actions are logged and sensitive data is protected. · The golden-path E2E test passes end to end.
9.2 Hard gates before pilot launch
· Drug licensing (licensed premises, registered pharmacist arrangement, GST/entity) is on track. Sell to consumers only when legally clear. If needed, the pilot runs as "order ahead, collect from a licensed pharmacy".
· Penetration test and security fixes are complete (see Security & Access Document). · At least 3-5 active partner pharmacies in the pilot pin-code cluster.

10. Open decisions
These need a product decision before the related work can be finished.

# Open item

Affects

1 Product name: files say Amicure Pharma, palette images say Amicure Pharma.

Branding, store listings, notification sender IDs

2 Pharmacist model: each partner's own pharmacist, or one central platform pharmacist.

Review queue routing, licensing, cost

3 Who delivers: pharmacy riders or a delivery partner. This document Order lifecycle ownership, SLA tracking assumes the pharmacy updates delivery status.

4 Customer order screen: map view, or status stepper only (spec assumes stepper).

Scope, Maps cost

5 Confirm proposed surface, status, muted and border colours, and the font pair.

UI consistency

6 Hosting region and file storage provider (S3 Mumbai proposed).

DPDP data residency, cost

7 Re-route behaviour detail, COD limits, hold-expiry window values.

Ops rules, edge-case UX

Amicure Pharma: Product Requirements Document | Draft v0.1

Page 9

