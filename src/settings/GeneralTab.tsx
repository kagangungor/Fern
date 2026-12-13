import { useState } from "react";
import { SettingRow } from "./SettingRow";
import { SettingGroup } from "./SettingGroup";
import { Dropdown } from "./Dropdown";
import { SolidRestartIcon, SolidQuitIcon } from "./icons";
import { LANGUAGES, getLanguagePreference, setLanguagePreference, useT } from "../i18n";

interface GeneralTabProps {
  autostart: boolean;
  weekStart: "auto" | "sunday" | "monday";
  changeWeekStart: (val: "auto" | "sunday" | "monday") => void;
  toggleAutostart: () => void;
  timeFormat24h: boolean;
  toggleTimeFormat24h: () => void;
  memorySaver: boolean;
  toggleMemorySaver: () => void;
  directFlipProtection: boolean;
  toggleDirectFlipProtection: () => void;
  directFlipPauseHooks: boolean;
  toggleDirectFlipPauseHooks: () => void;
  webviewDisableGpu: boolean;
  toggleWebviewDisableGpu: () => void;
  showUpdateIndicator: boolean;
  toggleUpdateIndicator: () => void;
  lowBatteryThreshold: number;
  hasBattery: boolean;
  handleThresholdChange: (val: number) => void;
  restartFern: () => void;
  quitFern: () => void;
}

export function GeneralTab({
  autostart,
  weekStart,
  changeWeekStart,
  toggleAutostart,
  timeFormat24h,
  toggleTimeFormat24h,
  memorySaver,
  toggleMemorySaver,
  directFlipProtection,
  toggleDirectFlipProtection,
  directFlipPauseHooks,
  toggleDirectFlipPauseHooks,
  webviewDisableGpu,
  toggleWebviewDisableGpu,
  showUpdateIndicator,
  toggleUpdateIndicator,
  lowBatteryThreshold,
  hasBattery,
  handleThresholdChange,
  restartFern,
  quitFern,
}: GeneralTabProps) {
  const t = useT();
  const [gpuToggleDirty, setGpuToggleDirty] = useState(false);
  const languageOptions = [
    { value: "system", label: t("general.language.system") },
    ...Object.entries(LANGUAGES).map(([value, { name }]) => ({ value, label: name })),
  ];
  return (
    <>
      <SettingGroup id="general-system" title={t("general.system")}>
        <SettingRow label={t("general.launchAtLogin")} desc={t("general.launchAtLogin.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={autostart} onChange={toggleAutostart} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("general.updateIndicator")} desc={t("general.updateIndicator.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={showUpdateIndicator} onChange={toggleUpdateIndicator} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("general.language")} desc={t("general.language.desc")}>
          <Dropdown value={getLanguagePreference()} options={languageOptions} onChange={setLanguagePreference} />
        </SettingRow>

        <SettingRow label={t("general.weekStart")} desc={t("general.weekStart.desc")}>
          <Dropdown
            value={weekStart}
            options={[
              { value: "auto", label: t("general.weekStart.auto") },
              { value: "sunday", label: t("general.weekStart.sunday") },
              { value: "monday", label: t("general.weekStart.monday") },
            ]}
            onChange={(val) => changeWeekStart(val as "auto" | "sunday" | "monday")}
          />
        </SettingRow>

        <SettingRow label={t("general.time24h")} desc={t("general.time24h.desc")} divider={hasBattery}>
          <label className="toggle-switch">
            <input type="checkbox" checked={timeFormat24h} onChange={toggleTimeFormat24h} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        {hasBattery && (
          <SettingRow
            label={t("general.lowBattery")}
            desc={t("general.lowBattery.desc", { percent: lowBatteryThreshold })}
            divider={false}
          >
            <input
              type="range"
              min="5"
              max="50"
              step="5"
              value={lowBatteryThreshold}
              onChange={(e) => handleThresholdChange(parseInt(e.target.value))}
              className="settings-slider"
            />
          </SettingRow>
        )}
      </SettingGroup>

      <SettingGroup
        id="general-advanced"
        title={t("settings.advanced.performance")}
        collapsible
        defaultOpen={false}
        collapsedSummary={t("settings.advanced.performance.summary")}
      >
        <SettingRow
          label={t("general.memorySaver")}
          desc={t("general.memorySaver.desc")}
        >
          <label className="toggle-switch">
            <input type="checkbox" checked={memorySaver} onChange={toggleMemorySaver} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow
          label={t("general.directFlipProtection")}
          desc={t("general.directFlipProtection.desc")}
          divider={!directFlipProtection}
        >
          <label className="toggle-switch">
            <input type="checkbox" checked={directFlipProtection} onChange={toggleDirectFlipProtection} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        {directFlipProtection && (
          <SettingRow
            id="setting-direct-flip-pause-hooks"
            label={t("general.directFlipPauseHooks")}
            desc={t("general.directFlipPauseHooks.desc")}
            nested
          >
            <label className="toggle-switch">
              <input type="checkbox" checked={directFlipPauseHooks} onChange={toggleDirectFlipPauseHooks} />
              <span className="slider"></span>
            </label>
          </SettingRow>
        )}

        <SettingRow
          label={t("general.webviewDisableGpu")}
          desc={t("general.webviewDisableGpu.desc")}
          divider={false}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {gpuToggleDirty && (
              <button type="button" className="settings-btn" onClick={restartFern}>
                <SolidRestartIcon size={12} />
                {t("general.webviewDisableGpu.restartNow")}
              </button>
            )}
            <label className="toggle-switch">
              <input
                type="checkbox"
                checked={webviewDisableGpu}
                onChange={() => {
                  setGpuToggleDirty((prev) => !prev);
                  toggleWebviewDisableGpu();
                }}
              />
              <span className="slider"></span>
            </label>
          </div>
        </SettingRow>
      </SettingGroup>

      <SettingGroup id="general-app" title={t("general.app")}>
        <SettingRow icon={SolidRestartIcon} label={t("general.restart")} desc={t("general.restart.desc")} action onClick={restartFern} />
        <SettingRow icon={SolidQuitIcon} label={t("general.quit")} desc={t("general.quit.desc")} action danger onClick={quitFern} divider={false} />
      </SettingGroup>
    </>
  );
}
