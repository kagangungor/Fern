import { useEffect, useRef, useState } from "react";
import type { CalEvent } from "../hooks/useCaldav";
import { dateLocale, startOfWeek, useT, weekdayNames } from "../i18n";
import { useWeekStart } from "../weekStart";
import { addDays, colorStyle, eventsOn, sameDay } from "./calendarUtils";
import { DayNumber, EventChip } from "./EventChip";

interface MonthViewProps {
  anchor: Date;
  today: Date;
  events: CalEvent[];
  time: (ms: number) => string;
  onSelect: (d: Date) => void;
  onOpen: (d: Date) => void;
  onEdit: (e: CalEvent) => void;
}

interface HoverCard {
  day: Date;
  left: number;
  top: number;
}

const CARD_WIDTH = 244;

export function MonthView({
  anchor,
  today,
  events,
  time,
  onSelect,
  onOpen,
  onEdit,
}: MonthViewProps) {
  const t = useT();
  const weekStart = useWeekStart();
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const gridStart = startOfWeek(first, weekStart);
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));

  const wrapRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [rowHeight, setRowHeight] = useState(90);
  const [hover, setHover] = useState<HoverCard | null>(null);

  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const measure = () => setRowHeight(el.clientHeight / 6);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const anchorYear = anchor.getFullYear();
  const anchorMonth = anchor.getMonth();
  useEffect(() => {
    setHover(null);
  }, [anchorYear, anchorMonth]);

  const capacity = Math.max(0, Math.floor((rowHeight - 32 + 2) / 21));

  const showCard = (e: React.MouseEvent<HTMLDivElement>, day: Date, count: number) => {
    const wrapEl = wrapRef.current;
    if (count === 0 || !wrapEl) {
      setHover(null);
      return;
    }
    const wrap = wrapEl.getBoundingClientRect();
    const cell = e.currentTarget.getBoundingClientRect();
    const estimate = 42 + Math.min(count, 6) * 40 + (count > 6 ? 18 : 0);
    const scaleX = wrapEl.clientWidth > 0 ? wrap.width / wrapEl.clientWidth : 1;
    const scaleY = wrapEl.clientHeight > 0 ? wrap.height / wrapEl.clientHeight : 1;
    const cellCenterX = (cell.left - wrap.left + cell.width / 2) / scaleX;
    const cellTop = (cell.top - wrap.top) / scaleY;
    const cellBottom = (cell.bottom - wrap.top) / scaleY;
    const left = Math.min(
      Math.max(cellCenterX - CARD_WIDTH / 2, 8),
      wrapEl.clientWidth - CARD_WIDTH - 8,
    );
    const below = cellBottom + 6 + estimate <= wrapEl.clientHeight;
    setHover({
      day,
      left,
      top: below ? cellBottom + 6 : Math.max(8, cellTop - estimate - 6),
    });
  };

  const hoverList = hover ? eventsOn(events, hover.day) : [];

  return (
    <div ref={wrapRef} className="cw-month">
      <div className="cw-dow">
        {weekdayNames("short", weekStart).map((d) => (
          <div key={d}>{d}</div>
        ))}
      </div>

      <div ref={gridRef} className="cw-grid">
        {days.map((day) => {
          const list = eventsOn(events, day);
          const inMonth = day.getMonth() === anchor.getMonth();
          const classes = ["cw-cell"];
          if (sameDay(day, anchor)) classes.push("selected");
          if (sameDay(day, today)) classes.push("today");
          if (!inMonth) classes.push("outside");

          let shown: CalEvent[] = list;
          let extra = 0;
          let compact = false;
          if (list.length > capacity) {
            if (capacity >= 2) {
              shown = list.slice(0, capacity - 1);
              extra = list.length - shown.length;
            } else {
              shown = [];
              compact = true;
            }
          }
          const colors = Array.from(new Set(list.map((e) => e.color ?? "currentColor"))).slice(0, 4);

          return (
            <div
              key={day.getTime()}
              className={classes.join(" ")}
              onClick={() => onSelect(day)}
              onDoubleClick={() => onOpen(day)}
              onMouseEnter={(e) => showCard(e, day, list.length)}
              onMouseLeave={() => setHover(null)}
            >
              <DayNumber day={day} today={today} muted={!inMonth} />
              <div className="cw-cell-events">
                {shown.map((e, i) => (
                  <EventChip key={`${e.uid}-${e.start}-${i}`} event={e} onEdit={onEdit} />
                ))}
                {extra > 0 && <span className="cw-more">{t("calendar.more", { count: extra })}</span>}
                {compact && (
                  <span className="cw-compact">
                    {colors.map((color) => (
                      <span key={color} className="cw-dot" style={{ background: color }} />
                    ))}
                    <span>{list.length}</span>
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {hover && (
        <div className="cw-hover" style={{ left: hover.left, top: hover.top, width: CARD_WIDTH }}>
          <div className="cw-hover-title">
            {hover.day.toLocaleDateString(dateLocale(), {
              weekday: "long",
              month: "short",
              day: "numeric",
            })}
          </div>
          {hoverList.slice(0, 6).map((e, i) => (
            <div key={`${e.uid}-${e.start}-${i}`} className="cw-hover-row" style={colorStyle(e)}>
              <span className="cw-hover-name">{e.title}</span>
              <span className="cw-hover-meta">
                {e.allDay ? t("calendar.allDay") : `${time(e.start)} – ${time(e.end)}`}
                {e.location ? ` · ${e.location}` : ""}
              </span>
            </div>
          ))}
          {hoverList.length > 6 && (
            <div className="cw-hover-more">{t("calendar.more", { count: hoverList.length - 6 })}</div>
          )}
        </div>
      )}
    </div>
  );
}
