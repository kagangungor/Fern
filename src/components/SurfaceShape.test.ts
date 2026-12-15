// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import { computeSurfacePaths } from "./SurfaceShape";

describe("computeSurfacePaths", () => {
  test("returns hidden clip and empty outline when dimensions are zero", () => {
    const res = computeSurfacePaths("top", 0, 0, 13, 18, 18);
    expect(res.fillClipPath).toBe("inset(0 0 100% 0)");
    expect(res.outlinePath).toBe("");
  });

  test("generates closed clip path and open outline path for flared top notch", () => {
    const res = computeSurfacePaths("top", 380, 268, 13, 18, 18);
    expect(res.fillClipPath.startsWith("path('M 0 0")).toBe(true);
    expect(res.fillClipPath.endsWith(" Z')")).toBe(true);
    expect(res.outlinePath.startsWith("M -13 0")).toBe(true);
    expect(res.outlinePath.endsWith("Z")).toBe(false);
  });

  test("generates closed outline path for floating top notch (flare = 0)", () => {
    const res = computeSurfacePaths("top", 300, 146, 0, 18, 18);
    expect(res.fillClipPath.endsWith(" Z')")).toBe(true);
    expect(res.outlinePath.endsWith("Z")).toBe(true);
  });

  test("generates valid paths for bottom dock and left/right overlays", () => {
    const dock = computeSurfacePaths("bottom", 420, 64, 13, 18, 0);
    const left = computeSurfacePaths("left", 42, 196, 13, 18, 0);
    const right = computeSurfacePaths("right", 42, 196, 13, 18, 0);
    expect(dock.fillClipPath.startsWith("path('")).toBe(true);
    expect(dock.outlinePath.length).toBeGreaterThan(10);
    expect(left.fillClipPath.startsWith("path('")).toBe(true);
    expect(right.fillClipPath.startsWith("path('")).toBe(true);
  });
});
