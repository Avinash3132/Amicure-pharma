# Amicure healthcare contract 3.0

The source of truth for schemas is `shared/src/healthcare-v3.ts`. The private administrator manages operational policy through the existing authenticated admin facade. The clinical, rider and customer identities remain separate.

| Domain | Authoritative data and command rules |
| --- | --- |
| Prescription | Existing V2Prescription, V2Order and stock reservation. Immutable V3 Rx revisions bind patient, order, store and basket. The existing pharmacist decision creates the signed review when a revision is present. An amendment invalidates the old review and lease. Accept and pack recheck identity, expiry and exact coverage. Legacy V2 rows retain their existing rules. |
| OCR | Job unique per Rx revision and extraction number. Patient may enqueue only a bound, pending order. The worker takes a timed lease, fences stale writes and records a private derived object. Retry creates a separate extraction. Quarantine, escalation and reprocessing never change the prescription decision. |
| Handoffs and chat | V3HandoffThread is the ticket and thread identity. Patient ownership comes from a live customer session. The pharmacist must hold current credentials and store assignment. Claim, transfer back to queue and resolve compare versions. Sends are idempotent per author, thread and key. Reading checks scope again. GET messages returns at most 30, newest first, before an optional message ID. |
| Local health records | V3HealthRecordRevision separates patient-reported entries from provider documents. Grants bind grantee, patient, dispensing purpose, assignment, allowed read action, record IDs, validity and revocation. V2 communication preferences grant no record access. A private access log records allowed and denied reads. No customer ABHA identity or external data is created. |
| Clinicians | V3Credential owns verification evidence, reviewer and expiry. Doctor credential IDs do not give portal login. An independently reviewed pharmacy credential updates V2PharmacyAccount and revokes its sessions transactionally. No historical doctor or pharmacist is backfilled. |
| Consultations | V3Consultation holds provider reference, patient, doctor and state. The private provider interface defines directory, availability, join, cancellation, booking and signed-event verification. Completed consultation, active doctor, patient and document binding are checked by the amendment consumer. Production provider transport remains unavailable. |
| Knowledge | Versions are unique per key, locale and edition. Import, independent review, publication, retraction and restoration are distinct. A locale has at most one published edition per key. Only a fresh published edition supplies an answer. Care records and transcripts never enter the general knowledge store. |
| Events | The shared metadata envelope defines ID, schema version 3, type, entity, revision and time. Operational admin screens poll. Neither the admin stream nor rider payloads contain clinical content. Persistent socket delivery/replay is a separate integration gate. |

## Mount points and authority

The three new API prefixes end in `/healthcare/v3` under the private admin, customer and pharmacist V2 facades. They inherit host and portal identity resolution. The existing pharmacist training UI still uses its provisional `/clinical/v3` adapter. It is not a live source of shared patient records.

| Portal | Endpoints relative to prefix | Authority |
| --- | --- | --- |
| Admin | status, overview, jobs, credentials and evidence, knowledge, services, privacy and scoped case audit | Live private MFA session and specific account capability. No admin route serves patient documents or clinical chat. Commands check version, idempotency key, capability and audit inside a Mongo transaction. |
| Customer | contract, ocr, handoffs, assistant, records, consents, consent revocation, thread messages | Active account and unrevoked, unexpired customer session. Server resolves patient ID. Request keys required on record creation, enqueue of handoffs, FAQ escalation and sends. |
| Pharmacist | contract, handoffs, assignment, thread messages, thread-scoped record access | Verified live pharmacist session, approved store, bound order and current clinical assignment. |
| Rider | Existing operational facade on separate rider branch | No clinical route or patient record authority. The rider transition owner must consume the approval guard before V3 dispatch can be enabled. |

HTTP 400 identifies invalid data, 401 expired authentication, 403 denied scope or a disabled feature, 409 a stale version, incompatible replay or invalid state, and 503 an unavailable service. A client refreshes the authoritative row after a conflict. A command with a lost reply can retry using its original key and payload.

## Migration and rollback

Run the existing migration CLI against a development replica set, first dry-run and then apply. Migration 2026-12-27-healthcare-foundation-v3 creates additive collections and indexes only. Unique indexes are required before enabling writers. No backfill, record deletion, verification promotion or stock changes occur. For rollback disable V3 clinical flags and the admin module, drain workers, keep records and audit evidence, and restore the prior application version only after in-flight V3 orders have been reconciled. The schema rollback preserves data for re-enable. Never revert a production dispensing decision by deleting its proof.

Working interfaces also include a private extraction download for the current pharmacist holding a live, viewed prescription lease, a minimized clinical-evaluation failure list for knowledge reviewers and provider reconciliation counts for operations. Provider callbacks preserve the prior upload reference and invalidate current approval. A pharmacist needs a V3-governed, unexpired credential for V3 patient work.
