# Pharmacist phase 06 — Shortage intelligence

Status: **Implemented aggregation; rollout blocked**

Unavailable reports produce deduplicated non-PII store/medicine/hour facts. Hourly aggregation recomputes stable buckets and supports retry; manual/shared-worker entry point supplied. Own-store read endpoint is guarded by FLAG_SHORTAGE.

Open dependencies: No consumer-search event feed, configured production scheduler, approved retention/freshness thresholds or enabled shortage rollout. STOCK_CONFLICT contract exists but automatic stock-conflict ingestion needs the shared inventory owner.

Implementation: `apps/pharmacist`, `server/src/modules/v2/pharmacist`, `server/src/modules/v2/orders/pharmacist.commands.ts`, and `shared/src/v2/pharmacist.ts`. API/operational handoff: `docs/pharmacist`. Validation evidence: `docs/pharmacist/VALIDATION.md`. No original source PDF was changed.
