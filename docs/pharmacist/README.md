# Amicure Pharma — Pharmacist portal

This is a separate React/Vite pharmacy website in `apps/pharmacist`, using the **same Express source, MongoDB database, inventory, orders, payments, catalog and delivery slots** as the consumer and private-admin portals. It is not a separate commerce database. Built from `02_Pharmacist_Prompt.pdf` against the existing V2 consumer contract and local private-admin implementation.

For the V3 pharmacist development build, local demo and validation results, see [V3 handover](V3.md).

## Implemented

- Mobile OTP login through the shared notification-provider interface; rotating secure refresh sessions, live account/store checks, host/origin/audience isolation and rate limiting.
- Public partner application, pending approval status, private business-document upload, owner staff invitations and suspension. Applications and invitations never self-grant clinical access.
- Store inventory editing in integer paise, protected reservations, optimistic versions, physical count confirmation, catalog search, low-stock and unverified-stock indicators.
- Oldest-first order queue; exclusive five-minute prescription review claim; audited private signed-file access; item checklist; current DDI evaluation; explicit UNKNOWN verification and SEVERE acknowledgement. COD advances to PLACED after approval; online orders advance to PENDING_PAYMENT with a fresh 15-minute hold.
- Acceptance, rejection and packing through transactional shared-order commands. Packing consumes reserved stock once. Rejection releases holds and records any refund due without pretending a payment-provider refund occurred.
- Own-store activity, dependency readiness, 20-second REST recovery, optional queue sound and title badge. Light/dark/system themes, responsive consoles, original logo. A network-only service worker offers an offline notice without caching operational records.

## What is not production-ready

**This is a tested source implementation, not a completed production rollout.** The repository has provider interfaces but does not bind real SMS or private-storage adapters at startup. OTP delivery, evidence upload and signed prescription files therefore return `PROVIDER_NOT_CONFIGURED` until those adapters are implemented/registered. Supplying environment keys alone does not solve that. Do not introduce a fixed OTP or public prescription URL to bypass it. Production startup continues to reject unconfigured providers.

Licensed DDI data, the V2 Guide/build plan, legal emergency policy, emergency sourcing, rider assignment/pickup codes/ETA, final delivery/COD, customer-consented partial fulfilment, refund execution, cross-store stock events, the consumer-search shortage feed and production staging drills remain dependencies. Flags for those unfinished features stay OFF. “Report unavailable” records an operational escalation; it does not create a customer offer or substitute/split an order. REST is authoritative; the pharmacist Socket.IO namespace is intentionally unmounted until persisted-session checks are added to its transport.

## Run locally

Use Node 20+ and npm 9+, and a MongoDB **replica set** (transactions are required).

```sh
npm ci
npm run build:shared
cp deploy/pharmacist/env.example .env.pharmacist
# Set the SAME MONGODB_URI as the other portals and a distinct pharmacist JWT key.
npm run dev:pharmacist-api
# In another terminal:
npm run dev:pharmacist
```

Open `http://localhost:5174`, not a different host, because the trusted Host mapping is deliberate. The facade listens on port 4002; Vite proxies its own `/api/v2/pharmacist` prefix. Consumer/domain workers run in their existing process; pharmacist mode does not start duplicate sweepers. This facade process is another deployment of the shared backend source, not another independent backend authority.

For secure-cookie interoperability, use local HTTPS with `PHARMACIST_DEV_TLS_CERT` and `PHARMACIST_DEV_TLS_KEY` exported to Vite, set `PHARMACIST_ORIGIN=https://localhost:5174`, and trust the development certificate. No insecure-cookie fallback is shipped. Deploy built frontend files with same-origin HTTPS; adapt `deploy/pharmacist/nginx.example.conf`, restrict direct Node access and pin `PORTAL_MODE=pharmacist` and `PORTAL_HOST_MAP`. Keep admin behind its separate private ingress. The proxy template is untested infrastructure, not proof of a deployed boundary.

## Approvals and migration

A new owner applies, verifies their phone and signs in to upload evidence while store status is pending. Private admin approves the Pharmacy record through its existing store approval command. Clinical approval is a **separate super-admin-only** credential handoff documented in `API.md`. The admin UI does not yet surface that new handoff; use the private authenticated API. Verify registration evidence independently before granting it. Approval/revocation rotates role authority by invalidating existing sessions; the user signs in again.

Owner invitations create operational `store_staff` only. The link is shown once, requires the invited phone OTP, and expires after 24 hours. To replace a lost/expired link, invite the same still-invited phone again; this invalidates its earlier link. Suspended or active accounts are not reactivated by the invitation endpoint. Staff registration submission and account reinstatement need an admin workflow extension; do not patch roles directly in the database.

Existing V1 accounts are not silently copied. An operator reviews an explicit JSON mapping:

```json
[{"legacyUserId":"000000000000000000000001","storeId":"000000000000000000000002","owner":false,"pharmacistRegistration":""}]
```

Run `node --import tsx scripts/migrate-pharmacy-accounts.ts reviewed-mapping.json` for a dry run, then add `--apply` only for the reviewed mapping. It preserves account IDs and explicit existing pharmacy assignment, creates additive V2 portal accounts with unique `(phone, portal)`, and withholds clinical authority even from legacy pharmacists. No legacy unique index or collection is dropped; global/missing store assignments are rejected. Review owner designation separately. Independent credential approval is mandatory. Back up before a real migration; this operator script has not been run against production data.

## Checks and operations

```sh
npm run lint
npm run typecheck
npm run build
npm test
npm run check:boundaries
npm run test:pharmacist:browser  # Install Chromium; or set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH.
npm run zip:pharmacist
```

Tests use synthetic fixtures and MongoDB replica sets; the browser suite intercepts requests and is not evidence of a live provider integration. See `VALIDATION.md`. In environments lacking the latest Mongo runtime, set `MONGOMS_VERSION=7.0.24`.

Schedule `npm run pharmacist:shortages` hourly in the shared worker environment if collecting operational demand. It recomputes stable store/medicine/hour buckets from non-PII events and never reduces a count under concurrent replay. There is no consumer search feed yet. An operator must approve retention policy and rollout thresholds before enabling public shortage analytics.

On stock/version conflict, reload authoritative data and repeat only after physical reconciliation. On review expiry, reclaim and reopen the file. If a review was committed but the response was lost, refetch the order; never overwrite a newer version. On session rejection, all UI query data is cleared and sign-in is required. On provider outage, dependent actions fail explicitly and independent reads remain available. Rejected captured orders require finance follow-up for the displayed refund due.

For rollback, stop the pharmacist facade and restore its previous deployment. Keep additive account/audit/receipt collections; never delete them to “undo” a stock or payment event. Existing patient-bearing V2 orders are not rewritten by a data migration. In-flight orders reviewed through older seams may require reconciliation because new packing commands require the current basket-review binding. Production acceptance must include real consumer → pharmacy → payment → rider → admin drills, local HTTPS refresh tests, credential approval/revocation, restore testing and accessibility testing with actual assistive technology.
