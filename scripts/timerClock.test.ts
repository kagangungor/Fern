// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import { computeRemainingSeconds, computeTimerEndAt } from "../src/notch/timerClock";

describe("timerClock", () => {
  test("computes remaining seconds from wall-clock end timestamp without drift", () => {
    const start = 1_700_000_000_000;
    const end = computeTimerEndAt(start, 60);

    expect(computeRemainingSeconds(end, start)).toBe(60);
    expect(computeRemainingSeconds(end, start + 1)).toBe(60);
    expect(computeRemainingSeconds(end, start + 1000)).toBe(59);
    // Simulates sleep or timer throttling jumping 45.2s ahead in one tick
    expect(computeRemainingSeconds(end, start + 45_200)).toBe(15);
    expect(computeRemainingSeconds(end, end)).toBe(0);
    expect(computeRemainingSeconds(end, end + 10_000)).toBe(0);
  });

  test("clamps negative durations to zero", () => {
    const start = 1_700_000_000_000;
    expect(computeTimerEndAt(start, -5)).toBe(start);
    expect(computeRemainingSeconds(start, start)).toBe(0);
  });
});
