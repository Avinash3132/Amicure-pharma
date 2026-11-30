import { describe, expect, it } from "vitest";
import {
  DDI_UNCOVERED_DATASET_VERSION,
  DdiDatasetMetaSchema,
  ddiCacheKey,
  normalizeDdiPair,
  severityWithCoverage,
} from "./ddi";
import {
  DDI_P95_TARGET_MS,
  DDI_TARGET_ITEM_COUNT,
  DdiSeveritySchema,
  type DdiFinding,
} from "./commerce";

/**
 * V2-C-06: the pairwise DDI evaluation helpers.
 *
 * The properties signed off on: a pair has one identity regardless of order or case, a cached
 * result dies with the dataset version, and an incomplete dataset escalates to `UNKNOWN`
 * instead of reading as "nothing found".
 */

const A = "64b7f1c2a1d3e4f5a6b7c8d9";
const B = "64b7f1c2a1d3e4f5a6b7c8da";

function finding(severity: DdiFinding["severity"]): DdiFinding {
  return { medicineAId: A, medicineBId: B, severity, summary: "x", sourceVersion: "v1" };
}

describe("normalizeDdiPair", () => {
  it("gives a pair one identity regardless of argument order", () => {
    expect(normalizeDdiPair(A, B)).toEqual(normalizeDdiPair(B, A));
  });

  it("folds case and surrounding whitespace so source data cannot split a pair", () => {
    expect(normalizeDdiPair(" Aspirin ", "WARFARIN")).toEqual(["aspirin", "warfarin"]);
    expect(normalizeDdiPair("WARFARIN", "aspirin")).toEqual(["aspirin", "warfarin"]);
  });
});

describe("ddiCacheKey", () => {
  it("is stable for reordered and duplicated medicine ids", () => {
    expect(ddiCacheKey("v1", [A, B])).toBe(ddiCacheKey("v1", [B, A]));
    expect(ddiCacheKey("v1", [A, A, B])).toBe(ddiCacheKey("v1", [A, B]));
  });

  it("changes with the dataset version so a release invalidates every entry", () => {
    expect(ddiCacheKey("v1", [A, B])).not.toBe(ddiCacheKey("v2", [A, B]));
  });
});

describe("severityWithCoverage", () => {
  it("reports UNKNOWN when coverage is incomplete and nothing worse was found", () => {
    expect(severityWithCoverage([], 1)).toBe("UNKNOWN");
    expect(severityWithCoverage([finding("MINOR")], 2)).toBe("UNKNOWN");
  });

  it("never downgrades a found SEVERE or MODERATE", () => {
    expect(severityWithCoverage([finding("SEVERE")], 5)).toBe("SEVERE");
    expect(severityWithCoverage([finding("MODERATE")], 1)).toBe("MODERATE");
  });

  it("stays NONE only when every medicine was covered and no finding exists", () => {
    expect(severityWithCoverage([], 0)).toBe("NONE");
  });
});

describe("DdiDatasetMetaSchema", () => {
  it("requires a fixture to declare itself unlicensed test data", () => {
    expect(
      DdiDatasetMetaSchema.safeParse({ version: "fixture-1", licensed: false, isTestData: true })
        .success,
    ).toBe(true);
    expect(DdiDatasetMetaSchema.safeParse({ version: "", licensed: true, isTestData: false }).success).toBe(
      false,
    );
  });
});

describe("performance targets", () => {
  it("keeps the phase exit-evidence numbers in the contract", () => {
    expect(DDI_P95_TARGET_MS).toBe(150);
    expect(DDI_TARGET_ITEM_COUNT).toBe(20);
    expect(DDI_UNCOVERED_DATASET_VERSION).toBe("UNCOVERED");
    expect(DdiSeveritySchema.options).toEqual(["SEVERE", "MODERATE", "MINOR", "UNKNOWN"]);
  });
});
