import { ChevronRight } from "lucide-react";
import { formatNotchDate, type NotchDateFormat, type NotchDatePosition } from "../../notchDate";
import { useCaldav } from "../../hooks/useCaldav";
import { DualClockPicker } from "../../components/DualClockPicker";
import { zoneOffsetLabel } from "../../dualClock";
import { SettingRow } from "../SettingRow";
import { SettingGroup } from "../SettingGroup";
import { SolidCalendarSyncIcon } from "../icons";
import { useT } from "../../i18n";

export interface NotchCalendarSubTabProps {
  calendarEnabled: boolean;
  toggleCalendar: () => void;
  onOpenCalendarSync: () => void;
  dualClockEnabled: boolean;
  toggleDualClock: () => void;
  dualClockZone: string;
  selectDualClockZone: (entry: { label: string; zone: string }) => void;
  dualClockLabel: string;
  dateEnabled: boolean;
  toggleDate: () => void;
  dateFormat: NotchDateFormat;
  selectDateFormat: (format: NotchDateFormat) => void;
  datePosition: NotchDatePosition;
  selectDatePosition: (position: NotchDatePosition) => void;
  timerEnabled: boolean;
  toggleTimerEnabled: () => void;
  timerSoundEnabled: boolean;
  toggleTimerSound: () => void;
  notchTimerProgress: boolean;
  toggleNotchTimerProgress: () => void;
  stopwatchEnabled: boolean;
  toggleStopwatchEnabled: () => void;
}

export function NotchCalendarSubTab({
  calendarEnabled,
  toggleCalendar,
  onOpenCalendarSync,
  dualClockEnabled,
  toggleDualClock,
  dualClockZone,
  selectDualClockZone,
  dualClockLabel,
  dateEnabled,
  toggleDate,
  dateFormat,
  selectDateFormat,
  datePosition,
  selectDatePosition,
  timerEnabled,
  toggleTimerEnabled,
  timerSoundEnabled,
  toggleTimerSound,
  notchTimerProgress,
  toggleNotchTimerProgress,
  stopwatchEnabled,
  toggleStopwatchEnabled,
}: NotchCalendarSubTabProps) {
  const t = useT();
  const caldav = useCaldav();
  const sources = (caldav.account ? 1 : 0) + caldav.links.length;

  return (
    <>
      <SettingGroup id="notch-calendar" title={t("notch.calendar")}>
        <SettingRow label={t("notch.calendar")} desc={t("notch.calendar.desc")} divider={calendarEnabled}>
          <label className="toggle-switch">
            <input type="checkbox" checked={calendarEnabled} onChange={toggleCalendar} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        {calendarEnabled && (
          <SettingRow
            icon={SolidCalendarSyncIcon}
            label={t("notch.calendarSync")}
            desc={
              sources
                ? t(sources === 1 ? "notch.calendarSync.connectedOne" : "notch.calendarSync.connectedMany", { count: sources })
                : t("notch.calendarSync.desc")
            }
            action
            onClick={onOpenCalendarSync}
            divider={false}
          >
            <ChevronRight size={14} strokeWidth={1.75} />
          </SettingRow>
        )}
      </SettingGroup>

      <SettingGroup id="notch-clock-date" title={t("settings.group.clockDate")}>
        <SettingRow
          label={t("notch.dualClock")}
          desc={dualClockEnabled ? [dualClockLabel, zoneOffsetLabel(dualClockZone)].filter(Boolean).join(" · ") : t("notch.dualClock.desc")}
          divider={!dualClockEnabled}
        >
          <label className="toggle-switch">
            <input type="checkbox" checked={dualClockEnabled} onChange={toggleDualClock} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        {dualClockEnabled && (
          <>
            <DualClockPicker onSelect={selectDualClockZone} />
            <div className="setting-divider" />
          </>
        )}

        <SettingRow
          label={t("notch.date")}
          desc={dateEnabled ? formatNotchDate(new Date(), dateFormat) : t("notch.date.desc")}
          divider={dateEnabled}
        >
          <label className="toggle-switch">
            <input type="checkbox" checked={dateEnabled} onChange={toggleDate} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        {dateEnabled && (
          <>
            <SettingRow label={t("notch.dateFormat")} desc={t("notch.dateFormat.desc")} nested>
              <div className="unit-toggle-minimal wide">
                <span className={dateFormat === "weekday" ? "active" : ""} onClick={() => selectDateFormat("weekday")}>
                  {formatNotchDate(new Date(), "weekday")}
                </span>
                <span className={dateFormat === "date" ? "active" : ""} onClick={() => selectDateFormat("date")}>
                  {formatNotchDate(new Date(), "date")}
                </span>
              </div>
            </SettingRow>

            <SettingRow label={t("notch.datePosition")} desc={t("notch.datePosition.desc")} nested divider={false}>
              <div className="unit-toggle-minimal wide">
                <span className={datePosition === "left" ? "active" : ""} onClick={() => selectDatePosition("left")}>
                  {t("notch.datePosition.left")}
                </span>
                <span className={datePosition === "right" ? "active" : ""} onClick={() => selectDatePosition("right")}>
                  {t("notch.datePosition.right")}
                </span>
              </div>
            </SettingRow>
          </>
        )}
      </SettingGroup>

      <SettingGroup id="notch-timers" title={t("settings.group.timers")}>
        <SettingRow label={t("notch.timer")} desc={t("notch.timer.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={timerEnabled} onChange={toggleTimerEnabled} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        {timerEnabled && (
          <>
            <SettingRow label={t("notch.timerSound")} desc={t("notch.timerSound.desc")} nested>
              <label className="toggle-switch">
                <input type="checkbox" checked={timerSoundEnabled} onChange={toggleTimerSound} />
                <span className="slider"></span>
              </label>
            </SettingRow>

            <SettingRow label={t("notch.timerProgress")} desc={t("notch.timerProgress.desc")} nested>
              <label className="toggle-switch">
                <input type="checkbox" checked={notchTimerProgress} onChange={toggleNotchTimerProgress} />
                <span className="slider"></span>
              </label>
            </SettingRow>
          </>
        )}

        <SettingRow label={t("notch.stopwatch")} desc={t("notch.stopwatch.desc")} divider={false}>
          <label className="toggle-switch">
            <input type="checkbox" checked={stopwatchEnabled} onChange={toggleStopwatchEnabled} />
            <span className="slider"></span>
          </label>
        </SettingRow>
      </SettingGroup>
    </>
  );
}
