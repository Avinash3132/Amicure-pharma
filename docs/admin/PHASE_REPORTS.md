# Eight-phase implementation report

Source: saved `04_Admin_Private_Prompt.pdf`. Baseline: consumer master `3181fe4`. Date: 19 December 2026. All work is on a new feature branch; no merge or deployment is part of this delivery.

| Prompt phase | Implemented in this branch | Remaining gate |
|---|---|---|
| 1 — Private ingress and authentication | Separate app; admin-mode API; network/origin/audience checks; invited password + TOTP; revocable rotating sessions; two-person recovery; consumer admin entrypoints removed | Real private ingress verification; external sign-in email alerts; independent security review |
| 2 — Partners, riders and staff | Shared pharmacy review/approval/suspension; related legacy staff suspension; administrator invitations/suspension/recovery | Rider onboarding/credential service absent; individual staff migration/governance UI not implemented |
| 3 — Catalog, DDI, zones | Catalog edits and CSV preview/import; provenance; paise boundaries; DDI licensed-data gate; super-admin flags with release blockers | Licensed clinical dataset, schema/clinical-owner approval and real import review |
| 4 — Orders, emergency and dispatch | Read-only shared order/payment/timeline inspection; exception filters; audited review/escalation requests | Actor-aware execution adapter, emergency sourcing, dispatch and rider services |
| 5 — Finance, refunds, cash | Shared ledger inspection; provider snapshot comparison; capped refund-review requests with no ledger mutation | Actual refund/cancellation workflow, cash ledger and settlements, finance sign-off |
| 6 — Audit, privacy, security | Transactional mutation audit; limited DTOs; bounded CSV; session/account controls; no admin clinical/OTP actions | Approved retention and WORM infrastructure, production backup/restore and monitoring evidence |
| 7 — Shortages, metrics, runbooks | Real order/payment/partner counts; IST daily chart; visible dependency readiness; deployment/rollback runbook | Pharmacist shortage signals, real dispatch/ageing/SLA metrics and pilot rules |
| 8 — Integration and release | Separate build/branch/ZIP; integration suite, UI smoke script, consumer/shared regression checks and CI | See VERIFICATION.md; provider/device/private-ingress testing, dependency remediation and final human production approval |

A working screen is not a completed business integration. Every unresolved dependency is visible in Operations readiness. No row above is a production-release certification.

## Decisions

- Keep the existing workspace layout (`client`, `server`, `shared`) and add only `apps/admin`; do not move the consumer app or fork the backend.
- Use invited email/password identity with TOTP. The current notification abstraction has no email identity delivery integration; an invented OTP/email service is not introduced. Password authentication is an explicit alternative to the prompt's login-delivery design.
- Preserve the existing token issuer/audience implementation and add admin session persistence. Admin keys are distinct. No broad parent-domain cookie or shared browser session.
- Require replica-set transactions for fail-closed operational audit, version checks and durable idempotency; no standalone database fallback that drops these guarantees.
- Do not call the customer-owned cancellation/refund methods as an administrator or mutate shared state directly. Review queues are honest interim workflows until an actor-aware domain command exists.
- Keep all existing release-blocked zone features off. The 15-minute stale-order view is an investigation filter, not an approved SLA or penalty rule.
- Use REST polling without an admin socket until the shared realtime layer can enforce admin session revocation and minimization. Do not register an unaudited admin broadcast channel.
- UI fixtures and ephemeral test accounts exist only in tests; the production app has no sample-data or login bypass mode.
