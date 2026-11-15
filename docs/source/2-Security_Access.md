Amicure Pharma: Security & Access Document
Hard V1 (pilot-ready) | Draft v0.1 | 2 October 2026 | Sources: Security & Access V1, PRD V1
Scope Laws Roles Login Data Prescriptions API Audit Payments Testing Incidents Checklist
1. Purpose and scope
This document explains how Amicure Pharma V1 protects data, controls who can do what, and meets legal duties. It covers the React app, the Express + TypeScript API, MongoDB Atlas, Redis/BullMQ workers, file storage, and all third-party services (OTP provider, Razorpay, Google Maps, SMS/WhatsApp). It covers V1 only; health records, video consults and other deferred features will extend it later.
Compliance warning Health data is sensitive personal data under India's DPDP Act 2023, and prescription files count as health data. Prescriptions may only be handled with clear consent, a stated purpose, and data kept in India. This document is not legal advice. A healthcare regulatory lawyer must review the privacy approach before the pilot (workstream H1).

2. Laws and rules that apply

Law / rule

What it requires

Where V1 handles it

DPDP Act 2023 + DPDP Rules 2025

Clear consent; use data only for the stated purpose; collect the minimum; keep it secure; report breaches to the Data Protection Board and affected users. Fines up to Rs 250 crore per instance for some violations.

Consent notices at signup and prescription upload; minimal personal data in logs; encryption; breach runbook (section 11).

Draft E-Pharmacy Rules 2018 (followed in spirit)

Sell through licensed premises; pharmacist verifies every prescription; no Schedule X, narcotic or psychotropic sales online; no drug advertising; digital sales records; show licence numbers; pharmacist-staffed helpline.

Pharmacist in the loop (FR-PRX); Rx flag enforced; admin checks licences; audit logs act as sales records.

Drugs & Cosmetics Act

Selling premises need a drug licence and a registered pharmacist, with compliant storage. Selling without a licence risks jail, fines and stock seizure.

Compliance workstream before consumer sales. Fallback for pilot: "order ahead, collect from a licensed pharmacy".

Telemedicine Practice Guidelines 2020

Only registered doctors may consult or e-prescribe; consent; no restricted drugs online.

No consultations in V1. Matters when V3 ships. Rx uploads need an existing valid prescription.

Razorpay / PCI DSS (via provider)

Card data must never touch our servers. Use hosted checkout.

Razorpay Checkout + server-side order creation only (FR-PAY-01). No card data in our systems or logs.

Amicure Pharma: Security & Access Document | Draft v0.1

Page 1

3. Roles and access
3.1 Roles

Role

Who

Limited to

customer

Any verified mobile user

Own profile, orders, prescriptions and cart

pharmacy_staff Staff of an APPROVED pharmacy

Own pharmacy only, on every query, no exceptions

pharmacist

Registered pharmacist doing Rx review

Review queue. May review for one or all partner pharmacies (decision pending)

admin

Platform operator

Everything, but destructive actions need confirmation and a reason

system

Webhooks, workers, jobs

Programmatic identities only (Razorpay webhook, internal jobs)

Amicure Pharma: Security & Access Document | Draft v0.1

Page 2

3.2 Who can do what
Action Auth (OTP request/verify, refresh) Medicines: read / search Medicines: create, edit, bulk import Pharmacies: read nearby / detail Pharmacies: onboarding application Pharmacies: verify / suspend Inventory: read Inventory: write (qty, price)
Prescriptions: upload Prescriptions: view file

Customer Yes

Pharmacy staff Yes

Yes

Yes

-

-

Yes

-

-

Yes (own)

-
Yes (own) -

Yes (own) Yes (own; cannot go below reserved) -

Prescriptions: approve / reject Orders: create (own cart) Orders: read Orders: status changes

Yes Yes (own) -

Orders: cancel Payments: create Payments: webhook

Yes (until packed)
Yes (own order)
-

Yes (own pharmacy) Yes (own pharmacy, valid next states) -
-
-

Payments: mark COD collected -

Payments: refunds /

-

reconciliation view

Admin panel + audit log read

-

Yes (own order, at delivery) -
-

Pharmacist Yes

Admin Yes

Yes

Yes

-

Yes

-

Yes

-

Yes

-

Yes

-

Yes

-

Yes

Yes (signed URL, audited) Yes Yes (linked Rx) -

