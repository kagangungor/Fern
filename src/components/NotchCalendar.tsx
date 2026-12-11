import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { CaldavState, CalEvent } from "../hooks/useCaldav";
import { dateLocale, startOfWeek, useT, weekdayNames } from "../i18n";
import { daysSinceWeekStart, useWeekStart } from "../weekStart";

type View = "day" | "week" | "month" | "agenda";

const VIEWS: { id: View; labelKey: string }[] = [
  { id: "day", labelKey: "calendar.view.day" },
  { id: "week", labelKey: "calendar.view.week" },
  { id: "month", labelKey: "calendar.view.month" },
  { id: "agenda", labelKey: "calendar.view.agenda" },
];

const VIEW_KEY = "fern-calendar-view";
const AGENDA_DAYS = 14;

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

function eventsOn(events: CalEvent[], day: Date): CalEvent[] {
  const from = day.getTime();
  const to = addDays(day, 1).getTime();
  return events
    .filter((e) => e.start < to && e.end > from)
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start);
}

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    return;
  }
}

function readView(): View {
  try {
    const saved = localStorage.getItem(VIEW_KEY);
    if (saved === "day" || saved === "week" || saved === "month" || saved === "agenda") return saved;
  } catch {
    return "month";
  }
  return "month";
}

function colorVar(e: CalEvent): React.CSSProperties {
  return { ["--c" as string]: e.color ?? "var(--fern-text, #fff)" };
}

interface Props {
  caldav: CaldavState;
  hour12: boolean;
  onContentHeight?: (height: number) => void;
  onTooltip?: (text: string | null) => void;
}

export function NotchCalendar({ caldav, hour12, onContentHeight, onTooltip }: Props) {
  const t = useT();
  const weekStart = useWeekStart();
  const connected = caldav.connected;
  const today = startOfDay(new Date());
  const [view, setViewState] = useState<View>(readView);
  const [anchor, setAnchor] = useState<Date>(today);
  const containerRef = useRef<HTMLDivElement>(null);
  const lastReportedHeightRef = useRef<number | null>(null);

  const reportHeight = () => {
    if (!onContentHeight) return;
    const el = containerRef.current;
    if (!el) return;
    // 36px main-row + 1px margin-top + 12px top padding + 14px bottom padding + 1px buffer = 64px
    const next = Math.ceil(64 + el.offsetHeight);
    if (next === lastReportedHeightRef.current) return;
    lastReportedHeightRef.current = next;
    onContentHeight(next);
  };

  useLayoutEffect(() => {
    reportHeight();
  }, [onContentHeight, connected, view, anchor, caldav.events]);

  useEffect(() => {
    if (!onContentHeight) return;
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(reportHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, [onContentHeight]);

  const time = (ms: number) => new Date(ms).toLocaleTimeString(dateLocale(), { hour: "numeric", minute: "2-digit", hourCycle: hour12 ? "h12" : "h23" });

  const setView = (next: View) => {
    setViewState(next);
    remember(VIEW_KEY, next);
    invoke("save_setting", { key: VIEW_KEY, value: next }).catch(() => {});
  };

  const shift = (dir: number) => {
    const current = connected ? view : "month";
    if (current === "month") {
      const next = new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1);
      setAnchor(next.getFullYear() === today.getFullYear() && next.getMonth() === today.getMonth() ? today : next);
    } else if (current === "week") {
      setAnchor(addDays(anchor, 7 * dir));
    } else {
      setAnchor(addDays(anchor, dir));
    }
  };

  const openDay = (day: Date) => {
    setAnchor(day);
    setView("day");
  };

  const activeView: View = connected ? view : "month";

  let title: string;
  if (activeView === "week") {
    const first = startOfWeek(anchor, weekStart);
    const last = addDays(first, 6);
    const fmt = (d: Date) => d.toLocaleDateString(dateLocale(), { month: "short", day: "numeric" });
    title = `${fmt(first)} – ${first.getMonth() === last.getMonth() ? last.getDate() : fmt(last)}`;
  } else if (activeView === "day") {
    title = anchor.toLocaleDateString(dateLocale(), { weekday: "short", month: "short", day: "numeric" });
  } else if (activeView === "agenda") {
    title = t("calendar.upcoming");
  } else {
    title = anchor.toLocaleDateString(dateLocale(), { month: "long", year: "numeric" });
  }

  const showToday = activeView !== "agenda" && !sameDay(anchor, today);

  return (
    <div ref={containerRef} className={`calendar-container${connected ? " with-agenda" : ""}`}>
      <div className="calendar-header">
        <span className="month-year">{title}</span>
        <span className="cal-nav-group">
          <button
            className="cal-open"
            onClick={() => {
              onTooltip?.(null);
              invoke("open_calendar_window").catch(() => {});
            }}
            onMouseEnter={onTooltip ? () => onTooltip(t("calendar.openFull")) : undefined}
            onMouseLeave={onTooltip ? () => onTooltip(null) : undefined}
            title={onTooltip ? undefined : t("calendar.openFull")}
            aria-label={t("calendar.openFull")}
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M15 3h6v6" />
              <path d="M10 14L21 3" />
              <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
            </svg>
            <span>{t("calendar.open")}</span>
          </button>
          {showToday && (
            <button className="cal-today" onClick={() => setAnchor(today)}>
              {t("calendar.today")}
            </button>
          )}
          {activeView !== "agenda" && (
            <>
              <button className="cal-nav" onClick={() => shift(-1)} aria-label={t("calendar.previous")}>
                &#8249;
              </button>
              <button className="cal-nav" onClick={() => shift(1)} aria-label={t("calendar.next")}>
                &#8250;
              </button>
            </>
          )}
        </span>
      </div>

      {connected && (
        <div className="cal-views" role="tablist">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              role="tab"
              aria-selected={view === v.id}
              className={view === v.id ? "active" : ""}
              onClick={() => setView(v.id)}
            >
              {t(v.labelKey)}
            </button>
          ))}
        </div>
      )}

      {activeView === "month" && (
        <>
          <MonthGrid anchor={anchor} today={today} events={caldav.events} connected={connected} onPick={setAnchor} weekStart={weekStart} />
          {connected && (
            <SelectedDay day={anchor} events={caldav.events} time={time} onOpen={() => openDay(anchor)} />
          )}
        </>
      )}
      {connected && activeView === "week" && (
        <WeekList anchor={anchor} today={today} events={caldav.events} time={time} onOpen={openDay} weekStart={weekStart} />
      )}
      {connected && activeView === "day" && <DayList day={anchor} events={caldav.events} time={time} />}
      {connected && activeView === "agenda" && (
        <AgendaList today={today} events={caldav.events} time={time} onOpen={openDay} />
      )}
    </div>
  );
}

