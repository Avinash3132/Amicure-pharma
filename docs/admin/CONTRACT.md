# Additive admin contract — v2-admin-1

The consumer-owned `docs/v2/SHARED-BACKEND-CONTRACT.md` remains authoritative for commerce, money, states, portal token audiences and clinical boundaries. This supplement does not change customer routes or state enums.

## Routes

All paths below are relative to `/api/v2/admin`. Every path, including authentication, requires the private ingress. Mutations additionally require the exact configured Origin. JSON uses the shared V2 error envelope. Unknown routes fail closed.

| Route | Permission / behavior |
|---|---|
| POST /auth/login | Invited/enrolled account password + TOTP or single-use recovery code |
| POST /auth/enrollment, /auth/enrollment/complete | Unexpired single-use invitation, enrollment verification |
| POST /auth/refresh, /auth/logout | Opaque, rotated host-only refresh cookie |
| GET /me, /overview, /readiness | Live admin session |
| GET/POST /medicines; PATCH /medicines/:id | Operational admin; MRP input is integer paise |
| POST /medicines/import/preview, /medicines/import | 1–500 validated records, max 1 MB body, transactional commit |
| GET /pharmacies; PATCH /pharmacies/:id/status | Versioned licence review / suspension |
| GET /orders, /orders/:id | Minimized V2 operational data; no raw prescription, address or delivery OTP |
| POST /orders/:id/requests; GET /requests | Durable review requests only; `executed:false` |
| GET /payments; POST /payments/:id/reconcile | Shared ledger, read-only provider snapshot comparison |
| GET /zones; PATCH /zones/:id/flags | Read for admin; write for super_admin, subject to release blockers |
| GET /audit, /audit/export | Allowlisted fields; export bounded to 5,000 records; CSV formula neutralization |
| GET /sessions; DELETE /sessions/:id | Own sessions only |
| GET /accounts; POST /accounts/invite; PATCH /accounts/:id/status | Super admin; no self suspension |
| POST /accounts/:id/recovery; GET /recovery-requests; POST /recovery-requests/:id/approve | Two other active super admins; target cannot authorize own recovery |

The listing cursor is a Mongo ObjectId, max limit 100. Order search expects a full ObjectId. Audit supports exact action/portal/actor and ISO date bounds. UI uses action/portal filters. CSV is a bounded investigation export, not a backup.

## Concurrency and identity

Catalog mutations/import, pharmacy status, zone flags, account status and review requests require `Idempotency-Key`. The key is scoped by actor, operation and resource; changed payload reuse returns conflict. Mutation, durable receipt and corresponding audit commit in one Mongo transaction. Version fields reject stale writes. Authentication commands instead use single-use invitation/TOTP/recovery tokens or refresh CAS. Provider comparisons are read-only and can create additional audit snapshots on retry.

Admin identities and refresh sessions use additive `V2Admin*` collections, mirroring the consumer's existing portal-qualified collection approach. There is no automatic migration of legacy `users` admin accounts. Bootstrap closes permanently after the first invitation, and existing admin sessions are checked against live account/session state on every request. V1 admin bearer access is denied outside isolated regression tests; the old privileged route groups are off by default.

TOTP secrets are encrypted with a separately configured authenticated-encryption key; passwords use salted scrypt, recovery/invitation/refresh tokens are hashed. Tokens and setup keys are never stored in browser persistence. In-memory access tokens use the existing backend issuer and admin audience/key. Lost encryption keys require controlled account recovery; do not rotate them without a re-encryption/re-enrollment plan. No secret values are logged by API code.

## Ownership and release status

No endpoint edits clinical decisions, marks a delivery complete, reads handover OTPs, changes captured/refunded balances or enables a release-blocked feature. Missing rider/cash/emergency/shortage services are represented by readiness records, not fabricated successful endpoints. The contract's namespace `/admin` remains reserved but is not registered; current transport is REST polling.

Review requests currently remain `PENDING_REVIEW`; there is no pretend “execute” or “resolved” action. Their downstream execution, closure and reconciliation acknowledgments need integration with the owning service before a production finance rollout.
