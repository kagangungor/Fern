import { describe, expect, test } from "bun:test";
import { createIconRetryTracker, ICON_RETRY_DELAYS_MS } from "../src/dock/iconRetry";

describe("createIconRetryTracker", () => {
  test("deduplicates concurrent in-flight lookups for the same key", () => {
    const tracker = createIconRetryTracker([1500, 4000]);
    expect(tracker.tryBegin("brave", 1000)).toBe(true);
    expect(tracker.tryBegin("brave", 1001)).toBe(false);
    expect(tracker.tryBegin("firefox", 1001)).toBe(true);
  });

  test("enforces backoff delays and caps retries after exhausting schedule", () => {
    const tracker = createIconRetryTracker(ICON_RETRY_DELAYS_MS);
    let now = 10_000;

    for (const expectedDelay of ICON_RETRY_DELAYS_MS) {
      expect(tracker.tryBegin("uwp-app", now)).toBe(true);
      const delay = tracker.markFailure("uwp-app", now);
      expect(delay).toBe(expectedDelay);
      // Poll ticks before the backoff window expires must be skipped.
      expect(tracker.tryBegin("uwp-app", now + expectedDelay - 1)).toBe(false);
      now += expectedDelay;
    }

    // Final attempt after the last backoff delay fails permanently until reset.
    expect(tracker.tryBegin("uwp-app", now)).toBe(true);
    expect(tracker.markFailure("uwp-app", now)).toBeNull();
    expect(tracker.tryBegin("uwp-app", now + 600_000)).toBe(false);
  });

  test("clears failure history on success, resetKey, or clear", () => {
    const tracker = createIconRetryTracker([1000]);

    expect(tracker.tryBegin("a", 0)).toBe(true);
    expect(tracker.markFailure("a", 0)).toBe(1000);
    expect(tracker.tryBegin("a", 500)).toBe(false);

    tracker.resetKey("a");
    expect(tracker.tryBegin("a", 500)).toBe(true);
    tracker.markSuccess("a");
    expect(tracker.tryBegin("a", 500)).toBe(true);

    // Exhaust key "b" then clear everything.
    expect(tracker.tryBegin("b", 0)).toBe(true);
    expect(tracker.markFailure("b", 0)).toBe(1000);
    expect(tracker.tryBegin("b", 1000)).toBe(true);
    expect(tracker.markFailure("b", 1000)).toBeNull();
    expect(tracker.tryBegin("b", 99_000)).toBe(false);

    tracker.clear();
    expect(tracker.tryBegin("b", 99_000)).toBe(true);
  });
});
