import {
  DDI_COPY,
  ddiCacheKey,
  requiresPharmacistVerification,
  severityWithCoverage,
  type DdiCheckResponseDto,
  type DdiFinding,
} from "@amicure/shared";
import { getDdiDataset, pairKey } from "./ddi.dataset";

/**
 * Pairwise DDI evaluation (V2-C-06).
 *
 * Three properties hold the surface together:
 *
 *  1. **Coverage is not confused with absence of findings.** `severityWithCoverage` escalates to
 *     `UNKNOWN` whenever a medicine is outside the dataset, so an incomplete dataset can never
 *     read as "nothing found" (D5).
 *  2. **A result is only valid for the dataset that produced it.** The cache key is
 *     `datasetVersion + sorted ids`, so binding a new dataset invalidates every entry.
 *  3. **The copy is fixed and never reassuring.** The message comes from `DDI_COPY`, which never
 *     contains a forbidden word such as "safe".
 *
 * Contract: shared/src/v2/ddi.ts · shared/src/v2/commerce.ts
 */

/**
 * Bounded cache: an entry is pure and cheap, so the cap only stops unbounded growth in a
 * long-lived process. Eviction is insertion-order (oldest first).
 */
const CACHE_LIMIT = 500;
const cache = new Map<string, DdiCheckResponseDto>();

/** Test/loader hook: drop every cached result, e.g. after binding a new dataset. */
export function clearDdiCache(): void {
  cache.clear();
}

function collectFindings(medicineIds: readonly string[]): DdiFinding[] {
  const dataset = getDdiDataset();
  const findings: DdiFinding[] = [];

  for (let left = 0; left < medicineIds.length; left += 1) {
    for (let right = left + 1; right < medicineIds.length; right += 1) {
      const entry = dataset.pairs.get(pairKey(medicineIds[left], medicineIds[right]));
      if (!entry) continue;
      findings.push({
        medicineAId: entry.medicineAId,
        medicineBId: entry.medicineBId,
        severity: entry.severity,
        summary: entry.summary,
        sourceVersion: dataset.meta.version,
      });
    }
  }

  return findings;
}

/**
 * Evaluate every unordered pair of the given medicines. Pure apart from the dataset and cache,
 * so it is safe to call on every cart change.
 */
export function evaluateDdi(medicineIds: readonly string[]): DdiCheckResponseDto {
  const ids = [...new Set(medicineIds)];
  const dataset = getDdiDataset();

  const key = ddiCacheKey(dataset.meta.version, ids);
  const cached = cache.get(key);
  if (cached) return cached;

  const findings = collectFindings(ids);
  const uncoveredCount = ids.filter((id) => !dataset.coveredMedicineIds.has(id)).length;
  const severity = severityWithCoverage(findings, uncoveredCount);

  const response: DdiCheckResponseDto = {
    severity,
    message: DDI_COPY[severity],
    findings,
    requiresPharmacistVerification: requiresPharmacistVerification(severity),
    datasetVersion: dataset.meta.version,
    licensed: dataset.meta.licensed,
  };

  cache.set(key, response);
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }

  return response;
}
