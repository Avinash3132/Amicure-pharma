# Pharmacist facade — v2-pharmacist-1

Prefix `/api/v2/pharmacist`; trusted pharmacist Host, exact configured Origin on mutations. JSON errors use the existing V2 contract. Access JWTs stay in memory; refresh uses `__Host-amicure-pharmacist-refresh`, Secure, HttpOnly, SameSite=Strict, Path=/, no Domain. Fifteen-minute access tokens, seven-day absolute session lifetime, rotated refresh and family-scoped reuse revocation. Account, role, clinical approval, store status and session are read on each authenticated request. The existing portal JWT authority remains the only signing implementation.

| Method / suffix | Contract / behavior |
| --- | --- |
| POST `/auth/request-otp` | `{phone,purpose:login\|application}`; generic login challenge response; SMS provider required |
| POST `/auth/verify` | `{challengeId,code}`; access token + masked account DTO; refresh cookie only |
| POST `/auth/refresh`, `/auth/logout` | Origin-checked cookie rotation / revocation |
| POST `/applications` | `{challengeId,code,application}`; strict shared application schema; Idempotency-Key; pending store and owner staff account |
| POST `/invitations/accept` | `{token,challengeId,code}`; matching invited phone required |
| GET `/me`, `/application` | Own account/store status; pending store permitted |
| POST `/application/evidence` | Owner only; `{contentBase64,mimeType}`; 1 KB–8 MB PDF/JPEG/PNG signature validation; private provider required |
| GET `/overview`, `/readiness` | Own-store counts and dependency readiness; active store required from here onward |
| GET `/inventory?q=&cursor=` | Up to 50 rows, explicit own-store quantities/price/version/freshness DTO |
| GET `/catalog?q=` | Up to 30 matching active, non-test catalog items; no cross-store quantities |
| POST `/inventory` | `{medicineId,onHandQty,pricePaise,version?,reason}`; existing row requires `__v`; quantities cannot fall below reservations |
| POST `/inventory/:id/confirm` | `{version,reason}`; physical verification timestamp only |
| GET `/orders?state=&cursor=`, `/orders/:id` | Oldest ObjectId first (creation order), 50-row pages; no customer phone/address/payment secrets/delivery OTP |
| POST `/orders/:id/claim` | Pharmacist only; `{version}`; exclusive five-minute lease bound to prescription, store, reviewer and order version |
| POST `/prescriptions/:id/view` | Pharmacist only; `{leaseToken}`; audit then private signed URL (five minutes); no public object URLs |
| POST `/orders/:id/review` | Shared `PharmacyReviewSchema`; current version/lease, viewed record, checklist, dataset version, independent verification and severe acknowledgement |
| POST `/orders/:id/transition` | `{version,action:accept\|pack\|reject,reason}`; state/payment/Rx/reservation gates; atomic effects |
| POST `/orders/:id/unavailable` | `{version,medicineIds,reason}`; audited escalation + deduplicated non-PII shortage facts, no partial fulfilment execution |
| GET `/staff`; POST `/staff/invite`; POST `/staff/:id/suspend` | Owner only; invite `{name,phone}`, suspend `{version,reason}`; no clinical grants; session revocation |
| GET `/history` | Latest 100 store-member pharmacist audit records; operational notes only |
| GET `/shortages` | Own-store aggregates only; blocked while shared FLAG_SHORTAGE rollout is off |

Mutation receipts require actor/resource-bound `Idempotency-Key` (inventory, application, invitations, suspension, order review/transition/unavailable/confirmation). Changed payload with a used key fails; replay returns the committed result. Invite secrets are deliberately excluded from receipts and returned once. Claim/view are expiring audited actions rather than durable state-command receipts. Evidence files use unique private keys; upload retries may create orphan objects requiring storage lifecycle cleanup.

## Private-admin handoff

These endpoints exist only in the authenticated private-admin router:

- `GET /api/v2/admin/pharmacist-accounts`: bounded account/registration/masked-phone queue.
- `POST /api/v2/admin/partner-applications/:storeId/evidence`: audited short-lived private verification-document URL.
- `PATCH /api/v2/admin/pharmacist-accounts/:id/credentials`: super_admin only, Idempotency-Key, `{version,clinicalApproved,evidenceVerified,reason}`. Approval requires submitted registration and explicit independently verified evidence. It changes role to pharmacist, or back to store_staff on revocation, increments version and revokes all pharmacy sessions for that account. It does not approve/reject any patient prescription.

Store approval remains the existing admin Pharmacy command; it does not grant clinical permissions. Admin neither views patient prescriptions through this handoff nor supplies clinical decisions.

## Shared persistence and events

Existing `Inventory` quantities and rupee `price` remain canonical; the pharmacist DTO converts to/from integer paise. Existing V2Order, V2Prescription, V2Payment and DeliverySlot remain canonical. New prescription metadata (`reviewedBasketHash`, `reviewedDatasetVersion`, `clinicalVerified`, `severeAcknowledged`) is additive and tied to the exact reviewed item IDs and quantities.

New models: V2PharmacyAccount, V2PharmacySession, V2PharmacyChallenge, V2PharmacyRate, V2PharmacyReceipt, V2PartnerApplication, V2PharmacyReviewLease, V2NormalFulfilmentLeg, V2ShortageEvent and V2ShortageSignal. Account unique `(phone,portal)`; application unique store; lease unique prescription; normal leg unique order; shortage signal unique `(storeId,medicineId,bucket)`; session/challenge/rate TTL indexes. Normal leg materializes on acceptance/rejection and tracks packing; it is not an emergency or delivery leg scheduler.

Order mutation, inventory release/commit, slot release, leg status, Rx review, receipt and audit run in one Mongo transaction. Existing customer order events are emitted after commit. A durable event outbox and pharmacist socket session lifecycle are pending; REST reads recover state. The consumer's existing pre-review reservation behavior is preserved; this branch does not introduce another reservation/payment engine or change checkout totals.

## Isolation matrix

| Caller | Pharmacist API on pharmacy host | Other portal prefix / host | Clinical commands |
| --- | --- | --- | --- |
| Anonymous | Application/OTP only | Existing portal policies | Denied |
| Active store_staff session | Own active store operations | Denied by mode/host/audience | Denied |
| Approved pharmacist session | Own active store operations | Denied by mode/host/audience | Owned, versioned leased review only |
| Customer / rider / admin token | Denied | Only its own authenticated facade | Denied here |
| Revoked session / suspended account or store | Denied | No inherited access | Denied |
| Pending store session | Profile/application/evidence only | Denied | Denied |

No pharmacist Socket.IO namespace is mounted. No browser-requested role, pharmacy ID or forwarded host grants authority. The dedicated pharmacist facade returns 404 for every legacy V1 route. Legacy V1 order collections remain separate from V2; no new route mutates a V1 order. Existing V1 public routes require a separate coordinated deprecation/cutover audit before production release.
