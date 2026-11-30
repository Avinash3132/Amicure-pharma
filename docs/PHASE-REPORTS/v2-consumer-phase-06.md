# V2 Consumer — Phase 6 Report: Saved Medicine Templates and Pairwise DDI

**Base commit:** `b375353bc808f6a1ad1335b35ffbf3c9a192bb9e` (2026-11-15), working tree (uncommitted).
**Date:** 2026-11-20
**Plan:** `docs/v2/PLAN-CONSUMER.md` §3 Phase 6
**Design impact:** none. No frozen page, route, component or token changed (D1/D2 honoured).
Additive wiring only: the facade answers the routes `ROUTE-MAP.md` §4.1 already lists for V2-C-06,
`cart/validate` gains a `ddi` field the frozen `CartValidateResponseDtoSchema` already declares as
optional, and the client is untouched.

---

## 1. Objective

Add the two consumer conveniences the plan puts last: **saved medicine templates** (reorder a
previously curated basket) and **pairwise DDI** (tell the customer when two lines in the current
cart interact), with the interaction result surfaced in the cart.

Both are bound by the same two rules as the rest of the V2 track: an owner-scoped read can only
ever produce the owner's own data, and an unavailable capability is reported as unavailable rather
than filled in with an invented value (D5). The Guide is absent (B1), so there are no per-account
template limits and no regular-medicine consent copy; there is no licensed DDI dataset (B2), so
today only fixtures — or the `UNCOVERED` default — can be bound.

## 2. Delivered

### 2.1 Additive shared contracts — `shared/src/v2/templates.ts` and `shared/src/v2/ddi.ts`

Exported from the frozen barrel (`shared/src/v2/index.ts`). Both are additive: the Phase 2 freeze of
the template and DDI primitives inside `shared/src/v2/commerce.ts` is **extended, not redefined**,
and `V2_CONTRACT_VERSION` remains `v2-phase2`.

`templates.ts`:

| Contents | Notes |
|---|---|
| `MedicineTemplateItem` | Named re-export of the frozen `MedicineTemplateItemSchema` inferred type |
| `UpdateMedicineTemplateSchema` | Partial edit, `.refine` rejects an empty object with `UPDATE_MEDICINE_TEMPLATE_EMPTY_MESSAGE` |
| `UPDATE_MEDICINE_TEMPLATE_EMPTY_MESSAGE` | Single source of the message a caller actually sees |
| `TemplateListDtoSchema` | `{ data: MedicineTemplateDto[] }` list envelope |
| `GUIDE_TEMPLATE_LIMIT_SOURCE = "UNRESOLVED"` | Re-exported from `commerce.ts` — the limit is not Guide-defined (B1) |
| `TEMPLATE_REVALIDATION_RULES` | Re-exported — every flag `true` (`revalidatePrices/Stock/Slots/Prescriptions`, `previousApprovalIsContextOnly`, `excludeContentsFromLogs`) |
| `TEMPLATE_REGULAR_MEDICINE_CONSENT_PURPOSE` | The declared purpose of the consent |
| `TEMPLATE_APPLY_FLOW` | `["GET /templates/:id","POST /cart/validate","POST /orders"]` — a stored template never skips revalidation |
| `TEMPLATE_LOG_FORBIDDEN_FIELDS` | The field names that must never reach a log line |

`ddi.ts`:

| Contents | Notes |
|---|---|
| `DDI_UNCOVERED_DATASET_VERSION = "UNCOVERED"` | The version reported when no dataset is bound |
| `DdiDatasetMetaSchema` | `version`, `licensed`, `isTestData`, `source`, `publishedAt` |
| `DdiResolvedSeverity` | `SEVERE`/`MODERATE`/`MINOR`/`UNKNOWN`/`NONE` |
| `normalizeDdiPair(a, b)` | Order- and case-independent pair identity |
| `ddiCacheKey(version, ids)` | `version::sortedUniqueIds` — stable under reorder/duplication, invalidated by any dataset release |
| `severityWithCoverage(findings, uncoveredCount)` | Escalates incomplete coverage to `UNKNOWN`, never downgrades `SEVERE`/`MODERATE` |

