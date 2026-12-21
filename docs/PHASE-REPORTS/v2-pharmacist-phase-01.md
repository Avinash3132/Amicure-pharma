# Pharmacist phase 01 — Audit, onboarding and access

Status: **Implemented with dependencies**

Audited existing consumer order/inventory/provider contracts and the pharmacist PDF. Added separate app/facade, OTP/session/application flows, owner staff invitations and private-admin credential handoff. Pending stores cannot operate and clinical permissions cannot be self-assigned.

Open dependencies: SMS/private storage provider binding, real credential verification, HTTPS cookie tests and migration approval remain external. The V2 Guide/build plan was not supplied. Legacy accounts are not silently migrated.

Implementation: `apps/pharmacist`, `server/src/modules/v2/pharmacist`, `server/src/modules/v2/orders/pharmacist.commands.ts`, and `shared/src/v2/pharmacist.ts`. API/operational handoff: `docs/pharmacist`. Validation evidence: `docs/pharmacist/VALIDATION.md`. No original source PDF was changed.
