# Pharmacist phase 07 — Workspace resilience

Status: **Implemented REST baseline**

Responsive light/dark/system console, query invalidation/refetch and 20-second polling, optional sound/title badge, local theme only, scoped activity history. Network-only service worker; no patient/stock/session data cached offline. Browser access is reset after session rejection.

Open dependencies: Pharmacist sockets remain disabled until session lifecycle and durable events are available. Full PWA install/device/notification behavior and real screen-reader validation are pending. Requested font families fall back to local system fonts; no remote font tracking added.

Implementation: `apps/pharmacist`, `server/src/modules/v2/pharmacist`, `server/src/modules/v2/orders/pharmacist.commands.ts`, and `shared/src/v2/pharmacist.ts`. API/operational handoff: `docs/pharmacist`. Validation evidence: `docs/pharmacist/VALIDATION.md`. No original source PDF was changed.
