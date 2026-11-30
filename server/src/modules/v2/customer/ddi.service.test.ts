/**
 * V2-C-06 exit evidence: pairwise DDI severities, absent coverage, and the dataset-versioned cache.
 *
 * The properties this phase is signed off on:
 *  - an unbound dataset answers "coverage incomplete" (UNKNOWN), never "nothing found";
 *  - every finding severity surfaces, and a covered pair with no finding is NONE;
 *  - incomplete coverage escalates to UNKNOWN but never downgrades SEVERE/MODERATE;
 *  - a result is only reused for the dataset that produced it;
 *  - the fixed copy never contains a reassuring word.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DDI_COPY, DDI_FORBIDDEN_WORDS, DDI_P95_TARGET_MS } from "@amicure/shared";
import {
  bindDdiDataset,
  createUncoveredDdiDataset,
  pairKey,
  unbindDdiDataset,
  type DdiPairEntry,
  type IDdiDataset,
} from "./ddi.dataset";
import { clearDdiCache, evaluateDdi } from "./ddi.service";

const MED_A = "64b7f1c2a1d3e4f5a6b7c8d0";
const MED_B = "64b7f1c2a1d3e4f5a6b7c8d1";
const MED_C = "64b7f1c2a1d3e4f5a6b7c8d2";

function entry(a: string, b: string, severity: DdiPairEntry["severity"], summary = "x"): [string, DdiPairEntry] {
  return [pairKey(a, b), { medicineAId: a, medicineBId: b, severity, summary }];
}

/** A labelled fixture: never licensed, always marked as test data (D6). */
function fixture(
  pairs: Array<[string, DdiPairEntry]>,
  covered: string[],
  version = "fixture-1",
): IDdiDataset {
  return {
    meta: { version, licensed: false, isTestData: true },
    pairs: new Map(pairs),
    coveredMedicineIds: new Set(covered),
  };
}

beforeEach(() => {
  unbindDdiDataset();
  clearDdiCache();
});

afterEach(() => {
  unbindDdiDataset();
  clearDdiCache();
});

describe("unbound dataset", () => {
  it("reports UNKNOWN coverage rather than an all-clear", () => {
    const result = evaluateDdi([MED_A, MED_B]);

    expect(result.severity).toBe("UNKNOWN");
    expect(result.findings).toEqual([]);
    expect(result.requiresPharmacistVerification).toBe(true);
    expect(result.datasetVersion).toBe("UNCOVERED");
    expect(result.licensed).toBe(false);
    expect(result.message).toBe(DDI_COPY.UNKNOWN);
  });

  it("stays NONE for a single id only when the dataset covers it", () => {
    // Nothing is covered while the dataset is unbound, so even one item escalates.
    expect(evaluateDdi([MED_A]).severity).toBe("UNKNOWN");
  });
});

describe("finding severities", () => {
  it("surfaces SEVERE and requires a pharmacist", () => {
    bindDdiDataset(fixture([entry(MED_A, MED_B, "SEVERE")], [MED_A, MED_B]));

    const result = evaluateDdi([MED_A, MED_B]);

    expect(result.severity).toBe("SEVERE");
    expect(result.findings).toHaveLength(1);
    expect(result.requiresPharmacistVerification).toBe(true);
    expect(result.message).toBe(DDI_COPY.SEVERE);
    expect(result.licensed).toBe(false);
  });

  it("surfaces MODERATE", () => {
    bindDdiDataset(fixture([entry(MED_A, MED_B, "MODERATE")], [MED_A, MED_B]));
    expect(evaluateDdi([MED_A, MED_B]).severity).toBe("MODERATE");
  });

  it("surfaces MINOR without requiring a pharmacist", () => {
    bindDdiDataset(fixture([entry(MED_A, MED_B, "MINOR")], [MED_A, MED_B]));

    const result = evaluateDdi([MED_A, MED_B]);

    expect(result.severity).toBe("MINOR");
    expect(result.requiresPharmacistVerification).toBe(false);
    expect(result.message).toBe(DDI_COPY.MINOR);
  });

  it("reports NONE only when every medicine is covered and no finding exists", () => {
    bindDdiDataset(fixture([], [MED_A, MED_B]));
    expect(evaluateDdi([MED_A, MED_B]).severity).toBe("NONE");
  });
});

