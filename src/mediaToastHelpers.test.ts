// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import {
  formatMediaToastSubtitle,
  getEnterOffset,
  normalizeToastDuration,
  normalizeToastPosition,
} from "./mediaToastHelpers";

describe("mediaToastHelpers", () => {
  test("formats artist and source name cleanly", () => {
    expect(formatMediaToastSubtitle("Daft Punk", "Spotify")).toBe("Daft Punk · Spotify");
    expect(formatMediaToastSubtitle("Daft Punk", "")).toBe("Daft Punk");
    expect(formatMediaToastSubtitle("", "YouTube")).toBe("YouTube");
    expect(formatMediaToastSubtitle("", "")).toBe("");
    expect(formatMediaToastSubtitle("  Daft Punk  ", "  Spotify  ")).toBe("Daft Punk · Spotify");
    expect(formatMediaToastSubtitle("   ", "Spotify")).toBe("Spotify");
  });

  test("computes horizontal slide direction per corner", () => {
    expect(getEnterOffset("top-left")).toEqual({ x: -14, y: 0 });
    expect(getEnterOffset("bottom-left")).toEqual({ x: -14, y: 0 });
    expect(getEnterOffset("top-right")).toEqual({ x: 14, y: 0 });
    expect(getEnterOffset("bottom-right")).toEqual({ x: 14, y: 0 });
  });

  test("normalizes position and duration with safe fallbacks", () => {
    expect(normalizeToastPosition("top-left")).toBe("top-left");
    expect(normalizeToastPosition("top-right")).toBe("top-right");
    expect(normalizeToastPosition("bottom-left")).toBe("bottom-left");
    expect(normalizeToastPosition("bottom-right")).toBe("bottom-right");
    expect(normalizeToastPosition(" TOP-RIGHT ")).toBe("top-right");
    expect(normalizeToastPosition("invalid")).toBe("top-left");
    expect(normalizeToastPosition(null)).toBe("top-left");
    expect(normalizeToastPosition(undefined)).toBe("top-left");

    expect(normalizeToastDuration("2000")).toBe(2000);
    expect(normalizeToastDuration("3000")).toBe(3000);
    expect(normalizeToastDuration("4000")).toBe(4000);
    expect(normalizeToastDuration(2000)).toBe(2000);
    expect(normalizeToastDuration(" 4000 ")).toBe(4000);
    expect(normalizeToastDuration("999")).toBe(3000);
    expect(normalizeToastDuration(null)).toBe(3000);
    expect(normalizeToastDuration(undefined)).toBe(3000);
  });
});
