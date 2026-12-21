# Pharmacist phase 04 — Normal fulfilment

Status: **Implemented; handoff partial**

Store-scoped acceptance/rejection/packing extend the shared order core. Mongo transactions protect order, stock, reservation/slot release, normal-leg metadata, receipt and audit. Concurrent packing consumes stock once. Unavailable-item reports are audited; captured rejection records refund due.

Open dependencies: Customer-consented partial fulfilment, finance execution, rider pickup codes and ETA are not implemented by this branch. No pharmacist action can mark delivered or collect COD. Normal legs materialize on acceptance/rejection; no migration invents delivery assignments.

Implementation: `apps/pharmacist`, `server/src/modules/v2/pharmacist`, `server/src/modules/v2/orders/pharmacist.commands.ts`, and `shared/src/v2/pharmacist.ts`. API/operational handoff: `docs/pharmacist`. Validation evidence: `docs/pharmacist/VALIDATION.md`. No original source PDF was changed.
