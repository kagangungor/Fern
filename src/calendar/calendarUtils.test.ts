// @ts-expect-error -- bun:test is provided by the Bun test runner without @types/bun installed
import { describe, expect, test } from "bun:test";
import type { CalEvent } from "../hooks/useCaldav";
import {
  addDays,
  countEventsInView,
  eventsOn,
  resolveCalendarShortcut,
  sameDay,
  shiftAnchor,
  startOfDay,
} from "./calendarUtils";

function makeEvent(partial: Partial<CalEvent> & { uid: string; start: number; end: number }): CalEvent {
  return {
    calendar: "Personal",
    color: "#3b82f6",
    title: "Event",
    location: null,
    allDay: false,
    ...partial,
  };
}

describe("calendarUtils", () => {
  test("eventsOn returns overlapping events sorted with allDay first then start ascending", () => {
    const day = new Date(2026, 11, 12);
    const eLate = makeEvent({
      uid: "local:1",
      title: "Late",
      start: new Date(2026, 11, 12, 15, 0).getTime(),
      end: new Date(2026, 11, 12, 16, 0).getTime(),
    });
    const eEarly = makeEvent({
      uid: "local:2",
      title: "Early",
      start: new Date(2026, 11, 12, 9, 0).getTime(),
      end: new Date(2026, 11, 12, 10, 0).getTime(),
    });
    const eAllDay = makeEvent({
      uid: "local:3",
      title: "Holiday",
      allDay: true,
      start: new Date(2026, 11, 12, 0, 0).getTime(),
      end: new Date(2026, 11, 13, 0, 0).getTime(),
    });
    const eOther = makeEvent({
      uid: "local:4",
      title: "Next day",
      start: new Date(2026, 11, 13, 9, 0).getTime(),
      end: new Date(2026, 11, 13, 10, 0).getTime(),
    });

    const list = eventsOn([eLate, eOther, eEarly, eAllDay], day);
    expect(list.map((e) => e.uid)).toEqual(["local:3", "local:2", "local:1"]);
  });

  test("shiftAnchor moves by month, week, or day and snaps to today when landing in current month", () => {
    const today = new Date(2026, 11, 12);
    const jan = shiftAnchor("month", today, 1, today);
    expect(sameDay(jan, new Date(2027, 0, 1))).toBe(true);

    const backToDec = shiftAnchor("month", jan, -1, today);
    expect(sameDay(backToDec, today)).toBe(true);

    const nextWeek = shiftAnchor("week", today, 1, today);
    expect(sameDay(nextWeek, addDays(today, 7))).toBe(true);

    const prevDay = shiftAnchor("day", today, -1, today);
    expect(sameDay(prevDay, addDays(today, -1))).toBe(true);
  });

  test("countEventsInView counts unique events overlapping month, week, day, and agenda windows", () => {
    const today = startOfDay(new Date(2026, 11, 12));
    const events: CalEvent[] = [
      makeEvent({
        uid: "a",
        start: new Date(2026, 11, 12, 10, 0).getTime(),
        end: new Date(2026, 11, 12, 11, 0).getTime(),
      }),
      makeEvent({
        uid: "b",
        start: new Date(2026, 11, 13, 10, 0).getTime(),
        end: new Date(2026, 11, 13, 11, 0).getTime(),
      }),
      makeEvent({
        uid: "c",
        start: new Date(2026, 11, 28, 10, 0).getTime(),
        end: new Date(2026, 11, 28, 11, 0).getTime(),
      }),
      makeEvent({
        uid: "d",
        start: new Date(2027, 1, 5, 10, 0).getTime(),
        end: new Date(2027, 1, 5, 11, 0).getTime(),
      }),
    ];

    expect(countEventsInView("day", today, today, events, 1)).toBe(1);
    expect(countEventsInView("week", today, today, events, 1)).toBe(2);
    expect(countEventsInView("month", today, today, events, 1)).toBe(3);
    expect(countEventsInView("agenda", today, today, events, 1)).toBe(3);
  });

  test("resolveCalendarShortcut maps keys and ignores modifiers, inputs, and modal state", () => {
    expect(resolveCalendarShortcut({ key: "ArrowLeft", view: "month", modalOpen: false })).toEqual({ type: "shift", dir: -1 });
    expect(resolveCalendarShortcut({ key: "ArrowRight", view: "week", modalOpen: false })).toEqual({ type: "shift", dir: 1 });
    expect(resolveCalendarShortcut({ key: "ArrowRight", view: "agenda", modalOpen: false })).toBeNull();
    expect(resolveCalendarShortcut({ key: "t", view: "month", modalOpen: false })).toEqual({ type: "today" });
    expect(resolveCalendarShortcut({ key: "N", view: "day", modalOpen: false })).toEqual({ type: "new-event" });
    expect(resolveCalendarShortcut({ key: "1", view: "month", modalOpen: false })).toEqual({ type: "view", view: "day" });
    expect(resolveCalendarShortcut({ key: "2", view: "month", modalOpen: false })).toEqual({ type: "view", view: "week" });
    expect(resolveCalendarShortcut({ key: "3", view: "day", modalOpen: false })).toEqual({ type: "view", view: "month" });
    expect(resolveCalendarShortcut({ key: "4", view: "day", modalOpen: false })).toEqual({ type: "view", view: "agenda" });

    expect(resolveCalendarShortcut({ key: "t", view: "month", modalOpen: true })).toBeNull();
    expect(resolveCalendarShortcut({ key: "t", view: "month", modalOpen: false, isEditableTarget: true })).toBeNull();
    expect(resolveCalendarShortcut({ key: "n", view: "month", modalOpen: false, hasModifier: true })).toBeNull();
  });
});
