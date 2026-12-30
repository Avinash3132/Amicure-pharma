# Amicure Pharma: DECISIONS.md

Hard V1 (pilot-ready) — tracked decisions made during build.

## Open decisions logged in source PDFs

| ID | Description | Source | Resolution |
|----|-------------|--------|------------|
| D1, cancellation | PRD (FR-ORD-04, section 8.1) allows cancel at any step before PACKED. The Architecture diagram only draws cancel from PLACED and ACCEPTED. | PRD | PRD wins. Cancel is allowed from PENDING_PRESCRIPTION, PENDING_PAYMENT, PLACED and ACCEPTED. It releases any hold and refunds if payment was captured. |
| D2, COD and initial states | The PRD transition table omits "approved prescription, COD, goes to PLACED" and the initial states. | PRD | Architecture state diagram is the full transition table; PRD defines the triggers. |
| D3, audit timing | The audit viewer is Sprint 8, but audit writes are needed from Sprint 1. | PRD | Build the append-only audit write service in Phase 2; build the viewer in Phase 9. |
| D4, notification timing | Notifications are built in Sprint 6, but earlier phases produce the events. | PRD | Emit typed domain events from Phase 2 onward; subscribe to them in Phase 7. |
| D5, re-route | Checkout needs a stock-conflict sheet in Sprint 4; the full re-route UX is Sprint 8. | PRD | Ship a minimal sheet in Phase 5 (message plus choose another pharmacy), complete it in Phase 9. |
| D6, pharmacist scope | Whether the pharmacist is the partner's own or central is undecided (PRD open item 2). | PRD | Implement a configurable `pharmacyScope` on the pharmacist user (`all` or a list of pharmacy IDs), default `all`. |
| D7, other open items | Defaults until decided: pharmacy staff update delivery status; customer order screen uses a status stepper, no map; hold expiry 15 min; re-route is an offer the customer confirms; COD limit is a config value, unset by default; nearby radius default 2 km, configurable. | PRD | Marked as open — confirmed defaults will be recorded in `docs/DECISIONS.md` when decided. |

## Decision-log entries added during Phase 1

| ID | Decision | Date | Reason |
|----|----------|------|--------|
| D8 | Initial brand migration: all source PDFs, code, comments and seed data renamed from `Mediharbor`/`MediHarbor`/`MedAlly` to `Amicure Pharma`. Build prompt mandates. | 2026-10-05 | Required by branding policy; `scripts/check-brand.sh` will enforce from CI onward. |
| D9 | Configurable pharmacist scope: `pharmacyScope` defaults to `all`. Per source PDF open item 2, this is configurable as `all` or a list of pharmacy IDs. | 2026-10-05 | Deferred decision can be overridden per environment; API and UI built to support both. |
| D10 | Text extraction for two PDFs (Technical Architecture, Frontend Specification) used AI-aided OCR and manual re‑export; original scanned PDFs are archived untouched under `docs/source/original-pdfs/`. | 2026-10-05 | Per policy: never modify original PDFs; added `scripts/check-brand.sh` to catch any remaining retired name. |
| D11 | PRD V1.0 signed by stakeholders (Avinash, Arshil). Out-of-scope list agreed. | 2026-10-06 | Required by build prompt; V1 scope frozen. |
| D12 | Pilot zone chosen: **211001** (Mumbai). All nearby search and delivery logic scoped to this pin-code cluster. | 2026-10-06 | Stakeholder decision per build prompt; DLT plan uses this zone. |
| D13 | Google Maps API key provided: `AIzaSyDERvRmmAcopqXvds9lDvGjYSniYr6AzPo`. Stored in `.env.example` and `env.ts`. | 2026-10-06 | Required for nearby search, ETA refinement, geocoding. |

## Provider decisions (pending stakeholder)

| Decision | Options | Recommended | Status |
|----------|---------|-------------|--------|
| **DDI Data Source** | NIC / Medex / DrugBank / Custom | Medex for prod, test fixture for now | ❌ |
| **SMS/WhatsApp Provider** | Gupshup / MessageBird / Twilio | Gupshup (best India DLT + WhatsApp BSP) | ❌ |
| **Production Cloud** | AWS / GCP / Azure | **AWS Mumbai** | ❌ |
| **File Storage (Prod)** | AWS S3 / GCS / Wasabi / MinIO-K8s | **AWS S3 Mumbai** | ❌ |
| **Secrets Manager** | AWS SM / Vault / Doppler | AWS Secrets Manager | ❌ |
| **OTP Provider** | Gupshup / MessageBird / Twilio | Same as SMS provider | ❌ |

