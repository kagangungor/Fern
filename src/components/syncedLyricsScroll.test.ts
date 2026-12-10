// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import { computeCenteredScrollTop } from "./SyncedLyricsView";

describe("computeCenteredScrollTop", () => {
  test("centers an active lyric line inside the scroll container", () => {
    // containerTop=100, clientHeight=120, scrollHeight=600, currentScrollTop=50
    // lineTop=260, lineHeight=20 -> delta=160 -> raw = 50 + 160 - (120-20)/2 = 160
    expect(computeCenteredScrollTop(50, 100, 120, 600, 260, 20)).toBe(160);
  });

  test("clamps scrollTop to 0 near the top of the lyrics list", () => {
    expect(computeCenteredScrollTop(0, 100, 120, 600, 110, 20)).toBe(0);
  });

  test("clamps scrollTop to maxScroll near the bottom of the lyrics list", () => {
    // maxScroll = 600 - 120 = 480
    expect(computeCenteredScrollTop(420, 100, 120, 600, 240, 20)).toBe(480);
  });

  test("returns 0 when content does not overflow container", () => {
    expect(computeCenteredScrollTop(0, 100, 120, 90, 140, 20)).toBe(0);
  });
});
