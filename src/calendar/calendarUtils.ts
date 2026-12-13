import type { CSSProperties } from "react";
import type { CalEvent } from "../hooks/useCaldav";
import { startOfWeek } from "../i18n";
import {
  AGENDA_DAYS,
  HIDDEN_KEY,
  VIEW_KEY,
  type CalendarShortcutAction,
  type CalendarView,
} from "./types";

export const isLocalEvent = (e: CalEvent) => e.uid.startsWith("local:");

export function colorStyle(e: CalEvent): CSSProperties {
  return { ["--c" as string]: e.color ?? "var(--fern-text, #fff)" };
}

export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

export const addDays = (d: Date, n: number) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

export const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

export function eventsInRange(events: CalEvent[], from: number, to: number): CalEvent[] {
  return events
    .filter((e) => e.start < to && e.end > from)
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start);
}

export function eventsOn(events: CalEvent[], day: Date): CalEvent[] {
  const from = startOfDay(day).getTime();
  const to = addDays(day, 1).getTime();
  return eventsInRange(events, from, to);
}

export function countEventsInView(
  view: CalendarView,
  anchor: Date,
  today: Date,
  events: CalEvent[],
  weekStart: number,
): number {
  if (view === "day") {
    return eventsOn(events, anchor).length;
  }
  if (view === "week") {
    const first = startOfWeek(startOfDay(anchor), weekStart);
    const to = addDays(first, 7).getTime();
    return eventsInRange(events, first.getTime(), to).length;
  }
  if (view === "month") {
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const nextMonth = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1);
    return eventsInRange(events, first.getTime(), nextMonth.getTime()).length;
  }
  const from = startOfDay(today).getTime();
  const to = addDays(today, AGENDA_DAYS).getTime();
  return eventsInRange(events, from, to).length;
}

export function shiftAnchor(view: CalendarView, anchor: Date, dir: number, today: Date): Date {
  if (view === "month") {
    const next = new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1);
    return next.getFullYear() === today.getFullYear() && next.getMonth() === today.getMonth()
      ? today
      : next;
  }
  if (view === "week") {
    return addDays(anchor, 7 * dir);
  }
  return addDays(anchor, dir);
}

export function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    return;
  }
}

export function readView(): CalendarView {
  try {
    const saved = localStorage.getItem(VIEW_KEY);
    if (saved === "day" || saved === "week" || saved === "month" || saved === "agenda") {
      return saved;
    }
  } catch {
    return "month";
  }
  return "month";
}

export function readHidden(): Set<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]");
    return new Set(
      Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [],
    );
  } catch {
    return new Set();
  }
}

export function resolveCalendarShortcut(input: {
  key: string;
  view: CalendarView;
  modalOpen: boolean;
  isEditableTarget?: boolean;
  hasModifier?: boolean;
}): CalendarShortcutAction | null {
  if (input.modalOpen || input.isEditableTarget || input.hasModifier) return null;

  if (input.key === "ArrowLeft") {
    return input.view === "agenda" ? null : { type: "shift", dir: -1 };
  }
  if (input.key === "ArrowRight") {
    return input.view === "agenda" ? null : { type: "shift", dir: 1 };
  }

  const lower = input.key.toLowerCase();
  if (lower === "t") return { type: "today" };
  if (lower === "n") return { type: "new-event" };
  if (lower === "1") return { type: "view", view: "day" };
  if (lower === "2") return { type: "view", view: "week" };
  if (lower === "3") return { type: "view", view: "month" };
  if (lower === "4") return { type: "view", view: "agenda" };
  return null;
}
