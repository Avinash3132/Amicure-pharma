# V2 Consumer — Phase 7 Report: Reminders, Consent and Channel Delivery

**Base commit:** `b375353bc808f6a1ad1335b35ffbf3c9a192bb9e` (2026-11-15), working tree (uncommitted).
**Date:** 2026-11-24
**Plan:** `docs/v2/PLAN-CONSUMER.md` §3 Phase 7
**Design impact:** none. No frozen page, route, component or token changed (D1/D2 honoured).
Additive wiring only: the facade answers the routes `ROUTE-MAP.md` §4.1 already lists for V2-C-07,
and the client gains only additive PWA assets (a web manifest, a shell service worker, one
`<link rel="manifest">` line and a production-only registration guard in `main.tsx`) — no existing
page, layout, component or token is modified.

---

## 1. Objective

Deliver the last consumer surface: **owned medicine reminders** scheduled from a schedule the
customer supplies, delivered on a **consented** channel with an honest fallback, together with the
**consent records** and **push device tokens** delivery depends on, and an installable **PWA shell**.

Four rules hold the surface together, all inherited from the rest of the V2 track:

1. **Owner-scoped by construction** — every read and write carries `customerId` in the query, so a
   foreign id answers `NOT_FOUND` rather than being read or edited.
2. **The server never suggests a dosage** — a reminder mirrors the schedule the customer supplied
   (`REMINDER_DOSAGE_POLICY`); `nextFireAt` is pure calendar arithmetic from that schedule.
3. **Delivery is idempotent by construction** — a fire is claimed by inserting its
   `(reminderId, fireAt)` event (`reminderFireKey`) *before* any send, so a restart or a retry drops
   the duplicate instead of sending twice.
4. **Nothing is invented** (D5) — an unavailable capability is reported as unavailable: no channel
   with a live target is an honest skip, and a value the Guide does not define is recorded as
   `UNRESOLVED` rather than filled in.

`FLAG_REMINDERS` gates the whole surface and is release-blocked on the FCM/WhatsApp/DLT provider
approvals and the consent text (B8), so in production the surface refuses with `FLAG_DISABLED`. The
scheduling and delivery machinery is complete and unit-verified; the **release** is not, and is not
claimed to be.

## 2. Delivered

### 2.1 Frozen contract — `shared/src/v2/reminder.ts`

The Phase 2 contract was already frozen and is unchanged except for one **additive type export**:
`ReminderSchedule` (the inferred type of `ReminderScheduleSchema`) was referenced by
`computeNextReminderFire` and imported by its own test but was never declared, so the build failed.
`export type ReminderSchedule = z.infer<typeof ReminderScheduleSchema>;` was added. No schema,
constant or behaviour changed; `V2_CONTRACT_VERSION` remains `v2-phase2`.

| Contents | Notes |
|---|---|
| `REMINDER_MAX_DAILY_TIMES = 6`, `ReminderScheduleSchema` | daily / weekday / every-N-days, up to six IST times, optional `endDate`; the weekday and every-N-days refinements are enforced by the schema |
| `REMINDER_STALE_DROP_MINUTES = 15` | a dose older than this is dropped, never delivered late |
| `REMINDER_SCHEDULING_TARGET_SECONDS = 60` | the published pickup target the sweeper interval is derived from |
| `REMINDER_QUIET_HOURS_IST = { start: 21, end: 8 }`, `IST_OFFSET_MINUTES = 330` | IST is a fixed +05:30 offset; the window wraps midnight |
| `REMINDER_CHANNEL_FALLBACK_ORDER = ["push","whatsapp","sms"]` | the only fallback order the server uses |
| `REMINDER_CHANNEL_CONSENT_PURPOSE` | channel → the consent purpose that must be granted (push/whatsapp/sms) |
| `computeNextReminderFire`, `isWithinReminderQuietHours`, `isStaleReminderFire`, `selectReminderChannel` | pure calendar / quiet-hours / staleness / selection helpers |
| `reminderFireKey`, `buildReminderMessage` | the durable idempotency identity and the discreet message |
| `REMINDER_USER_SAFETY_CAP = 50`, `REMINDER_USER_CAP_SOURCE = "UNRESOLVED"` | a defensive ceiling, explicitly **not** a Guide rule |
| `REMINDER_MESSAGE_COPY` + `REMINDER_MESSAGE_COPY_SOURCE = "UNRESOLVED"` | the discreet default body; it never carries a medicine name |
| `REMINDER_DOSAGE_POLICY`, `REMINDER_REORDER_LINK`, `REMINDER_PLATFORM_CAPABILITIES`, `LOCATION_COLLECTION_POLICY` | dosage is never suggested; a reminder link opens a reviewed cart and never places an order; platform background behaviour is *reported*, never promised |

