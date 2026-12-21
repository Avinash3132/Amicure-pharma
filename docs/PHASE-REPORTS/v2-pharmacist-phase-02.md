# Pharmacist phase 02 — Inventory and freshness

Status: **Implemented; policy partial**

Own-store explicit DTOs, catalog search, versioned physical stock edits, reserved-quantity invariant, exact integer-paise API and physical verification command. Existing shared Inventory model and primitives remain authoritative.

Open dependencies: Low-stock uses the existing V1 threshold of five units. Configured freshness duration requires an approved policy; absent policy only identifies never-verified stock. Cross-portal stock socket subscriptions/outbox remain pending.

Implementation: `apps/pharmacist`, `server/src/modules/v2/pharmacist`, `server/src/modules/v2/orders/pharmacist.commands.ts`, and `shared/src/v2/pharmacist.ts`. API/operational handoff: `docs/pharmacist`. Validation evidence: `docs/pharmacist/VALIDATION.md`. No original source PDF was changed.
