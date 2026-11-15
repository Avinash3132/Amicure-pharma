import { describe, expect, it } from "vitest";
import { MedicineSearchSchema } from "./src";

describe("MedicineSearchSchema", () => {
  it("parses false and true prescription query filters as booleans", () => {
    expect(MedicineSearchSchema.parse({ rxRequired: "false" }).rxRequired).toBe(false);
    expect(MedicineSearchSchema.parse({ rxRequired: "true" }).rxRequired).toBe(true);
  });

  it("rejects invalid prescription query filters", () => {
    expect(() => MedicineSearchSchema.parse({ rxRequired: "yes" })).toThrow();
  });
});