Two values are deliberately **absent**: the approved reminder wording is Guide- and
provider-defined (B8), so only the discreet default is published, and the per-account reminder cap is
not Guide-sourced, so the ceiling is labelled `UNRESOLVED`.

### 2.2 Models — `server/src/modules/v2/customer/models.ts`

Four collections were appended, each with `portal` pinned to `CUSTOMER_PORTAL`:

| Model | Indexes | Purpose |
|---|---|---|
| `V2Consent` | unique `{ customerId, portal, purpose }` | one consent row per customer per purpose, so an upsert updates in place and never forks history |
| `V2DeviceToken` | unique `{ token }`, `{ customerId, portal, active }` | a push token identifies an installation; registration upserts and reassigns the owner |
| `V2Reminder` | `{ customerId, portal, createdAt: -1 }`, `{ paused, nextFireAt }` | the owned reminder; `nextFireAt` is precomputed |
| `V2ReminderEvent` | unique `{ reminderId, fireAt }` | the durable idempotency key for one fire — identical to `reminderFireKey(reminderId, fireAt)` |

### 2.3 Consent service — `server/src/modules/v2/customer/consent.service.ts`

| Function | Behaviour |
|---|---|
| `listConsents` | owner-scoped envelope, sorted by purpose |
| `upsertConsent` | one row per `(customer, purpose)`: granting stamps `grantedAt` and clears `revokedAt`; revoking stamps `revokedAt` and keeps `grantedAt` so first-grant history survives |
| `resolveConsentedChannels` | derives the channel set from granted reminder purposes only; a granted non-reminder purpose (e.g. `location_during_delivery`) is ignored |
| `requireOwnedConsent` | `{ _id, customerId, portal }`; a foreign id → `NOT_FOUND` |
| `isReminderChannelPurpose` | true only for `reminders_push` / `reminders_whatsapp` / `reminders_sms` |

Revoking a channel consent **is** the opt-out — there is no separate unsubscribe flag.

### 2.4 Device service — `server/src/modules/v2/customer/device.service.ts`

`registerDevice` upserts by the unique `token` (filter `{ token }`, `$set` owner/portal/platform/
`active`/`lastSeenAt`, `{ upsert: true, new: true }`), so re-registering the same token is not an
error and a token that moves to another signed-in account is reassigned rather than duplicated.
`deactivateStaleDeviceTokens(now)` retires tokens unseen within `DEVICE_TOKEN_STALE_DAYS` (90) — an
operational hygiene ceiling, not a Guide rule — and returns the number retired. The token value never
reaches a log line.

### 2.5 Reminder service — `server/src/modules/v2/customer/reminder.service.ts`

| Function | Behaviour |
|---|---|
| `listReminders` / `getReminder` | owner-scoped; a foreign id → `NOT_FOUND` |
| `createReminder` | `requireReminderZone` → user safety cap → owned + granted + reminder-channel consent → create with the precomputed first fire |
| `updateReminder` | ownership checked before the write; pausing clears `nextFireAt`, resuming or rescheduling recomputes it; untouched fields are preserved |
| `deleteReminder` | `deleteOne({ _id, customerId, portal })`; nothing deleted → `NOT_FOUND` |
| `processReminderFire` | the single delivery path (below) |
| `advanceReminderAfterFire` | advances `nextFireAt` past the handled fire, guarded so a duplicate run cannot advance twice and an ended schedule stops firing |