## Brand enforcement

- Display name: `Amicure Pharma`. Slug: `amicure-pharma`. Env prefix: `AMICURE_`.
- No `Mediharbor`, `MediHarbor` or `MedAlly` may appear anywhere outside `docs/source/original-pdfs/`.
- `scripts/check-brand.sh` runs in CI and fails if any retired name appears (case‑insensitive) outside `docs/source/original-pdfs/`.
- Logo: `logo.png` in project root, copied to `client/public/brand/logo.png`. Rendered only through `<BrandLogo>` component.

## Design tokens

| Token | Light | Dark |
|-------|-------|------|
| background | #F7F5E8 | #0E2418 |
| surface | #FFFFFF | #16341F |
| foreground | #22332B | #EAF2EC |
| primary / primary-foreground | #1B5E3B / #FFFFFF | #7FB98A / #0E2418 |
| secondary | #4E9A51 | #4E7A58 |
| accent | #A8C6A2 | #4E7A58 |
| muted-foreground | #53665B | #A7BDAE |
| border | #D9D6BF | #2B4C37 |
| danger / warning | #B3261E / #8A5A00 | #F2A097 / #E8BE6A |

Rules: light `secondary` and dark `accent` are never used for body text or small button labels (about 3:1 contrast); buttons use `primary`. Pair status colors with an icon and text. Theme is light, dark or system (default system), applied as a `dark` class on `html`. Radius 16px for cards and 12px for buttons and inputs. Fonts: IBM Plex Sans for UI, Bricolage Grotesque for headings, tabular numerals for prices and quantities.

---

## Decision-log entries added during Phase 3

| ID | Decision | Date | Reason |
|----|----------|------|--------|
| D14 | Medicine model: added `status: 'active' | 'retired'` field for soft-delete. Hard-delete is never performed — audit trail must be preserved. | 2026-10-07 | Required by V1-205 retire action; consistent with audit requirements from D3. |
| D15 | Nearby pharmacies teaser (V1-204): component ships now with placeholder data. Real pharmacy stock/price/distance wired in Phase 4 (V1-303). Noted in phase report. | 2026-10-07 | D7 default applied; teaser component already built so it won't need a new route in Phase 4, only data wiring. |
| D16 | CSV import endpoint (V1-205): accepts `{ rows: Record<string, string>[] }` JSON body (not multipart). Admin pastes CSV into the admin UI; client parses CSV to rows and POSTs. This avoids file-upload CORS complexity at this phase. Real file upload for prescriptions (Phase 6) uses the storage adapter. | 2026-10-07 | Simplest correct approach; avoids premature storage-adapter dependency in Phase 3. |

---

## Decision-log entries added during Phase 4

| ID | Decision | Date | Reason |
|----|----------|------|--------|
| D17 | Storage adapter: implemented AWS SigV4 S3 REST protocol directly, avoiding bloated SDK dependencies while remaining fully compatible with MinIO locally and AWS S3 in production. Presigned URLs use SigV4 query authentication. | 2026-10-08 | Minimal dependency footprint, zero install issues, fully compliant with S3 protocol. |
| D18 | Maps adapter: Google Maps Distance Matrix API refines ETA; Haversine Great-Circle formula + urban speed model acts as resilient zero-latency fallback for offline, test, or quota-exceeded environments. | 2026-10-08 | Per prompt rule: "Maps adapter only refines ETA, with a distance-based fallback." |
| D19 | Inventory reservation concurrency: single-item reservations use atomic conditional `findOneAndUpdate` to eliminate multi-document write conflicts under high parallel concurrency. Multi-item cart orders execute within transactional sessions with rollback. | 2026-10-08 | Prevents WriteConflict errors on MongoDB replica set while guaranteeing strict atomicity and zero overselling. |
| D20 | Inventory invariant enforcement: `onHandQty >= reservedQty` is enforced via Mongoose hooks and service logic. Reductions below reserved quantity are blocked with explicit HTTP 400 error detailing held units. | 2026-10-08 | Core invariant required by FR-INV-02; prevents administrative oversell while orders are pending pack/cancel. |

