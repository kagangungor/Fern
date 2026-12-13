import type { CalEvent } from "../hooks/useCaldav";
import { dateLocale, startOfWeek, useT } from "../i18n";
import { useWeekStart } from "../weekStart";
import { addDays, eventsOn, sameDay } from "./calendarUtils";
import { DayNumber, EventChip } from "./EventChip";

interface WeekViewProps {
  anchor: Date;
  today: Date;
  events: CalEvent[];
  time: (ms: number) => string;
  onOpen: (d: Date) => void;
  onEdit: (e: CalEvent) => void;
}

export function WeekView({ anchor, today, events, time, onOpen, onEdit }: WeekViewProps) {
  const t = useT();
  const weekStart = useWeekStart();
  const first = startOfWeek(anchor, weekStart);

  return (
    <div className="cw-week">
      {Array.from({ length: 7 }, (_, i) => {
        const day = addDays(first, i);
        const list = eventsOn(events, day);
        return (
          <div key={i} className={`cw-week-col${sameDay(day, today) ? " today" : ""}`}>
            <button type="button" className="cw-week-head" onClick={() => onOpen(day)}>
              <em>{day.toLocaleDateString(dateLocale(), { weekday: "short" })}</em>
              <DayNumber day={day} today={today} />
            </button>
            <div className="cw-week-events">
              {list.map((e, k) => (
                <EventChip
                  key={`${e.uid}-${e.start}-${k}`}
                  event={e}
                  time={time}
                  stacked
                  onEdit={onEdit}
                />
              ))}
              {list.length === 0 && <span className="cw-week-free">{t("calendar.free")}</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