`requireReminderZone` resolves the customer's default address pin code and calls
`requireZoneFlag(pinCode, "FLAG_REMINDERS")`. No address means no zone → `FLAG_DISABLED`; flag off →
`FLAG_DISABLED`. The zone key is the pilot pin code (B6), the same key the other zone flags use.

**`processReminderFire` — the delivery primitive.** In order:

1. **Claim.** Insert a `V2ReminderEvent` for `(reminderId, fireAt)`. A duplicate-key error (`11000`)
   returns `{ state: "SCHEDULED", duplicate: true }` and sends nothing — this is the restart/retry
   deduplication, and it is the durable form of `reminderFireKey`.
2. **Stale.** `isStaleReminderFire(fireAt, now)` → `SKIPPED_STALE` (never delivered late).
3. **Quiet hours.** Only a `refillReminderEnabled` reminder inside the IST window →
   `SKIPPED_QUIET_HOURS`; a plain dose reminder keeps its own time.
4. **Channel.** `resolveConsentedChannels` → `selectDeliverableChannel` walks the fallback order,
   skipping a consented channel that has no live target (newest active device token for push; the
   account phone for WhatsApp/SMS). Nothing deliverable → `SKIPPED_OPT_OUT` with the reason
   `no_consented_channel` or `no_delivery_target`.
5. **Send.** `getNotificationProvider().send(...)`; success → `SENT`; a provider refusal → `FAILED`
   with the provider code as the reason (never a throw).

Nothing identifying reaches a log: a mutation logs the id and booleans only, and a fire logs the id,
state, channel and reason — never the label, the medicine id, the recipient or the token.

### 2.6 Sweeper — `server/src/modules/v2/customer/reminder-sweeper.ts`

`runReminderSweepOnce(now)` selects unpaused reminders with `nextFireAt: { $ne: null, $lte: now }`
(the `$ne: null` matters: in BSON ordering a `null` sorts below every date, so a bare `$lte` would
also match a reminder whose schedule has ended), then for each reminder claims **then** advances.
Each reminder is isolated so one failure cannot starve the rest of the batch, and the tick itself
never throws. The same tick calls `deactivateStaleDeviceTokens`. `startReminderSweeper()` uses
`SWEEP_INTERVAL_MS = 60_000` (the published `REMINDER_SCHEDULING_TARGET_SECONDS`), returns a stop
function, is disabled under `NODE_ENV === "test"` and is `unref`'d so it never holds the process
open. It follows the existing `hold-sweeper.ts` convention.

### 2.7 Facade wiring — `routes.ts` and `index.ts`

A `// ─── Reminders, consent and devices (V2-C-07) ───` block was appended to the existing customer
facade (one router tree, one auth mechanism), all gated by `authenticatePortal` +
`requireCapability("profile.manage.own")`:

| Method | Path | Result |
|---|---|---|
| `GET` | `/reminders` | 200 — list envelope |
| `POST` | `/reminders` | 201 — parses `CreateReminderSchema` |
| `GET` | `/reminders/:id` | 200 — a non-ObjectId → 404 without a service call |
| `PATCH` | `/reminders/:id` | 200 — parses `UpdateReminderSchema` (empty object → 400) |
| `DELETE` | `/reminders/:id` | 200 — `{ success: true }` |
| `GET` | `/consents` | 200 — envelope |
| `POST` | `/consents` | 200 — parses `UpsertConsentSchema` |
| `POST` | `/devices` | 201 — parses `RegisterDeviceSchema` |

`startReminderSweeper()` is called from `server/src/index.ts` immediately after `startHoldSweeper()`.

### 2.8 PWA assets (additive)

| File | Change |
|---|---|
| `client/public/manifest.webmanifest` | `name`/`short_name`, `start_url:"/"`, `display:"standalone"`, `theme_color:"#1B5E3B"`, icons → `/brand/logo.png` |
| `client/public/sw.js` | a shell cache (`/`, `/index.html`) with network-first navigation and an `/index.html` fallback; **never** caches `/api/*`; no `push`/background-sync handler |
| `client/index.html` | one additive `<link rel="manifest" href="/manifest.webmanifest" />` |
| `client/src/main.tsx` | registers `/sw.js` on `load`, guarded by `import.meta.env.PROD` and `"serviceWorker" in navigator` |

