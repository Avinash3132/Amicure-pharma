import {
  DDI_UNCOVERED_DATASET_VERSION,
  normalizeDdiPair,
  type DdiDatasetMeta,
  type DdiSeverity,
} from "@amicure/shared";

/**
 * The DDI dataset seam (V2-C-06).
 *
 * No licensed interaction dataset is bound (blocker B2), so the dataset this deployment carries
 * by default is the *uncovered* one: it answers "coverage is incomplete" for every medicine
 * rather than implying a combination was checked and cleared. A licensed loader binds a real
 * dataset through the same `IDdiDataset` shape; the evaluation path does not change when it does.
 *
 * The shape is keyed by medicine id because that is what the frozen contract publishes
 * (`DdiFindingSchema.medicineAId/medicineBId`, `DdiCheckRequestSchema.medicineIds`). A licensed
 * loader is expected to project ingredient-level data into this shape.
 *
 * Only plain values and types are imported from the shared barrel: the server resolves a
 * different `zod` major than `shared`, so no schema (a zod value) may cross this boundary.
 *
 * Contract: shared/src/v2/ddi.ts · shared/src/v2/commerce.ts
 */

export interface DdiPairEntry {
  medicineAId: string;
  medicineBId: string;
  severity: DdiSeverity;
  summary: string;
}

export interface IDdiDataset {
  meta: DdiDatasetMeta;
  /** Keyed by `pairKey(a, b)`; both orderings resolve to one entry. */
  pairs: ReadonlyMap<string, DdiPairEntry>;
  /** Medicine ids the dataset can speak about. Any other id is uncovered. */
  coveredMedicineIds: ReadonlySet<string>;
}

/** Order-independent key for a pair, so the map cannot hold `a|b` and `b|a` separately. */
export function pairKey(a: string, b: string): string {
  return normalizeDdiPair(a, b).join("|");
}

/** The dataset a deployment carries before a licensed one is bound: it covers nothing. */
export function createUncoveredDdiDataset(): IDdiDataset {
  return {
    meta: { version: DDI_UNCOVERED_DATASET_VERSION, licensed: false, isTestData: false },
    pairs: new Map(),
    coveredMedicineIds: new Set(),
  };
}

/**
 * A fixture is dev aid only and must never be labelled as the licensed dataset, so the label is
 * checked at the point of binding rather than trusted from the caller (D6).
 */
export function assertBindableDataset(dataset: IDdiDataset): void {
  if (dataset.meta.licensed && dataset.meta.isTestData) {
    throw new Error("A DDI dataset cannot be labelled both licensed and test data.");
  }
}

let bound: IDdiDataset = createUncoveredDdiDataset();

export function getDdiDataset(): IDdiDataset {
  return bound;
}

/** Bind a dataset: a licensed loader in production, a labelled fixture in tests. */
export function bindDdiDataset(dataset: IDdiDataset): void {
  assertBindableDataset(dataset);
  bound = dataset;
}

/** Return to the uncovered dataset, so a test cannot leak its fixture into the next case. */
export function unbindDdiDataset(): void {
  bound = createUncoveredDdiDataset();
}
