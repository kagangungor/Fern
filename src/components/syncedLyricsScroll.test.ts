// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import { computeCenteredScrollTop, shouldCenterLyrics, MIN_SCROLL_CENTER_HEIGHT } from "./SyncedLyricsView";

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

describe("shouldCenterLyrics", () => {
  test("skips centering while container is still collapsed", () => {
    expect(shouldCenterLyrics(0, false)).toBe(false);
    expect(shouldCenterLyrics(MIN_SCROLL_CENTER_HEIGHT - 1, false)).toBe(false);
  });

  test("skips centering while user is manually scrolling", () => {
    expect(shouldCenterLyrics(118, true)).toBe(false);
  });

  test("allows centering once container has usable height and user is idle", () => {
    expect(shouldCenterLyrics(MIN_SCROLL_CENTER_HEIGHT, false)).toBe(true);
    expect(shouldCenterLyrics(118, false)).toBe(true);
  });
});