The service worker deliberately has **no** push handler: web push requires FCM approval (B8), so no
background reminder is promised. This matches the published `REMINDER_PLATFORM_CAPABILITIES`.

## 3. Contract documents updated

| Document | Change |
|---|---|
| `docs/v2/ROUTE-MAP.md` | the three V2-C-07 rows in §4.1 → `LIVE` |
| `docs/v2/SHARED-BACKEND-CONTRACT.md` | domain invariants 17–18 added (owner-scoped reminders + idempotent delivery; consent→channel resolution and honest opt-out); `reminder.ts` added to the additive-contract list; the notification provider row and the `FLAG_REMINDERS` note updated to Phase 7 |
| `docs/v2/DEPENDENCIES.md` | §1 customer facade row extended; §3 reminder / consent / device-token / sweeper rows added; §5 notification-channel row updated to the consumer-side state; `Last updated` → Phase 7 |
| `docs/API.md` | new **§17 API v2 — Consumer Reminders, Consent and Devices (Phase 7)**; §14's "Not yet available" note narrowed to point at §17 |
| `docs/PROGRESS.md` | Phase 7 row → `✅ COMPLETE` with the measured results and the carried blockers; Phase 8 row → `⏺️ PARTIAL` with the exact blockers |

## 4. Verification

| Gate | Command | Result |
|---|---|---|
| Lint | `npm run lint` | PASS — 0 errors, monorepo |
| Types | `npm run typecheck` | PASS — client, server, shared |
| Tests (server) | `npm run test:server` | PASS — **276 / 276** across 30 files |
| Tests (shared) | `npm run test:shared` | PASS — **57 / 57** across 6 files |
| Tests (client) | `npm run test:client` | PASS — 27 / 27 across 5 files |
| Build | `npm run build` | PASS — shared + client (1,885 modules) + server |

Server tests before Phase 7: **212** across 25 files. After: **276** across 30 files (+64, +5 files).
Shared tests before: **32** across 5 files. After: **57** across 6 files (+25, +1 file).

New suites:

| Suite | Tests | What it pins |
|---|---|---|
| `shared/src/v2/reminder.test.ts` | 25 | `computeNextReminderFire` for all three schedule types, the every-N-days anchor, the ended/future bounds; the wrapping quiet window and the 15-minute staleness boundary; the push→whatsapp→sms order and `null` when nothing is consented; the empty-update rejection, the six-times bound and the weekday/every-N-days refinements; the `UNRESOLVED` markers, the channel→purpose map, no-dosage, the reviewed-cart reorder link, the discreet message carrying no dose, and the stable fire key |
| `server/.../consent.service.test.ts` | 11 | one-row-per-purpose upsert (re-grant clears `revokedAt`, revoke keeps `grantedAt`); the channel set derived from granted reminder purposes only; a foreign consent → `NOT_FOUND` with the ownership-scoped query asserted; the envelope; the consent text never logged |
| `server/.../device.service.test.ts` | 5 | upsert by token with the owner reassigned and `lastSeenAt` refreshed; the staleness cutoff = now − `DEVICE_TOKEN_STALE_DAYS`; zero when nothing is retired; the token never logged |
| `server/.../reminder.service.test.ts` | 28 | the zone flag refusal, the no-address refusal and the default-pin zone resolution; the precomputed first fire; the user safety cap; an unowned / revoked / wrong-purpose consent refusal; ownership `NOT_FOUND` with the query asserted; pause clears / resume recomputes / partial edit preserved; `processReminderFire` SENT via the consented fallback, restart deduplication (`11000`), stale drop, refill quiet hours, plain-dose exemption, honest opt-out (`no_consented_channel` / `no_delivery_target`), the fallback order, and provider failure → `FAILED`; `advanceReminderAfterFire` advances once and stops at the end date (fake clock); the list envelope; log redaction (the label and medicine id never serialised) |
| `server/.../reminder-sweeper.test.ts` | 7 | the due query shape `{ portal, paused:false, nextFireAt:{ $ne:null, $lte:now } }`; claim-before-advance asserted by `invocationCallOrder`; batch isolation (one failure still processes the rest); stale tokens retired on the same tick; a failing tick never throws; no timer under test; **the published 60-second interval** outside test |
| `server/.../routes.reminders.test.ts` | 13 | unauthenticated create → 401 with the service untouched; an empty `times` → 400; a valid create → 201; the list envelope; a non-ObjectId id → 404 without a service call; an empty PATCH → 400; a valid PATCH reaches the service; DELETE → `{ success:true }`; an unknown consent purpose → 400; a valid consent → 200; a short device token → 400; a valid device → 201 |

