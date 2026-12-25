// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import { hexToHsl, hslToHex } from "./theme";

describe("theme HSL conversion", () => {
  test("wraps hue 360 and negative hues instead of falling back to black", () => {
    expect(hslToHex(360, 100, 50)).toBe("#ff0000");
    expect(hslToHex(0, 100, 50)).toBe("#ff0000");
    expect(hslToHex(-360, 100, 50)).toBe("#ff0000");
    expect(hslToHex(720, 100, 50)).toBe("#ff0000");
  });

  test("near-red hex values rounding to 360 wrap cleanly to 0", () => {
    const hsl = hexToHsl("#ff0001");
    expect(hsl.h).toBe(0);
    expect(hslToHex(hsl.h, hsl.s, hsl.l)).toBe("#ff0000");
  });
});
