import { describe, expect, test } from "bun:test";
import { parseDuration, rtlDigitsToDisplay, rtlDigitsToSeconds } from "../src/clockFormat";
import { formatLocalClock } from "../src/notch/utils";
import { formatZoneTime } from "../src/dualClock";

describe("clockFormat RTL odometer helpers", () => {
  test("rtlDigitsToDisplay formats right-to-left digits", () => {
    expect(rtlDigitsToDisplay("")).toBe("00:00");
    expect(rtlDigitsToDisplay("5")).toBe("00:05");
    expect(rtlDigitsToDisplay("130")).toBe("01:30");
    expect(rtlDigitsToDisplay("2500")).toBe("25:00");
    expect(rtlDigitsToDisplay("12500")).toBe("01:25:00");
  });

  test("rtlDigitsToSeconds converts right-to-left digits to seconds", () => {
    expect(rtlDigitsToSeconds("")).toBeNull();
    expect(rtlDigitsToSeconds("0")).toBeNull();
    expect(rtlDigitsToSeconds("45")).toBe(45);
    expect(rtlDigitsToSeconds("130")).toBe(90);
    expect(rtlDigitsToSeconds("2500")).toBe(1500);
    expect(rtlDigitsToSeconds("10000")).toBe(3600);
  });

  test("parseDuration still parses mm and mm:ss inputs", () => {
    expect(parseDuration("25")).toBe(1500);
    expect(parseDuration("1:30")).toBe(90);
  });
});

describe("12h/24h clock formatting (h12 / h23)", () => {
  test("formatLocalClock uses standard h12 (1-12) in 12h mode for tr and en", () => {
    const midnight = new Date(2026, 0, 1, 0, 24);
    const noon = new Date(2026, 0, 1, 12, 24);
    const afternoon = new Date(2026, 0, 1, 13, 24);

    expect(formatLocalClock(midnight, true, "tr")).toBe("ÖÖ 12:24");
    expect(formatLocalClock(noon, true, "tr")).toBe("ÖS 12:24");
    expect(formatLocalClock(afternoon, true, "tr")).toBe("ÖS 01:24");

    expect(formatLocalClock(midnight, true, "en")).toBe("12:24 AM");
    expect(formatLocalClock(noon, true, "en")).toBe("12:24 PM");
    expect(formatLocalClock(afternoon, true, "en")).toBe("01:24 PM");
  });

  test("formatLocalClock uses h23 (00-23) in 24h mode", () => {
    expect(formatLocalClock(new Date(2026, 0, 1, 0, 24), false, "tr")).toBe("00:24");
    expect(formatLocalClock(new Date(2026, 0, 1, 13, 24), false, "tr")).toBe("13:24");
    expect(formatLocalClock(new Date(2026, 0, 1, 0, 24), false, "en")).toBe("00:24");
  });

  test("formatZoneTime uses standard h12 in 12h mode and respects locale without stale cache", () => {
    const utcMidnight = new Date(Date.UTC(2026, 0, 1, 0, 24));
    const utcNoon = new Date(Date.UTC(2026, 0, 1, 12, 24));

    expect(formatZoneTime(utcMidnight, "UTC", true, "tr")).toBe("ÖÖ 12:24");
    expect(formatZoneTime(utcMidnight, "UTC", true, "en")).toBe("12:24 AM");
    expect(formatZoneTime(utcNoon, "UTC", true, "tr")).toBe("ÖS 12:24");
    expect(formatZoneTime(utcMidnight, "UTC", false, "tr")).toBe("00:24");
  });
});