Two facts are deliberately **absent**: the schema never leaves room for a "safe" verdict — `DDI_COPY`
carries per-severity fixed copy and `DDI_FORBIDDEN_WORDS` (`safe`, `no risk`, `harmless`,
`guaranteed`) are asserted never to appear — and the coverage gap is surfaced as `UNKNOWN` rather
than being quietly omitted.

### 2.2 Template model — `V2CustomerTemplate` (`server/src/modules/v2/customer/models.ts`)

`IV2CustomerTemplate` + `V2CustomerTemplateSchema` were appended alongside `V2CustomerAddress`.
`portal` is pinned to `CUSTOMER_PORTAL`, `customerId` is indexed, `items` is an array of
`{ medicineId, quantity (min 1), regularMedicine }` subdocuments with `_id: false`, and the
collection is indexed `{ customerId, portal, createdAt: -1 }`.

### 2.3 Owned template CRUD — `server/src/modules/v2/customer/template.service.ts`

| Function | Behaviour |
|---|---|
| `listTemplates` / `getTemplate` | Owner-scoped: `loadOwnedTemplate` puts `customerId` **and** `portal` inside the query; missing → `NOT_FOUND` |
| `createTemplate` | `requireTemplateZone` → `assertRegularConsent` → create; returns the DTO |
| `updateTemplate` | Resolves `nextItems`/`nextConsent` from the partial input, re-checks consent, then `existing.set("items", …)` and saves; untouched fields are preserved |
| `deleteTemplate` | `deleteOne({ _id, customerId, portal })`, `deletedCount === 0` → `NOT_FOUND` |

Two invariants are enforced here:

- **Ownership by construction.** Every read and write carries `customerId` and `portal` in the
  query, so a foreign template id can only ever answer `NOT_FOUND`; there is no separate
  authorisation check that could be forgotten.
- **Zone gating.** `requireTemplateZone` resolves the customer's default address pin code and calls
  `requireZoneFlag(pinCode, "FLAG_TEMPLATES")`. No address → `FLAG_DISABLED`; flag off →
  `FLAG_DISABLED`. The flag is release-blocked (`FLAG_TEMPLATES` depends on the Guide limits, B1), so
  the surface is present and refuses cleanly.

Stored contents never reach the logs: `logTemplateMutation` logs
`redact({ action, templateId, itemCount, templateItems })`, and `redact()` replaces the
`templateItems` key with `[redacted]` before the line is written.

**Revalidation is at apply time, not stored time.** A saved template is a *suggestion*; the stored
rows are returned unchanged and the customer re-runs `POST /cart/validate` then `POST /orders`, so
prices, stock, slots and prescriptions are always re-checked (`TEMPLATE_APPLY_FLOW`). A previously
approved prescription is context only.

### 2.4 Pairwise DDI — `ddi.dataset.ts` + `ddi.service.ts`

`ddi.dataset.ts` is the **seam**. It holds one bound dataset and exposes `getDdiDataset`,
`bindDdiDataset`, `unbindDdiDataset`, `createUncoveredDdiDataset` and `assertBindableDataset`. The
default binding is the `UNCOVERED` dataset (version `"UNCOVERED"`, `licensed:false`, `isTestData:false`,
empty pairs/covered set). `assertBindableDataset` refuses a dataset labelled both `licensed` and
`isTestData`, so a fixture can never be presented as licensed data (D6).

`ddi.service.ts`:

| Function | Behaviour |
|---|---|
| `evaluateDdi(medicineIds)` | De-duplicates ids, looks the result up under `ddiCacheKey(dataset.version, ids)`, and on a miss runs the pairwise collect, computes `severityWithCoverage` from the uncovered count, and fills the frozen `DdiCheckResponseDto` |
| `collectFindings(ids)` | Bounded nested loop over the pool, `dataset.pairs.get(pairKey(a, b))`, each finding stamped with `sourceVersion = dataset.meta.version` |
| cache | Insertion-ordered `Map`, capped at 500 entries (oldest evicted); `clearDdiCache()` for tests |

Three honesty guarantees:

- **No fabricated all-clear.** With nothing bound, the dataset has no coverage, so every id counts as
  uncovered and the result is `UNKNOWN` with `requiresPharmacistVerification: true` — never `NONE`.