---

## Decision-log entries added during V2 Consumer Phase 2

| ID | Decision | Date | Reason |
|----|----------|------|--------|
| D21 | Portal identity is derived from the **trusted Host header mapping only**. `X-Forwarded-Host`, path segments, query parameters, body fields and any client-supplied portal field are ignored. | 2026-11-20 | Any client-controllable input would let a caller claim the admin portal. Unknown hosts and portals outside `PORTAL_MODE` are indistinguishable in the response so the mapping cannot be probed. |
| D22 | Two token systems coexist: V1 keeps its single-key `JWT_SECRET`, while V2 uses a **per-portal** signing key, key id, audience and `portal` claim. The portal claim is checked even when the signature verifies. | 2026-11-20 | A shared key cannot express "this token may only be used by this portal"; a key-reuse misconfiguration or a leaked key would otherwise cross portals. V1 is untouched because `/api/v1` is frozen. |
| D23 | One process serves `/api/v1` and `/api/v2` on one HTTP server and one `PORT`. `PORTAL_MODE` gates which facades are mounted, `all` is refused in production, and the admin facade is refused unless `isAdminIngressPrivate()`. Port 4000 is reserved for a `PORTAL_MODE`-scoped instance (including admin). | 2026-11-20 | The realtime transport attaches to a single `http.Server`, so a second in-process listener would fragment the socket layer. Supersedes the plan's "API 4000 alongside 3000" for the shared process. |
| D24 | DTO minimization is enforced at the contract level: riders never receive medicine names, generic names, prescriptions or DDI data; pharmacists never receive customer phone numbers or full address/geo; customers receive **stock buckets** rather than exact on-hand or reserved counts. | 2026-11-20 | Health data and exact stock counts are the two leaks that matter most here; a bucket is enough for the customer decision and leaks nothing about supply. |
| D25 | A provider that is not configured throws `PROVIDER_NOT_CONFIGURED` (503) rather than returning a stubbed success, and an unconfigured provider is fatal at boot in production. | 2026-11-20 | A mock that looks like a working integration is the failure mode that ships broken payments. |
| D26 | Migrations are additive, idempotent and **dry-run by default**; nothing runs on server boot, and production mutation requires an explicit authorization, a backup and a rollback plan. | 2026-11-20 | Plan guardrail 5. The runner records applied ids in a ledger so a re-run resumes instead of replaying. |
| D27 | Clinical capabilities (`prescription.review`/`.approve`/`.reject`, `ddi.acknowledge`, `emergency.confirm`) are pinned to the `pharmacist` role inside the permission guard, not only in the role matrix — `store_staff`, `admin` and `super_admin` are refused. | 2026-11-20 | A future edit to the capability matrix must not be able to hand prescription approval to a non-pharmacist. Required by the Drugs & Cosmetics Act posture. |

---

*This file is the single source of truth for all architecture, UX and product decisions made during the 10-phase build. Add new entries with date, ID, and rationale. Never silently drop a MUST requirement.*
## Pharmacist implementation decisions

- Separate `apps/pharmacist`, same server/shared source and database; pharmacist facade process owns no duplicate domain sweepers.
- Approved pharmacy and independently approved clinical role are different checks. Staff never self-promote; private super_admin approves registration through an audited handoff. Additive legacy migration withholds clinical privileges and rejects missing/global store scope.
- Keep existing consumer reservation-before-review behavior; transactional shared pharmacist commands bind approval to the current basket. Do not change payment/consumer ownership or silently migrate prior reviews.
- REST polling is shipped; unrevocable token-only pharmacist sockets are disabled. Emergency, partial fulfilment, shortage public rollout and rider handover remain blocked pending owning contracts and Guide rules.
- Receipt storage excludes invitation secrets. Reinviting a pending member rotates the one-time link; other statuses cannot be reactivated this way.
- Plain React forms and CSS retain existing lightweight app conventions instead of adding redundant form/state/UI dependencies; shared Zod validates the API. Font names have local fallbacks.
