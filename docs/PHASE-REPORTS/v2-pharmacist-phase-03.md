# Pharmacist phase 03 — Prescription review

Status: **Implemented; provider release blocked**

Oldest-first review queue, exclusive five-minute lease, audited signed-file link, item checklist and review binding to current version/basket/dataset. Unknown coverage requires independent verification; severe findings require explicit acknowledgement. COD and online-payment next states are distinct.

Open dependencies: No licensed clinical dataset or live storage adapter is bound. Tests use marked synthetic data only. Review of the decision UI with practising pharmacists and real private-file interoperability remains required.

Implementation: `apps/pharmacist`, `server/src/modules/v2/pharmacist`, `server/src/modules/v2/orders/pharmacist.commands.ts`, and `shared/src/v2/pharmacist.ts`. API/operational handoff: `docs/pharmacist`. Validation evidence: `docs/pharmacist/VALIDATION.md`. No original source PDF was changed.