### 4.1 Exit evidence from the plan

| # | Exit evidence (PLAN §3 Phase 7) | Status | Evidence |
|---|---|---|---|
| 1 | Fake-clock tests | PASS | `reminder.service.test.ts` and `consent.service.test.ts` drive `vi.useFakeTimers()` / `vi.setSystemTime(...)`; the first-fire precompute, pause/resume and every fire outcome are asserted against a pinned clock |
| 2 | Restart deduplication tests | PASS | `reminder.service.test.ts` — a duplicate-key claim returns `{ duplicate: true }` and sends nothing; `reminder-sweeper.test.ts` — the claim is invoked before the advance (`invocationCallOrder`), so a re-selected fire cannot double-send or double-advance |
| 3 | ≤60-second scheduling target | PASS | `reminder.test.ts` pins `REMINDER_SCHEDULING_TARGET_SECONDS = 60`; `reminder-sweeper.test.ts` asserts `startReminderSweeper()` schedules `setInterval(fn, 60_000)` and `unref`s it. No wall-clock latency measurement is claimed (no sweeper loop runs in this environment) |
| 4 | Quiet refill hours | PASS | `reminder.test.ts` — the wrapping 21:00→08:00 IST window; `reminder.service.test.ts` — a refill inside quiet hours → `SKIPPED_QUIET_HOURS` and a plain dose at the same instant still sends |
| 5 | Channel consent/fallback | PASS | `reminder.test.ts` — the order and the empty-set `null`; `consent.service.test.ts` — the channel set from granted purposes; `reminder.service.test.ts` — push → sms fallback when no device is registered, and the provider receives the resolved channel + target |
| 6 | Opt-out races | PASS (**consent-time**, provider webhooks not built) | `reminder.service.test.ts` — consent is re-resolved at fire time, so a revoke is honoured: no consented channel → `SKIPPED_OPT_OUT` / `no_consented_channel`; a consented channel with no live target → `no_delivery_target`. The plan's "verified opt-out webhooks" (carrier STOP) require a provider and approved text (B8) and are **not** claimed |
| 7 | Stale tokens | PASS | `device.service.test.ts` — the staleness cutoff and retirement; `reminder-sweeper.test.ts` — stale tokens retired on the same tick; `reminder.service.test.ts` — a token-less push consent falls through rather than sending |
| 8 | User caps | PASS (as a **safety ceiling**, B1/B8) | `reminder.service.test.ts` — `createReminder` refuses before storing at `REMINDER_USER_SAFETY_CAP`; `reminder.test.ts` — the six-daily-times bound and `REMINDER_USER_CAP_SOURCE === "UNRESOLVED"`. The Guide defines no cap, so the ceiling is a safety bound, not the Guide figure — recorded, not fabricated |
| — | External provider approvals recorded separately | PASS | B8 is recorded in §6 and in `DEPENDENCIES.md`; `FLAG_REMINDERS` is release-blocked so the surface refuses honestly |

**Not run / not claimed** (and not reported as passing):

- Any DB-backed exercise. No Docker, MongoDB or Redis is available in this environment (recorded in
  Phases 1–6), so every Phase 7 suite is unit-level with mocked models — see D6.
- A real reminder delivery. The `NotificationProvider` is unbound (B3/B8), so no push, WhatsApp or
  SMS message is actually sent; `getNotificationProvider().send` is a mock in every test.
- A live sweeper loop or a measured end-to-end scheduling latency. Only the interval constant and the
  claim/advance ordering are pinned; the queue in the plan (BullMQ) is represented by the durable
  `(reminderId, fireAt)` event index and the timer sweep, not by a running worker.
