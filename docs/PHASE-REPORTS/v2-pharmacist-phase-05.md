# Pharmacist phase 05 — Emergency sourcing

Status: **BLOCKED — flag remains off**

Readiness clearly identifies emergency sourcing as unavailable. No routine order splitting, unsupported reason list, automatic substitution or clinical admin override was added.

Open dependencies: Guide-defined reasons/limits/deadlines, legal review, emergency-service notice approval, consumer consent and rider orchestration are missing. No happy-path success is claimed.

Implementation: `apps/pharmacist`, `server/src/modules/v2/pharmacist`, `server/src/modules/v2/orders/pharmacist.commands.ts`, and `shared/src/v2/pharmacist.ts`. API/operational handoff: `docs/pharmacist`. Validation evidence: `docs/pharmacist/VALIDATION.md`. No original source PDF was changed.
