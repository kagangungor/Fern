import { ChevronRight } from "lucide-react";
import type { CalEvent } from "../hooks/useCaldav";
import { dateLocale, useT } from "../i18n";
import { addDays, eventsOn } from "./calendarUtils";
import { EventChip } from "./EventChip";
import { AGENDA_DAYS } from "./types";

interface AgendaViewProps {
  today: Date;
  events: CalEvent[];
  time: (ms: number) => string;
  onOpen: (d: Date) => void;
  onEdit: (e: CalEvent) => void;
}

export function AgendaView({ today, events, time, onOpen, onEdit }: AgendaViewProps) {
  const t = useT();
  const groups = Array.from({ length: AGENDA_DAYS }, (_, i) => addDays(today, i))
    .map((day) => ({ day, list: eventsOn(events, day) }))
    .filter((g) => g.list.length > 0);

  if (groups.length === 0) {
    return (
      <div className="cw-list-wrap">
        <div className="cw-empty-card">
          <div className="cw-empty-card-title">
            {t("calendar.agenda.empty", { days: AGENDA_DAYS })}
          </div>
        </div>
      </div>
    );
  }

  const heading = (day: Date) => {
    const diff = Math.round((day.getTime() - today.getTime()) / 86_400_000);
    if (diff === 0) return t("calendar.today");
    if (diff === 1) return t("calendar.tomorrow");
    return day.toLocaleDateString(dateLocale(), {
      weekday: "long",
      month: "short",
      day: "numeric",
    });
  };

  return (
    <div className="cw-list-wrap">
      <div className="cw-agenda-list">
        {groups.map(({ day, list }) => (
          <section key={day.getTime()} className="cw-agenda-group">
            <button type="button" className="cw-agenda-heading" onClick={() => onOpen(day)}>
              <span>{heading(day)}</span>
              <ChevronRight size={12} />
            </button>
            <div className="cw-card-group cw-agenda-card">
              {list.map((e, i) => (
                <EventChip
                  key={`${e.uid}-${e.start}-${i}`}
                  event={e}
                  time={time}
                  onEdit={onEdit}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
