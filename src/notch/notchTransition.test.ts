// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import {
  AI_PANEL_ENTER_TRANSITION,
  resolveCompactLyricsSlotHeight,
  resolveNotchSizeTransition,
  shouldUseSmoothAiSpring,
  shouldUseSmoothMusicSpring,
} from "./notchTransition";

describe("resolveCompactLyricsSlotHeight", () => {
  test("locks slot to exact settled height on initial tab entry so counter and controls stay fixed", () => {
    expect(resolveCompactLyricsSlotHeight(true, true, false)).toBe(124);
    expect(resolveCompactLyricsSlotHeight(true, false, false)).toBe(123);
    expect(resolveCompactLyricsSlotHeight(false, true, false)).toBe(2);
    expect(resolveCompactLyricsSlotHeight(false, false, false)).toBe(1);
  });

  test("returns null (flex-driven) once user toggles lyrics in-place", () => {
    expect(resolveCompactLyricsSlotHeight(true, true, true)).toBeNull();
    expect(resolveCompactLyricsSlotHeight(false, true, true)).toBeNull();
  });
});

describe("shouldUseSmoothMusicSpring", () => {
  test("returns true when already hovered and entering or resizing expanded music", () => {
    expect(shouldUseSmoothMusicSpring(true, true)).toBe(true);
  });

  test("returns false for hover-expand from collapsed, collapse, and non-music tabs", () => {
    expect(shouldUseSmoothMusicSpring(false, true)).toBe(false);
    expect(shouldUseSmoothMusicSpring(true, false)).toBe(false);
    expect(shouldUseSmoothMusicSpring(false, false)).toBe(false);
  });
});

describe("shouldUseSmoothAiSpring", () => {
  test("returns true whenever expanded AI is active (tab switch or direct open)", () => {
    expect(shouldUseSmoothAiSpring(true, true)).toBe(true);
    expect(shouldUseSmoothAiSpring(false, true)).toBe(true);
  });

  test("returns false for collapse and non-AI tabs", () => {
    expect(shouldUseSmoothAiSpring(true, false)).toBe(false);
    expect(shouldUseSmoothAiSpring(false, false)).toBe(false);
  });
});

describe("resolveNotchSizeTransition", () => {
  test("preserves original notch springs for expand, collapse, and tab switches", () => {
    expect(resolveNotchSizeTransition(false)).toEqual({
      width: { type: "spring", stiffness: 400, damping: 38 },
      height: { type: "spring", stiffness: 450, damping: 29 },
    });
  });

  test("uses matched critically-damped springs for in-place expanded music resizes", () => {
    const t = resolveNotchSizeTransition(true);
    expect(t.width).toEqual(t.height);
    expect(t.height.type).toBe("spring");
    if (t.height.type !== "spring") return;
    // Damping ratio zeta = damping / (2 * sqrt(stiffness)) should be >= 0.98 (zero visible overshoot)
    const zeta = t.height.damping / (2 * Math.sqrt(t.height.stiffness));
    expect(zeta).toBeGreaterThanOrEqual(0.98);
    expect(zeta).toBeLessThanOrEqual(1.05);
  });

  test("uses a finite ease-out tween for expanded AI so size settles completely before content fades in", () => {
    const t = resolveNotchSizeTransition(false, true);
    expect(t.width).toEqual(t.height);
    expect(t.width.type).toBe("tween");
    if (t.width.type !== "tween") return;
    expect(t.width.duration).toBe(0.16);
    expect(AI_PANEL_ENTER_TRANSITION.delay).toBeGreaterThan(t.width.duration);
  });
});

describe("AI_PANEL_ENTER_TRANSITION", () => {
  test("starts only after the AI size tween has completely finished", () => {
    expect(AI_PANEL_ENTER_TRANSITION.delay).toBe(0.165);
    expect(AI_PANEL_ENTER_TRANSITION.duration).toBe(0.14);
    expect(AI_PANEL_ENTER_TRANSITION.ease).toBe("easeOut");
  });
});
