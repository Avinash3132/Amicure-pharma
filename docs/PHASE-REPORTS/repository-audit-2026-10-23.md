# Amicure Pharma: 10-Phase Repository Audit

**Reviewed:** 2026-10-23  
**Scope:** Compare `AMICURE_PHARMA_BUILD_PROMPT.md` with the files present in this checkout and run available quality checks. This is a repository-evidence review, not a production security certification.

## Phase-by-phase findings

| Phase | Status | Evidence and remaining work |
|---|---|---|
| 1. Foundation, contracts and risk spikes | Partial | The five planning documents and monorepo manifests are present. Only six of the ten required wireframes exist; the orders, pharmacy-console, review-console and admin wireframes are missing. The referenced `scripts/` directory (including `check-brand`, seed, and load scripts) is absent. |
| 2. App shell, backend foundation and authentication | Partial | React routes, layouts, login, auth routes and theme state exist. The customer header/theme controls/navigation were completed in this task, and the first-use theme is light. The required phase-02 report is absent, and the server source has no audit writer, typed event bus or queue/worker implementation. |
| 3. Medicine catalog and search | Partial | Medicine API, catalog/search/detail pages and admin catalog UI exist. A development-only mock now serves the 50-record test fixture with search, Rx filtering, cursor pagination, details, and a clearly labeled illustrative photo. The server-side test suite and verified licensed master-data import evidence are still absent. |
| 4. Pharmacies, nearby search and inventory | Partial | Pharmacy and inventory models, routes and UI exist. The storage adapter, maps adapter and concurrency test files referenced by the report are absent. |
| 5. Cart, order creation and delivery slots | Partial | Cart, checkout, order and delivery UI/modules exist. No cart-validation module or server test suite is present. The checkout previously defaulted to PIN 400001 while validating against 211001; that customer-facing mismatch is fixed in this task. |
| 6. Prescriptions and pharmacist review | Incomplete | A client uploader and pharmacist console screen exist, but there is no prescription API/storage/review module in `server/src`; upload privacy, review authorization and the Rx gate therefore cannot be verified. |
| 7. Pharmacy dashboard, lifecycle and notifications | Incomplete | Console order screens exist, but the server has no notification worker/subscriptions or reservation-expiry worker, and no server lifecycle tests are present. |
| 8. Payments and reconciliation | Incomplete | Checkout/payment-confirmation UI exists, but the server source has no payments or webhook module and no reconciliation job or tests. |
| 9. Admin, audit, hardening and re-route | Partial | Admin screens, including an audit-log screen, exist. The server has no audit/admin/refund/re-route module in this checkout; backend authorization and audit behavior cannot be verified. |
| 10. E2E, security, load and pilot readiness | Incomplete/unverified | Some compliance and readiness documents exist, but the phase report references E2E, security and load test files that are absent from this checkout. There are no server test files, so the reported server test counts and launch decision could not be reproduced. |

**Overall:** This checkout is not verified as complete or pilot-ready. The historical completion reports should not be used as evidence for missing code paths or production approval. Human approvals, provider credentials, licensed datasets, external penetration testing and staging checks remain separate requirements.

> **Closure note (2026-11-29).** The gaps recorded in the table above have since been closed on the
> source tree and re-verified: the referenced `scripts/` (check-brand, seed, load, test-mongo), the
> audit writer, the prescription / payments / admin / re-route server modules, the server test
> suites, the missing wireframes and the phase-02 report are all now present. Two behavioural gaps
> were implemented (unpaid-hold expiry V1-605; inventory commit-at-PACKED FR-INV-04) and the docs
> were reconciled against the real modules (`DeliverySlot`, `V1WebhookEvent`, `AuditRecord`; no
> BullMQ/event bus). See the [all-phase implementation status](./implementation-status-2026-11-29.md)
> for the per-phase evidence and the current quality-gate run, and [docs/PROGRESS.md](../PROGRESS.md)
> for the updated ticket tables. Environment-bound items (independent pen-test, browser Playwright,
> production-like load, real partner onboarding, licensed datasets) remain open and are not claimed.

## Follow-up implementation (2026-10-23)

- Added a Vite `serve`-only medicines mock backed by `data/medicines.demo.json`. It supports search, Rx filtering, cursor pagination and detail lookup, and is excluded from production builds.
- Aligned the medicine search route and response with the client/API documentation. Corrected boolean parsing so `rxRequired=false` remains false, and exposed pagination totals.
- Added a local Unsplash medicine blister-pack photo to demo results. Cards and details identify demo records; the detail image is explicitly illustrative, not actual product packaging, and the detail page warns that catalog details and prices are unverified.
- Set the shared and server TypeScript build configurations to emit package output; build commands had previously succeeded without producing the `dist` files their package metadata and server imports require.
- Google Maps was not added: it is optional for the demo, the Maps key is unset, and the existing nearby flow retains its coordinate fallback.

### Follow-up verification

- `npm run typecheck:client` — passed.
- `npm run typecheck:shared` — passed.
- `npm run typecheck:server` — passed after building the shared package.
- `npm run test:client` — passed, 27 tests.
- `npm run test:shared` — passed, 2 medicine-query schema tests.
- `npm run build:client` — passed; Vite still reports the existing large-chunk warning (707.42 kB main entry; 198.75 kB gzip).
- `npm run build:server` — passed.
- Vite development smoke check — listing, cursor pagination, name search, `rxRequired=false`, medicine detail and the local JPEG all returned expected responses.
- ESLint remains unavailable because this checkout has no ESLint configuration. There is still no server test suite.

## Changes completed during this review

- Replaced the opaque logo asset with the supplied transparent PNG. It measures 768 × 768 (1:1); alpha ranges from 0 to 255, with 589,762 of 589,824 pixels transparent. Visible colors are dark green, approximately `#003030` and `#004030`. Dark mode uses the existing CSS filter to render the mark white without changing the source asset.
- Set first-use theme initialization to light and apply it before React renders. Added a customer header with logo, search and light/dark control, and aligned the bottom navigation to Home, Orders, Cart and Profile.
- Corrected customer pilot-zone copy, checkout postal-code validation/defaults, and nearby-pharmacy coordinates to match the documented Prayagraj `211001` zone.
- Removed the unsupported order-count claim and placeholder social links from the hero.

## Verification run

- `npm run typecheck:client` — passed.
- `npm run test:client` — passed, 27 tests.
- `npm run build:client` — passed. Vite reported the existing large-chunk warning (695.06 kB main entry; 194.11 kB gzip).
- `npm run lint` — failed before linting because no ESLint configuration file exists.
- `npm run test` — failed after 27 client tests because Vitest found no server test files.
- `npm run typecheck` and `npm run build` — initially failed in the server workspace because declared server dependencies were not installed. Re-run after dependency restoration before treating either gate as verified.
- Browser inspection — customer home rendered, and the theme control toggled the document into dark mode. The medicines request returned HTTP 500 while no backend server was running.

## Required next work

Implement and test the missing backend features phase by phase, add the absent scripts and wireframes, restore a real ESLint configuration, and rerun the complete gates. Do not claim production readiness until the E2E/security/load requirements and human-owned approvals are evidenced.