interface MonthProps {
  anchor: Date;
  today: Date;
  events: CalEvent[];
  connected: boolean;
  onPick: (day: Date) => void;
  weekStart: number;
}

function MonthGrid({ anchor, today, events, connected, onPick, weekStart }: MonthProps) {
  const year = anchor.getFullYear();
  const month = anchor.getMonth();
  const totalDays = new Date(year, month + 1, 0).getDate();
  const firstOfMonth = new Date(year, month, 1);
  const startDay = daysSinceWeekStart(firstOfMonth, weekStart);

  const byDay = useMemo(() => {
    if (!connected) return [];
    return Array.from({ length: totalDays }, (_, i) => eventsOn(events, new Date(year, month, i + 1)));
  }, [connected, events, year, month, totalDays]);

  const cells = [];
  for (let i = 0; i < startDay; i++) {
    cells.push(<div key={`empty-${i}`} className="calendar-day empty" />);
  }
  for (let i = 1; i <= totalDays; i++) {
    const day = new Date(year, month, i);
    const list = byDay[i - 1] ?? [];
    const classes = ["calendar-day"];
    if (sameDay(day, today)) classes.push("today");
    if (list.length) classes.push("has-events", list.length >= 4 ? "lvl-3" : list.length >= 2 ? "lvl-2" : "lvl-1");
    if (sameDay(day, anchor)) classes.push("selected");
    const colors = Array.from(new Set(list.map((e) => e.color ?? "currentColor"))).slice(0, 3);
    cells.push(
      <div key={i} className={classes.join(" ")} onClick={() => onPick(day)}>
        {i}
        {colors.length > 0 && (
          <span className="event-dots">
            {colors.map((c) => (
              <span key={c} className="event-dot" style={{ background: c }} />
            ))}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="calendar-grid">
      {weekdayNames("narrow", weekStart).map((d, i) => (
        <div key={`${d}-${i}`} className="day-name">
          {d}
        </div>
      ))}
      {cells}
    </div>
  );
}

interface TimeProps {
  time: (ms: number) => string;
}

function SelectedDay({ day, events, time, onOpen }: TimeProps & { day: Date; events: CalEvent[]; onOpen: () => void }) {
  const t = useT();
  const list = eventsOn(events, day);
  const label = day.toLocaleDateString(dateLocale(), { weekday: "short", day: "numeric" });
  return (
    <div className="calendar-agenda">
      <button className="agenda-title" onClick={onOpen}>
        {label} <span aria-hidden>&#8250;</span>
      </button>
      {list.length === 0 ? (
        <div className="agenda-empty">{t("calendar.noEvents")}</div>
      ) : (
        <div className="agenda-list">
          {list.map((e, i) => (
            <div key={`${e.uid}-${e.start}-${i}`} className="agenda-item" style={colorVar(e)} title={e.location ? `${e.title} · ${e.location}` : e.title}>
              <span className="agenda-dot" />
              <span className="agenda-time">{e.allDay ? t("calendar.allDay") : time(e.start)}</span>
              <span className="agenda-name">{e.title}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Chip({ event, time }: TimeProps & { event: CalEvent }) {
  const t = useT();
  return (
    <span className="cal-chip" style={colorVar(event)} title={event.location ? `${event.title} · ${event.location}` : event.title}>
      <i>{event.allDay ? t("calendar.allDay") : time(event.start)}</i>
      <span>{event.title}</span>
    </span>
  );
}

function WeekList({ anchor, today, events, time, onOpen, weekStart }: TimeProps & { anchor: Date; today: Date; events: CalEvent[]; onOpen: (d: Date) => void; weekStart: number }) {
  const t = useT();
  const first = startOfWeek(anchor, weekStart);
  return (
    <div className="cal-scroll">
      {Array.from({ length: 7 }, (_, i) => {
        const day = addDays(first, i);
        const list = eventsOn(events, day);
        return (
          <button key={i} className={`cal-week-row${sameDay(day, today) ? " today" : ""}`} onClick={() => onOpen(day)}>
            <span className="cal-week-label">
              <em>{day.toLocaleDateString(dateLocale(), { weekday: "short" })}</em>
              <b>{day.getDate()}</b>
            </span>
            <span className="cal-week-events">
              {list.length === 0 && <span className="cal-none">{t("calendar.free")}</span>}
              {list.slice(0, 2).map((e, k) => (
                <Chip key={`${e.uid}-${e.start}-${k}`} event={e} time={time} />
              ))}
              {list.length > 2 && <span className="cal-more">{t("calendar.more", { count: list.length - 2 })}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function DayList({ day, events, time }: TimeProps & { day: Date; events: CalEvent[] }) {
  const t = useT();
  const list = eventsOn(events, day);
  const [nowMs] = useState(() => Date.now());
  if (list.length === 0) {
    return <div className="cal-empty">{t("calendar.nothingPlanned")}</div>;
  }
  return (
    <div className="cal-scroll">
      {list.map((e, i) => {
        const live = !e.allDay && e.start <= nowMs && e.end > nowMs;
        return (
          <div key={`${e.uid}-${e.start}-${i}`} className="cal-day-event" style={colorVar(e)}>
            <span className="cal-day-time">
              {e.allDay ? (
                <b>{t("calendar.allDay")}</b>
              ) : (
                <>
                  <b>{time(e.start)}</b>
                  <span>{time(e.end)}</span>
                </>
              )}
            </span>
            <span className="cal-day-body">
              <span className="cal-day-title">
                {e.title}
                {live && <em>{t("calendar.now")}</em>}
              </span>
              <span className="cal-day-meta">{[e.location, e.calendar].filter(Boolean).join(" · ")}</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

function AgendaList({ today, events, time, onOpen }: TimeProps & { today: Date; events: CalEvent[]; onOpen: (d: Date) => void }) {
  const t = useT();
  const groups = Array.from({ length: AGENDA_DAYS }, (_, i) => addDays(today, i))
    .map((day) => ({ day, list: eventsOn(events, day) }))
    .filter((g) => g.list.length > 0);

  if (groups.length === 0) {
    return <div className="cal-empty">{t("calendar.agenda.empty", { days: AGENDA_DAYS })}</div>;
  }

  const heading = (day: Date) => {
    const diff = Math.round((day.getTime() - today.getTime()) / 86_400_000);
    if (diff === 0) return t("calendar.today");
    if (diff === 1) return t("calendar.tomorrow");
    return day.toLocaleDateString(dateLocale(), { weekday: "short", month: "short", day: "numeric" });
  };

  return (
    <div className="cal-scroll">
      {groups.map(({ day, list }) => (
        <div key={day.getTime()} className="cal-agenda-group">
          <button className="cal-agenda-heading" onClick={() => onOpen(day)}>
            {heading(day)}
          </button>
          {list.map((e, i) => (
            <Chip key={`${e.uid}-${e.start}-${i}`} event={e} time={time} />
          ))}
        </div>
      ))}
    </div>
  );
}
