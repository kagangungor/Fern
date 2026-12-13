import { Check, ChevronRight, RefreshCw } from "lucide-react";
import { timeAgo, useT } from "../i18n";
import { TasksPanel } from "../TasksPanel";
import { SolidCalendarSourcesIcon } from "./icons";

interface CalendarSidebarProps {
  calendars: { name: string; color: string | null }[];
  hidden: Set<string>;
  syncedAt: number | null;
  syncing: boolean;
  syncError: string | null;
  hasRemote: boolean;
  onToggleCalendar: (name: string) => void;
  onSync: () => void;
  onManageSources: () => void;
}

export function CalendarSidebar({
  calendars,
  hidden,
  syncedAt,
  syncing,
  syncError,
  hasRemote,
  onToggleCalendar,
  onSync,
  onManageSources,
}: CalendarSidebarProps) {
  const t = useT();

  return (
    <aside className="cw-sidebar">
      <div className="cw-sidebar-scroll">
        <section className="cw-sidebar-section">
          <div className="cw-sidebar-label">{t("calendar.calendars")}</div>
          {calendars.length > 0 ? (
            <ul className="cw-sources-card">
              {calendars.map((c) => {
                const off = hidden.has(c.name);
                const color = c.color ?? "var(--cw-accent)";
                return (
                  <li key={c.name}>
                    <button
                      type="button"
                      aria-pressed={!off}
                      onClick={() => onToggleCalendar(c.name)}
                      className={off ? "off" : ""}
                    >
                      <span
                        className="cw-check"
                        style={{
                          borderColor: color,
                          background: off ? "transparent" : color,
                        }}
                      >
                        {!off && <Check size={10} strokeWidth={3} />}
                      </span>
                      <span className="cw-source-name">{c.name}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="cw-sources-empty">
              <span>{t("calendar.noCalendars")}</span>
              <button type="button" className="cw-link-btn" onClick={onManageSources}>
                <span>{t("calendar.connectCalendar")}</span>
                <ChevronRight size={12} />
              </button>
            </div>
          )}
        </section>

        <section className="cw-sidebar-section cw-sidebar-section--divided">
          <TasksPanel />
        </section>
      </div>

      <div className="cw-sidebar-foot">
        <div className="cw-sync-row">
          <span className="cw-sync-status">
            {t("calendar.synced", { when: syncing ? t("calendar.syncing") : timeAgo(syncedAt, t) })}
          </span>
          <button
            type="button"
            className="cw-icon-btn"
            aria-label={t("calendar.sync")}
            title={t("calendar.sync")}
            onClick={onSync}
            disabled={syncing || !hasRemote}
          >
            <RefreshCw size={12} className={syncing ? "spin" : ""} />
          </button>
        </div>
        {syncError && <div className="cw-error">{syncError}</div>}
        <button type="button" className="cw-manage-btn" onClick={onManageSources}>
          <SolidCalendarSourcesIcon size={13} />
          <span>{t("calendar.manageSources")}</span>
        </button>
      </div>
    </aside>
  );
}