Yes (audited)
Yes Yes

-

Yes

-

-

-

Razorpay

signature only

-

-

-

Yes

-

Yes

Hard rule Access is enforced on the server only. The frontend role guard is just a convenience. Pharmacy staff tokens carry pharmacyId, and the data layer adds that scope to every query, so cross-pharmacy access is impossible even with a tampered client.

Amicure Pharma: Security & Access Document | Draft v0.1

Page 3

4. Authentication

Control OTP issuance
OTP secrecy Access token
Refresh token
Logout / revoke 401 handling
Account status

What we do
6-digit OTP sent by a real SMS provider. Request is rate-limited per phone and per IP. Short expiry, resend countdown, lockout message after repeated attempts.
Only OTP hashes are stored. OTPs never appear in logs, analytics or error reports.
Short-lived JWT (about 15 min, proposed). Kept in memory only, never localStorage. Sent as a Bearer header.
httpOnly, Secure, SameSite cookie. Replaced on every use. Reuse of an old token is detected and revokes the whole family. Stored as a hash in the sessions collection with an expiresAt TTL.
Marks the session row revoked (revokedAt). The access token simply expires.
The API client holds in-flight requests, refreshes once, and retries once. If that fails, the user goes to /login and comes back afterwards with the cart kept.
Suspended users (suspended pharmacy or admin action) are denied at login and on every authenticated call.

5. Data protection
5.1 Data classes

Class

Examples

Restricted

Prescription files (health data); payment IDs linked to a person

Confidential Phone numbers, addresses, order history

Internal Public

Catalog, pharmacy records, slot capacity
Approved pharmacy name and location in the nearby list

Handling
Private bucket; signed URLs; access logged; never in logs or analytics; encrypted at rest and in transit
Encrypted in transit; masked in logs; role-scoped access
Authenticated access; never public
May be cached; rate-limited to stop bulk scraping

5.2 Controls
· In transit: TLS everywhere, HSTS, no plain-HTTP endpoints.
· At rest: Atlas encrypted volumes and backups; default encryption on the storage bucket.
· Data residency: all production data and prescription files stay in India (S3 Mumbai and Atlas Mumbai proposed). Confirm when providers are chosen (open item).
· Backups: Atlas continuous backups with point-in-time restore. Restore is tested before the pilot.
· Minimal data: only phone, name and addresses for customers. No health data beyond the prescription itself. Personal data is masked in logs.
· Retention: audit and notification logs are kept as long as drug-sales records require. Exact period to be set with counsel (3 years proposed).

Amicure Pharma: Security & Access Document | Draft v0.1

Page 4

· Deletion: a way to delete or anonymise accounts must exist before scale. For the pilot, a documented manual admin process.

6. Prescription file security
· Files live in a private bucket and are never publicly readable (AD7). · Access is only through short-lived signed URLs (a few minutes), created after a role and ownership check. · Uploads accept only jpeg, png and pdf, within a size cap. The browser compresses images to about 1600 px
on the longest side. · Every file view and every pharmacist decision is written to the audit log with actor, time and IP. · Bucket policies block public access, CORS is locked to the app origin, and a lifecycle rule deletes orphaned
temporary uploads.

7. API and platform security

Control

What we do

Input validation

Zod schemas shared by client and server reject bad input at the edge. Errors attach to the right field.

Rate limiting

All public routes are rate-limited (Redis-backed). OTP request/verify have stricter limits. Backoff on errors.

Headers

Helmet, strict CORS allowlist, security headers on every response.

Error shape

Always { error: { code, message, details } }. No stack traces or internals sent to clients. Details go to logs with request IDs.

Secrets

Kept in a managed store, never in the repo. Rotated when a provider changes. Dependency scanning in CI.

Idempotency

Idempotency-Key is required on POST /orders and POST /payments/create, so a retried checkout cannot create duplicates.

Webhook checks

Razorpay signature verified on every webhook using the raw body. Invalid signatures are rejected and logged.

Injection / traversal Mongo queries are built from validated objects only (no string joining). File keys are made on the server, never from client paths.

Logging

pino with a request ID on every line; Sentry for errors. No OTPs, tokens, full phone numbers or prescription content in logs.

Amicure Pharma: Security & Access Document | Draft v0.1

Page 5

