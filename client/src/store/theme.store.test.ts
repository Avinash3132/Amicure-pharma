import { describe, expect, it } from "vitest";
import { useThemeStore } from "./theme.store";

describe("Theme Store", () => {
  it("uses light mode for first-time visitors", () => {
    expect(useThemeStore.getState().theme).toBe("light");
  });
});
