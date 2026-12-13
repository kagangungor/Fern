import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { X } from "lucide-react";
import { useT } from "./i18n";
import { CalendarBadge } from "./calendar/icons";

export interface EventDraft {
  id?: string;
  title: string;
  location: string;
  allDay: boolean;
  date: string;
  startTime: string;
  endTime: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
const dateValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeValue = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function newDraft(day: Date): EventDraft {
  const now = new Date();
  const hour = day.toDateString() === now.toDateString() ? Math.min(now.getHours() + 1, 22) : 9;
  return {
    title: "",
    location: "",
    allDay: false,
    date: dateValue(day),
    startTime: `${pad(hour)}:00`,
    endTime: `${pad(hour + 1)}:00`,
  };
}

export function draftFromEvent(e: {
  uid: string;
  title: string;
  location: string | null;
  allDay: boolean;
  start: number;
  end: number;
}): EventDraft {
  const start = new Date(e.start);
  const end = new Date(e.end);
  return {
    id: e.uid.replace(/^local:/, ""),
    title: e.title,
    location: e.location ?? "",
    allDay: e.allDay,
    date: dateValue(start),
    startTime: e.allDay ? "09:00" : timeValue(start),
    endTime: e.allDay ? "10:00" : timeValue(end),
  };
}

function toMs(date: string, time: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const [h, min] = time.split(":").map(Number);
  return new Date(y, m - 1, d, h, min).getTime();
}

function toNextDayStartMs(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d + 1, 0, 0).getTime();
}

export function EventEditor({ draft, onClose }: { draft: EventDraft; onClose: () => void }) {
  const t = useT();
  const [form, setForm] = useState(draft);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof EventDraft>(key: K, value: EventDraft[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const save = async () => {
    if (!form.date) return setError(t("events.needDate"));
    const dayStart = toMs(form.date, "00:00");
    const start = form.allDay ? dayStart : toMs(form.date, form.startTime || "00:00");
    const end = form.allDay
      ? toNextDayStartMs(form.date)
      : toMs(form.date, form.endTime || form.startTime || "00:00");
    try {
      await invoke("local_event_save", {
        event: {
          id: form.id ?? "",
          title: form.title,
          location: form.location,
          allDay: form.allDay,
          start,
          end,
        },
      });
      onClose();
    } catch (e) {
      setError(String(e));
    }
  };

  const remove = async () => {
    if (!form.id) return;
    try {
      await invoke("local_event_delete", { id: form.id });
      onClose();
    } catch (e) {
      setError(String(e));
    }
  };

  const badgeDay = Number(form.date.split("-")[2]) || new Date().getDate();

  return (
    <div
      className="cw-modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="cw-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t(form.id ? "events.edit" : "events.new")}
      >
        <div className="cw-modal-head">
          <div className="cw-modal-head-meta">
            <CalendarBadge day={badgeDay} size="sm" />
            <div className="cw-modal-title">{t(form.id ? "events.edit" : "events.new")}</div>
          </div>
          <button
            type="button"
            className="cw-icon-btn"
            aria-label={t("events.close")}
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>

        <div className="cw-modal-body">
          <label className="cw-field">
            <span className="cw-field-label">{t("events.titleLabel")}</span>
            <input
              autoFocus
              value={form.title}
              placeholder={t("events.titlePlaceholder")}
              onChange={(e) => set("title", e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && save()}
            />
          </label>

          <label className="cw-field">
            <span className="cw-field-label">{t("events.locationLabel")}</span>
            <input
              value={form.location}
              placeholder={t("events.location")}
              onChange={(e) => set("location", e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && save()}
            />
          </label>

          <div className="cw-modal-grid">
            <label className="cw-field">
              <span className="cw-field-label">{t("events.dateLabel")}</span>
              <input
                type="date"
                value={form.date}
                onChange={(e) => set("date", e.target.value)}
              />
            </label>

            <div className="cw-field cw-field-toggle">
              <span className="cw-field-label">{t("calendar.allDay")}</span>
              <label className="cw-toggle">
                <input
                  type="checkbox"
                  aria-label={t("calendar.allDay")}
                  checked={form.allDay}
                  onChange={(e) => set("allDay", e.target.checked)}
                />
                <span className="cw-toggle-slider" />
              </label>
            </div>
          </div>

          {!form.allDay && (
            <div className="cw-field">
              <span className="cw-field-label">{t("events.timeLabel")}</span>
              <div className="cw-modal-time-row">
                <input
                  type="time"
                  value={form.startTime}
                  onChange={(e) => set("startTime", e.target.value)}
                />
                <span className="cw-modal-time-sep" aria-hidden="true">–</span>
                <input
                  type="time"
                  value={form.endTime}
                  onChange={(e) => set("endTime", e.target.value)}
                />
              </div>
            </div>
          )}

          {error && <div className="cw-error">{error}</div>}
        </div>

        <div className="cw-modal-actions">
          {form.id && (
            <button type="button" className="cw-btn-danger" onClick={remove}>
              {t("events.delete")}
            </button>
          )}
          <span className="cw-modal-spacer" />
          <button type="button" className="cw-btn-secondary" onClick={onClose}>
            {t("events.cancel")}
          </button>
          <button type="button" className="cw-btn-primary" onClick={save}>
            {t("events.save")}
          </button>
        </div>
      </div>
    </div>
  );
}
