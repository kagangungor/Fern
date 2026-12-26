export interface ForecastDay {
  date: string;
  high: number;
  low: number;
  condition: string;
  precipChance: number | null;
}

// WMO weather interpretation codes
// https://open-meteo.com/en/docs#weathervariables
export const WMO_CODES: Record<number, string> = {
  0: "Clear",
  1: "Mostly Clear",
  2: "Partly Cloudy",
  3: "Overcast",
  45: "Foggy",
  48: "Foggy",
  51: "Drizzle",
  53: "Drizzle",
  55: "Drizzle",
  56: "Freezing Drizzle",
  57: "Freezing Drizzle",
  61: "Rainy",
  63: "Rainy",
  65: "Rainy",
  66: "Freezing Rain",
  67: "Freezing Rain",
  71: "Snowy",
  73: "Snowy",
  75: "Snowy",
  77: "Snowy",
  80: "Rain Showers",
  81: "Rain Showers",
  82: "Rain Showers",
  85: "Snow Showers",
  86: "Snow Showers",
  95: "Stormy",
  96: "Stormy",
  99: "Stormy",
};

interface OpenMeteoDaily {
  time?: unknown;
  weather_code?: unknown;
  temperature_2m_max?: unknown;
  temperature_2m_min?: unknown;
  precipitation_probability_max?: unknown;
}

export function parseDailyForecast(daily: unknown, maxDays = 5): ForecastDay[] {
  if (!daily || typeof daily !== "object") return [];
  const d = daily as OpenMeteoDaily;
  if (
    !Array.isArray(d.time) ||
    !Array.isArray(d.temperature_2m_max) ||
    !Array.isArray(d.temperature_2m_min) ||
    !Array.isArray(d.weather_code)
  ) {
    return [];
  }

  const precipArr = Array.isArray(d.precipitation_probability_max)
    ? d.precipitation_probability_max
    : [];
  const count = Math.min(
    maxDays,
    d.time.length,
    d.temperature_2m_max.length,
    d.temperature_2m_min.length,
    d.weather_code.length,
  );

  const days: ForecastDay[] = [];
  for (let i = 0; i < count; i++) {
    const date = d.time[i];
    const maxVal = d.temperature_2m_max[i];
    const minVal = d.temperature_2m_min[i];
    const code = d.weather_code[i];
    if (
      typeof date !== "string" ||
      typeof maxVal !== "number" ||
      !Number.isFinite(maxVal) ||
      typeof minVal !== "number" ||
      !Number.isFinite(minVal)
    ) {
      continue;
    }
    const rawPrecip = precipArr[i];
    const precipChance =
      typeof rawPrecip === "number" && Number.isFinite(rawPrecip)
        ? Math.max(0, Math.min(100, Math.round(rawPrecip)))
        : null;
    days.push({
      date,
      high: Math.round(maxVal),
      low: Math.round(minVal),
      condition: typeof code === "number" ? WMO_CODES[code] || "Unknown" : "Unknown",
      precipChance,
    });
  }

  return days;
}

export function parseCachedForecast(raw: string | null): ForecastDay[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is ForecastDay =>
          !!item &&
          typeof item === "object" &&
          typeof item.date === "string" &&
          typeof item.high === "number" &&
          Number.isFinite(item.high) &&
          typeof item.low === "number" &&
          Number.isFinite(item.low) &&
          typeof item.condition === "string",
      )
      .slice(0, 5)
      .map((item) => ({
        date: item.date,
        high: Math.round(item.high),
        low: Math.round(item.low),
        condition: item.condition,
        precipChance:
          typeof item.precipChance === "number" && Number.isFinite(item.precipChance)
            ? Math.max(0, Math.min(100, Math.round(item.precipChance)))
            : null,
      }));
  } catch {
    return [];
  }
}

export function formatForecastDayLabel(
  isoDate: string,
  index: number,
  locale: string,
  todayLabel: string,
): string {
  if (index === 0) return todayLabel;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const localDate = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(localDate.getTime())) return isoDate;
  return localDate.toLocaleDateString(locale, { weekday: "short" });
}
