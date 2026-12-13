import type { CalEvent } from "../hooks/useCaldav";
import { useT } from "../i18n";
import { colorStyle, isLocalEvent, sameDay } from "./calendarUtils";

export function DayNumber({ day, today, muted }: { day: Date; today: Date; muted?: boolean }) {
  return (
    <span className={`cw-daynum${sameDay(day, today) ? " today" : ""}${muted ? " muted" : ""}`}>
      {day.getDate()}
    </span>
  );
}

export function EventChip({
  event,
  time,
  stacked,
  onEdit,
}: {
  event: CalEvent;
  time?: (ms: number) => string;
  stacked?: boolean;
  onEdit: (e: CalEvent) => void;
}) {
  const t = useT();
  const local = isLocalEvent(event);
  return (
    <div
      className={`cw-chip${stacked ? " stacked" : ""}${local ? " editable" : ""}`}
      style={colorStyle(event)}
      onClick={
        local
          ? (ev) => {
              ev.stopPropagation();
              onEdit(event);
            }
          : undefined
      }
    >
      {time && <i>{event.allDay ? t("calendar.allDay") : time(event.start)}</i>}
      <span>{event.title}</span>
    </div>
  );
}