describe("coverage escalation", () => {
  it("escalates an otherwise MINOR result to UNKNOWN when a medicine is uncovered", () => {
    bindDdiDataset(fixture([entry(MED_A, MED_B, "MINOR")], [MED_A]));

    const result = evaluateDdi([MED_A, MED_B, MED_C]);

    expect(result.severity).toBe("UNKNOWN");
    expect(result.requiresPharmacistVerification).toBe(true);
  });

  it("never downgrades a found SEVERE because coverage is incomplete", () => {
    bindDdiDataset(fixture([entry(MED_A, MED_B, "SEVERE")], [MED_A]));
    expect(evaluateDdi([MED_A, MED_B, MED_C]).severity).toBe("SEVERE");
  });
});

describe("pair identity", () => {
  it("resolves a pair regardless of the order the ids arrive in", () => {
    bindDdiDataset(fixture([entry(MED_A, MED_B, "MODERATE")], [MED_A, MED_B]));

    expect(evaluateDdi([MED_A, MED_B]).findings).toHaveLength(1);
    expect(evaluateDdi([MED_B, MED_A]).findings).toHaveLength(1);
  });
});

describe("dataset-versioned cache", () => {
  it("reuses one result for reordered ids", () => {
    bindDdiDataset(fixture([entry(MED_A, MED_B, "MODERATE")], [MED_A, MED_B]));

    expect(evaluateDdi([MED_A, MED_B])).toBe(evaluateDdi([MED_B, MED_A]));
  });

  it("invalidates every entry when a new dataset version is bound", () => {
    bindDdiDataset(fixture([entry(MED_A, MED_B, "MODERATE")], [MED_A, MED_B], "fixture-1"));
    const before = evaluateDdi([MED_A, MED_B]);
    expect(before.datasetVersion).toBe("fixture-1");

    bindDdiDataset(fixture([entry(MED_A, MED_B, "SEVERE")], [MED_A, MED_B], "fixture-2"));
    const after = evaluateDdi([MED_A, MED_B]);

    expect(after).not.toBe(before);
    expect(after.datasetVersion).toBe("fixture-2");
    expect(after.severity).toBe("SEVERE");
  });
});

describe("copy safety", () => {
  it("never publishes a reassuring word in any severity message", () => {
    for (const message of Object.values(DDI_COPY)) {
      const lower = message.toLowerCase();
      for (const word of DDI_FORBIDDEN_WORDS) {
        expect(lower.includes(word)).toBe(false);
      }
    }
  });
});

describe("dataset binding guard", () => {
  it("refuses a dataset labelled both licensed and test data", () => {
    expect(() =>
      bindDdiDataset({
        meta: { version: "bad", licensed: true, isTestData: true },
        pairs: new Map(),
        coveredMedicineIds: new Set(),
      }),
    ).toThrow();
  });

  it("starts from a dataset that covers nothing", () => {
    const uncovered = createUncoveredDdiDataset();
    expect(uncovered.meta.version).toBe("UNCOVERED");
    expect(uncovered.pairs.size).toBe(0);
    expect(uncovered.coveredMedicineIds.size).toBe(0);
  });
});

describe("performance (fixture only, not licensed data)", () => {
  it("evaluates 20 items well inside the p95 target", () => {
    const ids = Array.from({ length: 20 }, (_, index) =>
      `64b7f1c2a1d3e4f5a6b7c9${index.toString().padStart(2, "0")}`,
    );
    // A dense fixture: every pair interacts, so this is the worst case for the pair loop.
    const pairs: Array<[string, DdiPairEntry]> = [];
    for (let left = 0; left < ids.length; left += 1) {
      for (let right = left + 1; right < ids.length; right += 1) {
        pairs.push(entry(ids[left], ids[right], "MINOR"));
      }
    }
    bindDdiDataset(fixture(pairs, ids, "fixture-perf"));

    const started = performance.now();
    const result = evaluateDdi(ids);
    const elapsed = performance.now() - started;

    expect(result.findings).toHaveLength((20 * 19) / 2);
    // Fixture-only measurement; a licensed dataset is required for the contractual number (B2).
    expect(elapsed).toBeLessThan(DDI_P95_TARGET_MS);
  });
});