8. Audit logging
The auditLogs collection is append-only: application roles cannot update or delete entries. Each entry records actor, role, action, entity and time. Because this is also the drug-sales record, completeness matters as much as confidentiality.

Event

Logged by

OTP request / verify (success and failure)

auth

Login, logout, token refresh, session revoke auth

Prescription file view / download

prescriptions

Prescription approve / reject (reason, items) prescriptions

Order status changes

orders

Reservation create / commit / release / expire inventory

Payment webhook received / processed / duplicate

payments

COD marked collected

payments

Pharmacy approve / suspend; medicine edit / import

admin

Notification sends

notifications

Notes Never log the OTP value Include IP and device hint Signed-URL issuance itself is logged Reviewer identity is mandatory With guard context and version For reconciliation and disputes eventId recorded; duplicates kept as evidence By whom, and when Reason required
Channel, template, status, attempts

9. Payments security
· Card data never touches Amicure Pharma systems. Razorpay hosted Checkout keeps us out of PCI scope (SAQ-A). Checkout payloads are never logged.
· The webhook is the only source of truth for payment state. The browser callback is only advisory (AD3, FR-PAY-02/03).
· Duplicate webhooks are ignored via unique webhookEvents.eventId. Events are kept for replay and dispute evidence.
· A scheduled job compares Razorpay records with the payments collection and flags mismatches to admin (FR-PAY-06).
· Refunds are started by admin, need a reason, and only apply to CAPTURED payments linked to the original order.

Amicure Pharma: Security & Access Document | Draft v0.1

Page 6

10. Security testing

Activity Application security check
Penetration test
Dependency and code scanning API abuse checks
Concurrency tests
Webhook replay tests
Load checks

Standard / tool

When

OWASP ASVS 5.0, target Level 2 (for apps with sensitive data such as health data). Review all ~201 requirement areas and record pass / fail / N-A for each. ASVS 5.0 (2025) is the current major release.

Sprint 9 hardening; repeat each release

Independent test of auth, RBAC scoping, file access, webhook endpoints and rate limits

Before first public release; fixes verified before pilot

npm audit + advisory DB in CI; secret scanning on commits Every pull request

Rate-limit bypass, mass-assignment, broken object-level authorisation (BOLA) tests per role
Simultaneous reservations on the same item must never oversell
Replayed captured events must be idempotent and signature-verified
Order bursts, inventory sync bursts, polling load

Sprints 8-9
Sprint 4 onward, automated in CI Sprint 7 onward
Sprint 9, before pilot

11. Incident response (baseline)
· Detect: Sentry alerts, payment-failure and webhook-error alerts, queue-backlog alerts, admin exception queue.
· Contain: revoke sessions and tokens, suspend the affected pharmacy or user, rotate compromised secrets, block abusive IPs.
· DPDP breach duty: tell the Data Protection Board of India without delay, and within 72 hours of becoming aware (plus the follow-up report under the DPDP Rules 2025 where required). Tell affected users in plain language. Record cause, scope and fix.
· Evidence: keep append-only audit logs and webhook events. Never delete logs during an incident.
· Review: after each incident, hold a retrospective that adds one security improvement to the next sprint backlog.

Amicure Pharma: Security & Access Document | Draft v0.1

Page 7

12. Compliance checklist (V1 sign-off)

#

Requirement

Evidence needed

C1

Licences, entity and GST workstream on track before consumer Compliance tracker; legal confirmation

sales

C2

Registered-pharmacist arrangement documented

Partner agreements / employment records

C3

Privacy notice and consent at signup and Rx upload

Copy review; consent recorded

C4

RBAC enforced on the server, including pharmacy scoping

ASVS L2 access-control tests pass

C5

Prescription files private, signed-URL only, access audited

Storage config review + audit-log sample

C6

OTP rate limits, lockout, no OTP in logs

Config review + penetration test

C7

Webhook signature check and idempotent handling

Replay test results

C8

Encryption at rest and in transit; India residency confirmed

Provider settings; region proof

C9

Audit log append-only and complete for Rx, payments and

admin

Log audit sample

C10 Pen test done and critical findings fixed

Pen test report + fix verification

C11 Breach-response runbook with DPDP 72-hour notification path Runbook + named owner

C12 Backups and point-in-time restore tested

Restore test record

Amicure Pharma: Security & Access Document | Draft v0.1

Page 8

