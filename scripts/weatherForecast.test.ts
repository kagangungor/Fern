// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import {
  formatForecastDayLabel,
  parseCachedForecast,
  parseDailyForecast,
} from "../src/weatherForecast";

describe("parseDailyForecast", () => {
  test("parses up to 5 daily entries with rounded temperatures and WMO conditions", () => {
    const days = parseDailyForecast({
      time: ["2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"],
      weather_code: [0, 2, 61, 71, 95, 3],
      temperature_2m_max: [14.6, 12.2, 9.5, 4.1, 7.8, 10.0],
      temperature_2m_min: [6.4, 5.1, 3.8, -1.6, 2.0, 3.0],
      precipitation_probability_max: [5, 25.4, 80, null, 110, 0],
    });

    expect(days).toHaveLength(5);
    expect(days[0]).toEqual({
      date: "2026-12-26",
      high: 15,
      low: 6,
      condition: "Clear",
      precipChance: 5,
    });
    expect(days[2]).toEqual({
      date: "2026-12-28",
      high: 10,
      low: 4,
      condition: "Rainy",
      precipChance: 80,
    });
    expect(days[3].precipChance).toBeNull();
    expect(days[4].precipChance).toBe(100);
  });

  test("returns empty array for missing or malformed daily payloads", () => {
    expect(parseDailyForecast(null)).toEqual([]);
    expect(parseDailyForecast({})).toEqual([]);
    expect(parseDailyForecast({ time: ["2026-12-26"] })).toEqual([]);
  });
});

describe("parseCachedForecast", () => {
  test("validates cached JSON and ignores corrupt entries", () => {
    const valid = JSON.stringify([
      { date: "2026-12-26", high: 12.4, low: 5.7, condition: "Clear", precipChance: 10 },
      { date: 123, high: "bad" },
    ]);
    expect(parseCachedForecast(valid)).toEqual([
      { date: "2026-12-26", high: 12, low: 6, condition: "Clear", precipChance: 10 },
    ]);
    expect(parseCachedForecast("{not-json")).toEqual([]);
    expect(parseCachedForecast(null)).toEqual([]);
  });
});

describe("formatForecastDayLabel", () => {
  test("labels index 0 as today and formats subsequent ISO dates without timezone drift", () => {
    expect(formatForecastDayLabel("2026-12-26", 0, "en", "Today")).toBe("Today");
    expect(formatForecastDayLabel("2026-12-26", 0, "tr", "Bugün")).toBe("Bugün");
    // 2026-12-27 is Sunday, 2026-12-28 is Monday
    expect(formatForecastDayLabel("2026-12-27", 1, "en", "Today")).toBe("Sun");
    expect(formatForecastDayLabel("2026-12-28", 2, "en", "Today")).toBe("Mon");
    expect(formatForecastDayLabel("invalid", 1, "en", "Today")).toBe("invalid");
  });
});