- `FLAG_REMINDERS` **enabled** end to end: the flag is release-blocked on B8, so only the refusing
  path (and the flag-on path through a mocked `requireZoneFlag`) is asserted.
- Any real client reminder UI or install prompt: the client is untouched except for the additive PWA
  assets (D1/D2); `REMINDER_PLATFORM_CAPABILITIES` is published rather than rendered.

## 5. Deviations from the plan

1. **`profile.manage.own` is reused for reminders, consents and devices.** The frozen capability
   matrix (`shared/src/v2/portal.ts`) has no reminder/consent/device customer capability, and each
   endpoint manages only the caller's own settings. Recorded in the route comment rather than
   inventing a capability.
2. **The durable `(reminderId, fireAt)` event index replaces a BullMQ job id.** The plan names BullMQ
   idempotency on `reminderId + fireAt`; the delivered form is a unique Mongoose index — the same
   identity (`reminderFireKey`) enforced at the database rather than the queue, so it holds even
   without a queue broker. The timer sweep drives it.
3. **The user cap is a safety ceiling.** `REMINDER_USER_SAFETY_CAP` (50) bounds growth, but
   `REMINDER_USER_CAP_SOURCE` stays `UNRESOLVED` (B1/B8); the ceiling is not presented as a Guide
   figure.
4. **The staleness window for device tokens is operational, not Guide-defined.**
   `DEVICE_TOKEN_STALE_DAYS` (90) is a hygiene bound; the Guide defines no token TTL.
5. **The service worker has no push handler.** Web push needs FCM approval and approved copy (B8);
   the shell caches only static assets, network-first, and never `/api/*`.
6. **No install-guidance UI was added.** Rendering platform install guidance would be a new
   component (a design change, D1/D2). The *capabilities* are published in
   `REMINDER_PLATFORM_CAPABILITIES` and the shell is installable; the UI is deferred pending design
   approval.
7. **Reminder mutations are log-redacted, not audited.** No `AuditAction`/`AuditResource` entry was
   added for reminders/consents/devices; the sensitive fields are excluded from logs instead.
8. **Contract additions are additive.** Only a missing type export was added to `reminder.ts`;
   `V2_CONTRACT_VERSION` and every earlier schema are unchanged.

## 6. Blockers carried forward

| ID | Blocker | Effect on the consumer build |
|---|---|---|
| B8 | Consent text and provider approvals (FCM, WhatsApp/DLT) + cost/cap policy | `FLAG_REMINDERS` stays OFF, so the reminder surface refuses with `FLAG_DISABLED`; the message copy stays the discreet default (`REMINDER_MESSAGE_COPY_SOURCE === "UNRESOLVED"`) and no push/WhatsApp/SMS is actually sent |
| B1 | Guide + Build Plan absent | No Guide-defined reminder cap (`REMINDER_USER_CAP_SOURCE === "UNRESOLVED"`); the safety ceiling is a defensive bound |
| B3 | Provider credentials unverified | `NotificationProvider` is unbound, so delivery returns `PROVIDER_NOT_CONFIGURED` at runtime and no real message is sent |
| B6 | Zone key undecided | `requireReminderZone` resolves against the customer's default-address pin code |
| — | No Docker/Redis/MongoDB locally | Every Phase 7 test is unit-level with mocks; DB-backed and real-delivery runs remain unrun |

**No secret, medicine name or recipient was copied into any file or log.** Reminder mutations log the
id and booleans only, fire events log the id/state/channel/reason, the device token never reaches a
log line, and the tests assert the label, medicine id and token never appear in a serialised payload.

## 7. Handoff to Phase 8

Phase 8 is **consumer integration and release evidence**: real staging journeys across the consumer
surfaces. It cannot be completed from this environment, and is reported `PARTIAL` with exact blockers
in `docs/PHASE-REPORTS/v2-consumer-phase-08.md`. The consumer code is complete and unit-verified; what
remains is binding real providers and running the end-to-end journeys against a shared real backend
once the Pharmacist, Rider and Admin portals exist and B1–B8 clear.
