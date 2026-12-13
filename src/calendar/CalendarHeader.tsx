import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { dateLocale, useT } from "../i18n";
import { AGENDA_DAYS, VIEWS, type CalendarView } from "./types";
import { CalendarBadge } from "./icons";

interface CalendarHeaderProps {
  view: CalendarView;
  title: string;
  eventCount: number;
  today: Date;
  anchor: Date;
  selectedCount: number;
  onViewChange: (next: CalendarView) => void;
  onShift: (dir: number) => void;
  onToday: () => void;
  onNewEvent: () => void;
  onOpenDay: (day: Date) => void;
}

export function CalendarHeader({
  view,
  title,
  eventCount,
  today,
  anchor,
  selectedCount,
  onViewChange,
  onShift,
  onToday,
  onNewEvent,
  onOpenDay,
}: CalendarHeaderProps) {
  const t = useT();

  const countText =
    eventCount === 0
      ? t("calendar.noEvents")
      : t(eventCount === 1 ? "calendar.eventOne" : "calendar.eventMany", { count: eventCount });

  const subtitle =
    view === "agenda"
      ? `${t("calendar.agenda.window", { days: AGENDA_DAYS })} · ${countText}`
      : countText;

  const selectedDateLabel = anchor.toLocaleDateString(dateLocale(), {
    month: "short",
    day: "numeric",
  });
  const selectedCountLabel =
    selectedCount === 0
      ? t("calendar.noEvents")
      : t(selectedCount === 1 ? "calendar.eventOne" : "calendar.eventMany", { count: selectedCount });

  return (
    <header className="cw-page-header">
      <div className="cw-page-header-top">
        <div className="cw-page-header-meta">
          <CalendarBadge day={today.getDate()} size="lg" />
          <div className="cw-page-header-text">
            <h1 className="cw-page-title">{title}</h1>
            <p className="cw-page-desc">{subtitle}</p>
          </div>
        </div>

        <div className="cw-header-actions">
          {view !== "agenda" && (
            <div className="cw-nav-group">
              <button
                type="button"
                className="cw-nav-btn"
                aria-label={t("calendar.previous")}
                onClick={() => onShift(-1)}
              >
                <ChevronLeft size={14} />
              </button>
              <button type="button" className="cw-nav-today" onClick={onToday}>
                {t("calendar.today")}
              </button>
              <button
                type="button"
                className="cw-nav-btn"
                aria-label={t("calendar.next")}
                onClick={() => onShift(1)}
              >
                <ChevronRight size={14} />
              </button>
            </div>
          )}

          <button type="button" className="cw-btn-primary" onClick={onNewEvent}>
            <Plus size={13} strokeWidth={2.4} />
            <span>{t("events.new")}</span>
          </button>
        </div>
      </div>

      <div className="cw-page-header-bar">
        <div className="cw-subtabs" role="tablist">
          {VIEWS.map((v) => {
            const active = view === v.id;
            return (
              <button
                key={v.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`cw-subtab${active ? " active" : ""}`}
                onClick={() => onViewChange(v.id)}
              >
                {t(v.labelKey)}
              </button>
            );
          })}
        </div>

        {view === "month" && (
          <div className="cw-selected-pill">
            <span className="cw-selected-pill-date">{selectedDateLabel}</span>
            <span className="cw-selected-pill-sep" aria-hidden="true">·</span>
            <span className="cw-selected-pill-count">{selectedCountLabel}</span>
            <button
              type="button"
              className="cw-selected-pill-open"
              onClick={() => onOpenDay(anchor)}
            >
              {t("calendar.openDay")}
              <ChevronRight size={12} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