- **Coverage escalates, never downgrades.** `severityWithCoverage` raises an incomplete-coverage
  result to `UNKNOWN` but leaves a detected `SEVERE`/`MODERATE` untouched, so a known interaction is
  never softened by an unrelated gap.
- **Cache is dataset-versioned.** Any dataset release changes the key, so a stale verdict can never
  survive a dataset update.

### 2.5 Cart DDI wiring — `server/src/modules/v2/customer/catalog.service.ts`

`validateCart` now calls `evaluateDdi` over the lines whose `issue` is `NONE` and publishes the
**reduced** shape the frozen `CartValidateResponseDtoSchema.ddi` already declares:

```
ddi: { severity, message, requiresPharmacistVerification }
```

`findings` and `datasetVersion` stay server-side; the cart only carries the verdict, the fixed copy
and the flag. The cart-level test now asserts the honest result (`UNKNOWN`,
`requiresPharmacistVerification: true`) instead of `undefined`, because nothing is bound yet (B2).

### 2.6 Facade wiring — `server/src/modules/v2/customer/routes.ts`

A `// ─── Saved templates and DDI (V2-C-06) ───` block appended to the existing customer facade (one
router tree, one auth mechanism), all gated by `authenticatePortal` and `requireCapability("cart.validate")`:

| Method | Path | Result |
|---|---|---|
| `GET` | `/templates` | 200 — list envelope |
| `POST` | `/templates` | 201 — parses `CreateMedicineTemplateSchema` |
| `GET` | `/templates/:id` | 200 — owner-scoped |
| `PATCH` | `/templates/:id` | 200 — parses `UpdateMedicineTemplateSchema` |
| `DELETE` | `/templates/:id` | 200 — `{ success: true }` |
| `POST` | `/ddi/check` | 200 — parses `DdiCheckRequestSchema`, returns `evaluateDdi(input.medicineIds)` |

Notes:

- `cart.validate` is reused as the capability because the frozen capability matrix has no
  template/DDI customer capability (`CAPABILITIES` in `shared/src/v2/portal.ts`) and both surfaces
  exist only to shape a valid cart; `ddi.acknowledge` stays pharmacist-only.
- The template routes are owner-scoped by construction — a foreign id answers `NOT_FOUND` before any
  service call for a malformed id.

## 3. Contract documents updated

| Document | Change |
|---|---|
| `docs/v2/ROUTE-MAP.md` | the two V2-C-06 rows in §4.1 → `LIVE` |
| `docs/v2/SHARED-BACKEND-CONTRACT.md` | additive `templates.ts`/`ddi.ts` recorded — coverage escalation, dataset-versioned cache, fixture labelling |
| `docs/v2/DEPENDENCIES.md` | §3 saved-template / pairwise-DDI / cart-DDI rows added, the old single `Pairwise DDI → BLOCKED` row split into implemented + blocked parts; §1 customer facade row; `Last updated` → Phase 6 |
| `docs/API.md` | new **§16 API v2 — Consumer Saved Templates and DDI (Phase 6)**; §15 narrowed to Phase 7 (reminders/consents/devices) |
| `docs/PROGRESS.md` | Phase 6 row → `✅ COMPLETE` with the measured results and the carried blockers |

## 4. Verification

| Gate | Command | Result |
|---|---|---|
| Lint | `npm run lint` | PASS — 0 errors, monorepo |
| Types | `npm run typecheck` | PASS — client, server, shared |
| Tests (server) | `npx vitest run server` | PASS — **212 / 212** across 25 files |
| Tests (shared) | `npm run test:shared` | PASS — **32 / 32** across 5 files |
| Tests (client) | `npm run test:client` | PASS — 27 / 27 across 5 files |
| Build (server) | `npm run build:server` | PASS |

Server tests before Phase 6: **173** across 22 files. After: **212** across 25 files (+39, +3 files).
Shared tests before: **15** across 3 files. After: **32** across 5 files (+17, +2 files).

New suites:

| Suite | Tests | What it pins |
|---|---|---|
| `shared/src/v2/ddi.test.ts` | 9 | pair identity is order/case-independent; the cache key is stable for reordered/duplicated ids and changes with the dataset version; `severityWithCoverage` escalates to `UNKNOWN` on uncovered but never downgrades `SEVERE`/`MODERATE`; `DdiDatasetMetaSchema` semantics; the performance-target constants |
| `shared/src/v2/templates.test.ts` | 8 | the empty-object update is rejected with the single-sourced message; a single-field edit is accepted; items are bounded by `TEMPLATE_SAFETY_CAP`; an empty list is accepted; every revalidation flag is `true`; `GUIDE_TEMPLATE_LIMIT_SOURCE === "UNRESOLVED"`; the apply flow routes through revalidation; log-forbidden fields + consent purpose |
| `server/src/modules/v2/customer/ddi.service.test.ts` | 15 | an unbound dataset → `UNKNOWN` / `requiresPharmacistVerification:true` / `datasetVersion:"UNCOVERED"`; each severity surfaces with its `DDI_COPY`; coverage escalates to `UNKNOWN` but never downgrades `SEVERE`; pair order-independence; cache reuse and invalidation on a dataset-version change; no forbidden word in any `DDI_COPY`; the binding guard rejects licensed+test data; the 20-item dense-fixture worst case stays under `DDI_P95_TARGET_MS` |
| `server/src/modules/v2/customer/template.service.test.ts` | 14 | zone-flag refusal; no-address refusal; the zone is resolved from the default pin code; create stores + returns the DTO; regular-medicine consent is enforced on create **and** update; a foreign id → `NOT_FOUND` with the ownership-scoped query asserted; delete of nothing → `NOT_FOUND`; a partial edit preserves untouched items; a stale stored item is returned unchanged; the list envelope; log redaction (`templateItems` → `[redacted]`, the medicine id never serialised) |
| `server/src/modules/v2/customer/routes.templates.test.ts` | 10 | unauthenticated create → 401 with the service untouched; >20 items → 400; valid create → 201; list returns `{data:[]}`; a non-ObjectId id → 404 without calling the service; an empty PATCH → 400; a valid PATCH reaches the service; DELETE → `{success:true}`; `<2` DDI ids → 400; the DDI check passes the ids and never returns a forbidden word |

Updated suite: `catalog.service.test.ts` — the cart now asserts the honest `ddi` result
(`UNKNOWN`, `requiresPharmacistVerification: true`) instead of an omitted field.

### 4.1 Exit evidence from the plan

| # | Exit evidence (PLAN §3 Phase 6) | Status | Evidence |
|---|---|---|---|
| 1 | Stale templates | PASS | `template.service.test.ts` — a stored item is returned unchanged (no silent re-price), and revalidation is documented at apply time via `TEMPLATE_APPLY_FLOW`, so a stale template can only be re-checked, never re-priced from memory |
| 2 | Ownership | PASS | `template.service.test.ts` — a foreign id → `NOT_FOUND` with the `{_id, customerId, portal}` query asserted; `routes.templates.test.ts` — a malformed id → 404 before the service is called; every template read/write is owner-scoped by construction |
| 3 | Limits | PASS (as a **safety ceiling**, B1) | `templates.test.ts` — items are bounded by `TEMPLATE_SAFETY_CAP` (20) and `GUIDE_TEMPLATE_LIMIT_SOURCE` is `UNRESOLVED`; `routes.templates.test.ts` — >20 items → 400. The Guide limit is absent (B1), so the cap is a safety ceiling, not the Guide figure — recorded, not fabricated |
| 4 | All interaction severities | PASS | `ddi.service.test.ts` — `SEVERE`/`MODERATE`/`MINOR` each surface with their `DDI_COPY`; `shared/src/v2/ddi.test.ts` — the `severityWithCoverage` escalation and no-downgrade rules |
| 5 | Absent coverage | PASS | `ddi.service.test.ts` — an unbound dataset and an uncovered id both yield `UNKNOWN` with `requiresPharmacistVerification: true`, never `NONE`; `catalog.service.test.ts` — the cart carries the same honest verdict |
| 6 | Fresh-review enforcement | PASS | `ddi.service.test.ts` — `requiresPharmacistVerification` is true for every non-`NONE` verdict; `templates.test.ts` — `TEMPLATE_REVALIDATION_RULES` all `true` and the apply flow routes through `POST /cart/validate` before `POST /orders`; `previousApprovalIsContextOnly` is asserted |
| 7 | Log redaction | PASS | `template.service.test.ts` — `payload.templateItems === "[redacted]"` and the serialised payload never contains the medicine id |
| 8 | DDI p95 ≤150 ms for 20 items with licensed data, or fixture-only results labelled as such | PASS (**fixture-only, labelled**) | No licensed dataset exists (B2). `ddi.service.test.ts` measures the dense 20-item worst case against `DDI_P95_TARGET_MS` using an `isTestData:true` fixture and labels the result fixture-only — the licensed-data measurement is **not** claimed |

