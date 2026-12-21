# Pharmacist phase 08 — Integrated release verification

Status: **Local validation; production BLOCKED**

Replica-set integration tests exercise real state transitions, stock races, scopes, sessions, review gates and shortage replay. Browser fixtures exercise UI forms, routes and accessibility; full repo checks and reduced ZIP build are recorded separately in VALIDATION.md.

Open dependencies: Provider, legal, cross-portal staging, real-device, backup/restore and production private-ingress checks have not been completed. Do not label this release production-ready. Phase completion reports do not imply external approvals.

Implementation: `apps/pharmacist`, `server/src/modules/v2/pharmacist`, `server/src/modules/v2/orders/pharmacist.commands.ts`, and `shared/src/v2/pharmacist.ts`. API/operational handoff: `docs/pharmacist`. Validation evidence: `docs/pharmacist/VALIDATION.md`. No original source PDF was changed.
