// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import { computeMarqueeMetrics, marqueeMetricsEqual, MARQUEE_MIN_DURATION, MARQUEE_SPEED } from "./marqueeMetrics";

describe("computeMarqueeMetrics", () => {
  test("reports non-overflowing when text fits within container", () => {
    expect(computeMarqueeMetrics(120, 200)).toEqual({
      isOverflowing: false,
      scrollDistance: 0,
      scrollDuration: MARQUEE_MIN_DURATION,
    });
  });

  test("enforces minimum duration for small overflows", () => {
    const res = computeMarqueeMetrics(230, 200);
    expect(res.isOverflowing).toBe(true);
    expect(res.scrollDistance).toBe(30);
    expect(res.scrollDuration).toBe(MARQUEE_MIN_DURATION);
  });

  test("scales duration linearly for long titles", () => {
    const res = computeMarqueeMetrics(500, 200);
    expect(res.isOverflowing).toBe(true);
    expect(res.scrollDistance).toBe(300);
    expect(res.scrollDuration).toBe(300 / MARQUEE_SPEED);
  });

  test("handles zero container width safely", () => {
    expect(computeMarqueeMetrics(120, 0).isOverflowing).toBe(false);
  });

  test("marqueeMetricsEqual detects identical and changed metrics", () => {
    const a = computeMarqueeMetrics(400, 200);
    const b = computeMarqueeMetrics(400, 200);
    const c = computeMarqueeMetrics(410, 200);
    expect(marqueeMetricsEqual(a, b)).toBe(true);
    expect(marqueeMetricsEqual(a, c)).toBe(false);
  });
});
