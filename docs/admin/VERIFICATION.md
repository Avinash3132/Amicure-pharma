# Verification record

Recorded 19 December 2026. Baseline consumer commit: `3181fe4`. No production database, payment, message delivery or deployment was used.

## Checks

- `npm run lint`: passed across consumer, server, shared and admin.
- `npm run typecheck`: passed across all workspaces.
- `npm run build`: passed; admin builds independently. The existing consumer bundle still produces its >500 kB advisory.
- `npm run check:boundaries`: passed (cross-portal imports, credential storage pattern and public admin routes).
- Consumer tests: 31 passed. The old admin dashboard redirect assertion now expects the public home route.
- Shared contract tests: 57 passed.
- Server suite: all 402 tests passed across 46 suites. Legacy tests now require removed public admin/audit routes to return 404 while preserving privilege-escalation and audit-record assertions.
- Admin integration: 15 passed with an actual ephemeral MongoDB 7.0.24 replica set, HTTP handlers, indexes and transactions. Covers private origin/audience/session checks, MFA/recovery, refresh reuse, idle/absolute expiry, account suspension, atomic audit rollback, version/idempotency conflicts, imports, minimized order DTOs, review-only finance and rate limits.
- The reduced ZIP was extracted into a separate directory; `npm ci --ignore-scripts` and build were checked there. The reduced-source install and build passed.

- Browser UI smoke: all 10 inspected desktop/mobile/light/dark states passed with zero axe WCAG A/AA violations, no page errors and no horizontal page overflow. Catalog creation payload, session restoration and logout passed using test-only network fixtures. Manual screenshot inspection was also performed. This is not a full real-device or end-to-end provider certification.

## Test environment notes

The workspace does not expose CPU topology required by MongoDB 8.2.6, and disallows local Unix sockets. The supported test override `MONGOMS_VERSION=7.0.24` and `--nounixsocket` allow real database tests over TCP without changing runtime application authorization. Transactions are not mocked.

UI browser tests use test-only API network fixtures. They verify rendering/navigation/form payloads, not real providers or shared-domain execution. The local Chromium launcher was absent; a separately installed browser binary was used for verification and is not shipped in the repository or ZIP. The CI smoke script uses Playwright's installed browser.

## Dependency findings and remaining release gates

`npm audit --omit=dev` reported 13 advisories in the resolved application dependency graph: 2 critical, 6 high, 5 moderate. These include existing Mongoose/MongoDB driver, realtime, router, Zod and queue dependencies. Several fixes require major framework/library upgrades; no untested wholesale migration was included in the admin feature. Review and remediate these before production. Request-body limits, strict schemas, explicit query/projection allowlists and private ingress reduce exposure but do not close these advisories.

No independent penetration test, production network isolation proof, legal/retention approval, external sign-in email delivery, real provider financial mutation, dispatch or mobile-device certification has been completed. Deployment must remain gated. Do not interpret unit tests or a built interface as production approval.
