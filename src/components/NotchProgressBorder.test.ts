// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import { computeProgressBorderPath, PROGRESS_BORDER_INSET } from "./NotchProgressBorder";

describe("computeProgressBorderPath", () => {
  test("returns empty string for zero or negative dimensions", () => {
    expect(computeProgressBorderPath(0, 36, 18, 14, 18)).toBe("");
    expect(computeProgressBorderPath(200, 0, 18, 14, 18)).toBe("");
  });

  test("aligns stroke path to SurfaceShape's 0.5px inset with sub-pixel dimensions", () => {
    expect(PROGRESS_BORDER_INSET).toBe(0.5);
    const path = computeProgressBorderPath(200.5, 44.5, 18, 14, 18);
    expect(path).toContain("0.5 14");
    expect(path).toContain("17.5 17.5");
    expect(path).toContain("18 44");
    expect(path).toContain("200 26.5");
  });

  test("handles floating (zero flare) notch geometry", () => {
    const path = computeProgressBorderPath(180, 40, 16, 0, 16);
    expect(path.startsWith("M 0.5 16")).toBe(true);
    expect(path).toContain("179.5 24");
  });
});
