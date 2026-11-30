import { z } from "zod";
import { severityFromFindings, type DdiFinding, type DdiSeverity } from "./commerce";

/**
 * Pairwise drug–drug interaction evaluation (V2-C-06).
 *
 * The response shape, the severity vocabulary and the fixed user-facing copy were frozen in
 * Phase 2 (`commerce.ts`). This module adds the evaluation helpers the server needs: the pair
 * normalization and cache identity, and the coverage escalation that stops an incomplete
 * dataset from being reported as "no interaction found".
 *
 * Contract owner: Consumer (V2-C-06). Additive to the Phase 2 freeze.
 */

/**
 * Reported as `datasetVersion` when no dataset is loaded. A licensed dataset is required
 * (blocker B2) and a fixture is never labelled as production data.
 */
export const DDI_UNCOVERED_DATASET_VERSION = "UNCOVERED";

/** Metadata every dataset publishes, so a response can state what produced it. */
export const DdiDatasetMetaSchema = z.object({
  version: z.string().min(1),
  /** True only for a licensed production dataset; a fixture is always `false`. */
  licensed: z.boolean(),
  /** True for a development/test fixture. A production loader must reject these. */
  isTestData: z.boolean(),
});
export type DdiDatasetMeta = z.infer<typeof DdiDatasetMetaSchema>;

/** `NONE` joins the four finding severities once coverage has been taken into account. */
export type DdiResolvedSeverity = DdiSeverity | "NONE";

/**
 * Order-independent identity for a pair, so `a + b` and `b + a` resolve to one dataset entry.
 * Comparison is on the lower-cased key so capitalisation in source data cannot split a pair.
 */
export function normalizeDdiPair(a: string, b: string): [string, string] {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  return left <= right ? [left, right] : [right, left];
}

/**
 * Cache identity: the dataset version plus the set of medicines evaluated. A dataset change
 * invalidates every entry, so a stale severity cannot survive a dataset release.
 */
export function ddiCacheKey(datasetVersion: string, medicineIds: readonly string[]): string {
  const normalized = [...new Set(medicineIds)].sort();
  return `${datasetVersion}::${normalized.join(",")}`;
}

/**
 * Layer coverage on top of the finding severities.
 *
 * `severityFromFindings` answers "what did the dataset say"; it cannot answer "was the dataset
 * able to speak". When any medicine is outside coverage and nothing more serious was found,
 * the result is `UNKNOWN` — the response says coverage is incomplete and a pharmacist must
 * verify, rather than implying the combination was checked and cleared.
 */
export function severityWithCoverage(
  findings: readonly DdiFinding[],
  uncoveredCount: number,
): DdiResolvedSeverity {
  const fromFindings = severityFromFindings(findings);
  if (fromFindings === "SEVERE" || fromFindings === "MODERATE") return fromFindings;
  if (uncoveredCount > 0) return "UNKNOWN";
  return fromFindings;
}
