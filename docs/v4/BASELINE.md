# Integrated V4 baseline

The private admin branch at 9a290cb contains the pharmacist foundation at ad839b3. The consumer branch at 7bd465d and the delegated rider branch at 8045d12 were already ancestors of master at 9a0661d. This release combines both lines in integration commit 9d0f77deaa3ec82bcbee5ea142962a45e0b586be and retains the four portal facades.

Four consumer training models overlapped governed collection names (OCR job, consultation, consent grant and chat message). Those consumer adapters now use a Training prefix. Existing ambiguous historical rows are not migrated or trusted. Reconcile their provenance before attempting a data backfill. Pharmacist training IDs do not authorize a V2 order, an assigned conversation or a V3 review. The V3 foundation regression suite covers credential suspension, assigned chat, revoked record access and amendment invalidation.

Community work is a local pilot. A provider-confirmed visit and a patient-selected order require a bound consultation before an incoming prescription reaches governed review. The rider branch keeps logistics metadata and independent pickup evidence. When package-to-order coverage is ambiguous, custody stays on hold.
