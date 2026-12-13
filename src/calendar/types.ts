export type CalendarView = "day" | "week" | "month" | "agenda";

export const VIEWS: { id: CalendarView; labelKey: string }[] = [
  { id: "day", labelKey: "calendar.view.day" },
  { id: "week", labelKey: "calendar.view.week" },
  { id: "month", labelKey: "calendar.view.month" },
  { id: "agenda", labelKey: "calendar.view.agenda" },
];

export const VIEW_KEY = "fern-calendar-window-view";
export const HIDDEN_KEY = "fern-calendar-hidden";
export const AGENDA_DAYS = 30;

export type CalendarShortcutAction =
  | { type: "shift"; dir: -1 | 1 }
  | { type: "today" }
  | { type: "new-event" }
  | { type: "view"; view: CalendarView };