**Not run / not claimed** (and not reported as passing):

- Any DB-backed exercise. No Docker, MongoDB or Redis is available in this environment (recorded in
  Phases 1–5), so every Phase 6 suite is unit-level with mocked models — see D6.
- A **licensed** DDI dataset load or a production p95 measurement. No licensed source exists (B2), so
  the performance evidence is fixture-only and explicitly labelled.
- `FLAG_TEMPLATES` **enabled** end to end: the flag is release-blocked on the Guide limits (B1), so
  only the refusing path (and the flag-on path through a mocked `requireZoneFlag`) is asserted.
- Any real client apply-template flow: the client is untouched (D1/D2); the apply sequence is pinned
  as the `TEMPLATE_APPLY_FLOW` contract rather than a click-through.

## 5. Deviations from the plan

1. **`cart.validate` is reused for both surfaces.** The frozen capability matrix has no
   template/DDI customer capability, and both surfaces exist only to shape a valid cart. Recorded in
   the route comment rather than inventing a capability.
2. **Template limits are a safety ceiling.** `TEMPLATE_SAFETY_CAP` (20) bounds the stored line count,
   but `GUIDE_TEMPLATE_LIMIT_SOURCE` stays `UNRESOLVED` (B1); the ceiling is not presented as the
   Guide figure.
3. **DDI is server-side pairwise by default.** With no dataset bound the service answers `UNKNOWN`,
   which is the honest "unknown", not a degraded "all-clear". Turning on real coverage is a data
   binding (`bindDdiDataset`), not a code change.
4. **Regular-medicine consent is enforced in the service.** Any `regularMedicine` line without
   consent fails with a field-scoped `VALIDATION_ERROR`; the consent copy itself is Guide-defined
   and absent (B1), so the *purpose* is published while the exact text is not fabricated.
5. **Stored contents are log-redacted, not audited.** Templates write no audit action (the
   `AuditAction`/`AuditResource` enums are closed and no template entry was added); the contents are
   excluded from logs via `redact()` instead.
6. **Contract additions are additive.** `templates.ts`/`ddi.ts` extend the frozen barrel;
   `V2_CONTRACT_VERSION` and every earlier schema are unchanged.
7. **The client is untouched.** The cart DDI alert reuses the existing components the plan names;
   no new component or route was added (D1/D2).

## 6. Blockers carried forward

| ID | Blocker | Effect on the consumer build |
|---|---|---|
| B1 | Guide + Build Plan absent | No per-account template limits (`GUIDE_TEMPLATE_LIMIT_SOURCE === "UNRESOLVED"`) and no regular-medicine consent text; `FLAG_TEMPLATES` stays OFF |
| B2 | No licensed DDI dataset | Only `isTestData` fixtures or the `UNCOVERED` default can be bound; the p95 evidence is fixture-only and so labelled |
| B6 | Zone key undecided | Template access resolves against the customer's default-address pin code as the zone key |
| — | No Docker/Redis/MongoDB locally | Every Phase 6 test is unit-level with mocks; DB-backed runs remain unrun |

**No secret or stored basket content was copied into any file or log.** Template contents pass
through `redact()` (key `templateItems` → `[redacted]`) and the test asserts the medicine id never
appears in the serialised payload.

## 7. Handoff to Phase 7

Phase 7 (reminders, consents, devices) starts from a cart that already reports DDI honestly:

- Bind a licensed DDI dataset with `bindDdiDataset` when B2 clears, then re-run the 20-item p95
  measurement against **licensed** data and update the fixture-only note.
- Add the Guide-defined template limits and regular-medicine consent text (B1), then the
  `FLAG_TEMPLATES` release blocker can be removed.
- `V2_CONTRACT_VERSION` is unchanged; Phase 7 should stay additive as well.
