import { useState } from "react";
import { Plus } from "lucide-react";
import type { CalEvent } from "../hooks/useCaldav";
import { useT } from "../i18n";
import { colorStyle, eventsOn, isLocalEvent } from "./calendarUtils";

interface DayViewProps {
  day: Date;
  events: CalEvent[];
  time: (ms: number) => string;
  onEdit: (e: CalEvent) => void;
  onNewEvent: () => void;
}

export function DayView({ day, events, time, onEdit, onNewEvent }: DayViewProps) {
  const t = useT();
  const list = eventsOn(events, day);
  const [nowMs] = useState(() => Date.now());

  if (list.length === 0) {
    return (
      <div className="cw-list-wrap">
        <div className="cw-empty-card">
          <div className="cw-empty-card-title">{t("calendar.nothingPlanned")}</div>
          <button type="button" className="cw-btn-primary" onClick={onNewEvent}>
            <Plus size={13} strokeWidth={2.4} />
            <span>{t("events.new")}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="cw-list-wrap">
      <div className="cw-card-group">
        {list.map((e, i) => {
          const live = !e.allDay && e.start <= nowMs && e.end > nowMs;
          const local = isLocalEvent(e);
          const meta = [e.location, e.calendar].filter(Boolean).join(" · ");
          return (
            <div key={`${e.uid}-${e.start}-${i}`}>
              {i > 0 && <div className="cw-card-divider" />}
              <div
                className={`cw-day-row${local ? " editable" : ""}`}
                style={colorStyle(e)}
                onClick={local ? () => onEdit(e) : undefined}
              >
                <span className="cw-day-bar" aria-hidden="true" />
                <span className="cw-day-time">
                  {e.allDay ? (
                    <b>{t("calendar.allDay")}</b>
                  ) : (
                    <>
                      <b>{time(e.start)}</b>
                      <span>{time(e.end)}</span>
                    </>
                  )}
                </span>
                <span className="cw-day-body">
                  <span className="cw-day-title">
                    <span>{e.title}</span>
                    {live && <em>{t("calendar.now")}</em>}
                  </span>
                  {meta && <span className="cw-day-meta">{meta}</span>}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
