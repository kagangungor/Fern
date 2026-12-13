import { StrictMode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { WindowControls } from "./components/WindowControls";
import { initTheme } from "./theme";
import { useCaldav } from "./hooks/useCaldav";
import { useSettingsSync } from "./hooks/useSettingsSync";
import { dateLocale, startOfWeek, useT } from "./i18n";
import { useWeekStart } from "./weekStart";
import { EventEditor, draftFromEvent, newDraft, type EventDraft } from "./EventEditor";
import {
  addDays,
  countEventsInView,
  eventsOn,
  readHidden,
  readView,
  remember,
  resolveCalendarShortcut,
  shiftAnchor,
  startOfDay,
} from "./calendar/calendarUtils";
import { HIDDEN_KEY, VIEW_KEY, type CalendarView } from "./calendar/types";
import { CalendarSidebar } from "./calendar/CalendarSidebar";
import { CalendarHeader } from "./calendar/CalendarHeader";
import { MonthView } from "./calendar/MonthView";
import { WeekView } from "./calendar/WeekView";
import { DayView } from "./calendar/DayView";
import { AgendaView } from "./calendar/AgendaView";
import "./Calendar.css";

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function CalendarWindow() {
  const t = useT();
  const weekStart = useWeekStart();
  const state = useCaldav();
  const today = startOfDay(new Date());
  const [view, setViewState] = useState<CalendarView>(readView);
  const [anchor, setAnchor] = useState<Date>(today);
  const [hidden, setHidden] = useState<Set<string>>(readHidden);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [editing, setEditing] = useState<EventDraft | null>(null);
  const [scale, setScale] = useState(() => parseFloat(localStorage.getItem("fern-scale") || "1.0") || 1.0);
  const [hour12, setHour12] = useState(() => localStorage.getItem("fern-time-format-24h") !== "true");
  const hasRemote = !!state.account || state.links.length > 0;

  useEffect(() => {
    invoke<Record<string, unknown>>("load_settings")
      .then((settings) => {
        const val = settings?.["fern-time-format-24h"];
        if (val !== undefined && val !== null) {
          setHour12(String(val) !== "true");
        }
        const scaleVal = settings?.["fern-scale"];
        if (scaleVal !== undefined && scaleVal !== null) {
          const parsed = parseFloat(String(scaleVal));
          if (Number.isFinite(parsed) && parsed > 0) setScale(parsed);
        }
      })
      .catch(() => {});
  }, []);

  useSettingsSync({
    "fern-time-format-24h": (v) => setHour12(v !== true && String(v) !== "true"),
    "fern-scale": (v) => {
      const parsed = parseFloat(String(v));
      if (Number.isFinite(parsed) && parsed > 0) setScale(parsed);
    },
  });

  useEffect(() => initTheme({ isSettings: true }), []);

  useEffect(() => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => invoke("on_demand_window_ready").catch(() => {})),
    );
    const preventContext = (e: MouseEvent) => e.preventDefault();
    document.addEventListener("contextmenu", preventContext);
    return () => {
      document.removeEventListener("contextmenu", preventContext);
    };
  }, []);

  const setView = (next: CalendarView) => {
    setViewState(next);
    remember(VIEW_KEY, next);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const action = resolveCalendarShortcut({
        key: e.key,
        view,
        modalOpen: editing !== null,
        isEditableTarget: isEditableElement(e.target),
        hasModifier: e.ctrlKey || e.metaKey || e.altKey,
      });
      if (!action) return;
      e.preventDefault();
      if (action.type === "shift") {
        setAnchor((prev) => shiftAnchor(view, prev, action.dir, startOfDay(new Date())));
      } else if (action.type === "today") {
        setAnchor(startOfDay(new Date()));
      } else if (action.type === "new-event") {
        setEditing(newDraft(view === "agenda" ? startOfDay(new Date()) : anchor));
      } else if (action.type === "view") {
        setView(action.view);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [view, anchor, editing]);

  const time = (ms: number) =>
    new Date(ms).toLocaleTimeString(dateLocale(), {
      hour: "numeric",
      minute: "2-digit",
      hourCycle: hour12 ? "h12" : "h23",
    });

  const toggleCalendar = (name: string) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      remember(HIDDEN_KEY, JSON.stringify([...next]));
      return next;
    });
  };

  const events = useMemo(
    () => state.events.filter((e) => !hidden.has(e.calendar)),
    [state.events, hidden],
  );

  const sync = async () => {
    setSyncing(true);
    setSyncError(null);
    try {
      await invoke("caldav_sync_now");
    } catch (e) {
      setSyncError(String(e));
    } finally {
      setSyncing(false);
    }
  };

  const manageSources = async () => {
    await invoke("open_settings_window", { page: "calendar-sync" });
  };

  const shift = (dir: number) => {
    setAnchor((prev) => shiftAnchor(view, prev, dir, today));
  };

  const openDay = (day: Date) => {
    setAnchor(day);
    setView("day");
  };

  const openNewEvent = () => setEditing(newDraft(view === "agenda" ? today : anchor));
  const openEditEvent = (e: Parameters<typeof draftFromEvent>[0]) => setEditing(draftFromEvent(e));

  let title: string;
  if (view === "week") {
    const first = startOfWeek(anchor, weekStart);
    const last = addDays(first, 6);
    const fmt = (d: Date) => d.toLocaleDateString(dateLocale(), { month: "short", day: "numeric" });
    title = `${fmt(first)} – ${first.getMonth() === last.getMonth() ? last.getDate() : fmt(last)}`;
  } else if (view === "day") {
    title = anchor.toLocaleDateString(dateLocale(), {
      weekday: "long",
      month: "long",
      day: "numeric",
    });
  } else if (view === "agenda") {
    title = t("calendar.upcoming");
  } else {
    title = anchor.toLocaleDateString(dateLocale(), { month: "long", year: "numeric" });
  }

  const viewEventCount = countEventsInView(view, anchor, today, events, weekStart);
  const selectedCount = eventsOn(events, anchor).length;
  const safeScale = scale > 0 ? scale : 1;

  return (
    <div
      className="cw"
      style={
        safeScale !== 1
          ? {
              position: "fixed",
              top: 0,
              left: 0,
              width: `${100 / safeScale}vw`,
              height: `${100 / safeScale}vh`,
              transform: `scale(${safeScale})`,
              transformOrigin: "0 0",
              borderRadius: `${8 / safeScale}px`,
            }
          : {
              position: "fixed",
              top: 0,
              left: 0,
              width: "100vw",
              height: "100vh",
              borderRadius: "8px",
            }
      }
    >
      <div className="cw-titlebar" data-tauri-drag-region>
        <span className="cw-title-text" data-tauri-drag-region>
          {t("calendar.title")}
        </span>
        <WindowControls
          maximizable
          onClose={() => invoke("close_calendar_window").catch(() => {})}
        />
      </div>

      <div className="cw-body">
        <CalendarSidebar
          calendars={state.calendars}
          hidden={hidden}
          syncedAt={state.syncedAt}
          syncing={syncing}
          syncError={syncError}
          hasRemote={hasRemote}
          onToggleCalendar={toggleCalendar}
          onSync={sync}
          onManageSources={manageSources}
        />

        <main className="cw-main">
          <CalendarHeader
            view={view}
            title={title}
            eventCount={viewEventCount}
            today={today}
            anchor={anchor}
            selectedCount={selectedCount}
            onViewChange={setView}
            onShift={shift}
            onToday={() => setAnchor(today)}
            onNewEvent={openNewEvent}
            onOpenDay={openDay}
          />

          <div className="cw-content">
            {view === "month" && (
              <MonthView
                anchor={anchor}
                today={today}
                events={events}
                time={time}
                onSelect={setAnchor}
                onOpen={openDay}
                onEdit={openEditEvent}
              />
            )}
            {view === "week" && (
              <WeekView
                anchor={anchor}
                today={today}
                events={events}
                time={time}
                onOpen={openDay}
                onEdit={openEditEvent}
              />
            )}
            {view === "day" && (
              <DayView
                day={anchor}
                events={events}
                time={time}
                onEdit={openEditEvent}
                onNewEvent={openNewEvent}
              />
            )}
            {view === "agenda" && (
              <AgendaView
                today={today}
                events={events}
                time={time}
                onOpen={openDay}
                onEdit={openEditEvent}
              />
            )}
          </div>
        </main>
      </div>

      {editing && <EventEditor draft={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <CalendarWindow />
  </StrictMode>,
);
