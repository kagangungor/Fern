import { SettingRow } from "../SettingRow";
import { SettingGroup } from "../SettingGroup";
import { Dropdown } from "../Dropdown";
import { EdgeArea } from "../EdgeArea";
import { NotchPlacement } from "../NotchPlacement";
import { PrivacyAuraSetting } from "../PrivacyAuraSetting";
import { usePerMonitor } from "../usePerMonitor";
import type { MonitorInfo, MonitorMode } from "../types";
import { useT } from "../../i18n";

export interface NotchLayoutSubTabProps {
  notchFloatGap: string;
  changeNotchFloatGap: (value: string) => void;
  notchRespectWorkArea: boolean;
  toggleNotchRespectWorkArea: () => void;
  notchMode: string;
  setNotchModeValue: (mode: string) => void;
  monitors: MonitorInfo[];
  notchMonitorMode: MonitorMode;
  setNotchMonitorModeValue: (mode: MonitorMode) => void;
  notchMonitorId: string;
  setNotchMonitorIdValue: (id: string) => void;
  notchModeByMonitor: Record<string, string>;
  setNotchModeForMonitor: (monitorId: string, mode: string | null) => void;
  replaceNotchModes: (next: Record<string, string>) => void;
  notchEdgeDelay: string;
  handleNotchEdgeDelayChange: (delay: string) => void;
}

export function NotchLayoutSubTab({
  notchFloatGap,
  changeNotchFloatGap,
  notchRespectWorkArea,
  toggleNotchRespectWorkArea,
  notchMode,
  setNotchModeValue,
  monitors,
  notchMonitorMode,
  setNotchMonitorModeValue,
  notchMonitorId,
  setNotchMonitorIdValue,
  notchModeByMonitor,
  setNotchModeForMonitor,
  replaceNotchModes,
  notchEdgeDelay,
  handleNotchEdgeDelayChange,
}: NotchLayoutSubTabProps) {
  const t = useT();
  const perMonitor = usePerMonitor(notchMode, notchModeByMonitor, replaceNotchModes, monitors);
  const multiMonitor = notchMonitorMode === "all" && monitors.length > 1;
  const showPerMonitor = multiMonitor && perMonitor.enabled;

  return (
    <>
      <SettingGroup id="notch-display" title={t("notch.section.display")}>
        {!showPerMonitor && (
          <>
            <SettingRow label={t("notch.behavior")} desc={t("notch.behavior.desc")}>
              <Dropdown
                value={notchMode}
                onChange={setNotchModeValue}
                options={[
                  { value: "fixed", label: t("common.fixed") },
                  { value: "smart", label: t("common.smart") },
                  { value: "peek", label: t("common.peek") },
                ]}
              />
            </SettingRow>
            {(notchMode === "smart" || notchMode === "peek") && (
              <SettingRow label={t("notch.edgeDelay")} desc={t("notch.edgeDelay.desc")} nested>
                <Dropdown
                  value={notchEdgeDelay}
                  onChange={handleNotchEdgeDelayChange}
                  options={[
                    { value: "0", label: "0 ms" },
                    { value: "150", label: "150 ms" },
                    { value: "300", label: "300 ms" },
                    { value: "500", label: "500 ms" },
                  ]}
                />
              </SettingRow>
            )}
          </>
        )}

        {(notchMode !== "fixed" || (showPerMonitor && monitors.some((m) => (notchModeByMonitor[m.id] || notchMode) !== "fixed"))) && (
          <EdgeArea settingKey="fern-notch-edge-area" />
        )}

        <SettingRow label={t("notch.float")} desc={t("notch.float.desc")}>
          <Dropdown
            value={notchFloatGap}
            options={[
              { value: "0", label: t("notch.float.off") },
              { value: "8", label: t("notch.float.small") },
              { value: "16", label: t("notch.float.medium") },
              { value: "28", label: t("notch.float.large") },
            ]}
            onChange={changeNotchFloatGap}
          />
        </SettingRow>

        <SettingRow label={t("notch.respectWorkArea")} desc={t("notch.respectWorkArea.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={notchRespectWorkArea} onChange={toggleNotchRespectWorkArea} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <NotchPlacement />

        <PrivacyAuraSetting divider={false} />
      </SettingGroup>

      <SettingGroup id="notch-monitors" title={t("settings.group.monitors")}>
        <SettingRow
          label={t("common.showOn")}
          desc={t("notch.showOn.desc")}
          divider={notchMonitorMode === "specific" || multiMonitor}
        >
          <Dropdown
            value={notchMonitorMode}
            onChange={(v) => setNotchMonitorModeValue(v as MonitorMode)}
            options={[
              { value: "primary", label: t("common.monitors.primary") },
              { value: "all", label: t("common.monitors.all") },
              { value: "specific", label: t("common.monitors.specific") },
            ]}
          />
        </SettingRow>

        {notchMonitorMode === "specific" && (
          <SettingRow label={t("common.monitor")} desc={t("notch.monitor.desc")} nested divider={false}>
            <Dropdown
              value={notchMonitorId}
              onChange={setNotchMonitorIdValue}
              placeholder={monitors.length === 0 ? t("common.loading") : undefined}
              options={monitors.map((m) => ({
                value: m.id,
                label: `${m.label}${m.is_primary ? ` (${t("common.primary")})` : ""}`,
              }))}
            />
          </SettingRow>
        )}

        {multiMonitor && (
          <SettingRow
            label={t("common.perMonitor")}
            desc={t("common.perMonitor.desc")}
            divider={showPerMonitor && monitors.length > 0}
          >
            <label className="toggle-switch">
              <input type="checkbox" checked={perMonitor.enabled} onChange={perMonitor.toggle} />
              <span className="slider"></span>
            </label>
          </SettingRow>
        )}

        {showPerMonitor &&
          monitors.map((m, idx) => (
            <SettingRow
              key={m.id}
              label={t("common.monitorBehavior", { name: m.label })}
              desc={m.is_primary ? t("common.primaryMonitor") : undefined}
              nested
              divider={idx < monitors.length - 1}
            >
              <Dropdown
                value={notchModeByMonitor[m.id] || notchMode}
                onChange={(v) => setNotchModeForMonitor(m.id, v)}
                options={[
                  { value: "fixed", label: t("common.fixed") },
                  { value: "smart", label: t("common.smart") },
                  { value: "peek", label: t("common.peek") },
                ]}
              />
            </SettingRow>
          ))}
      </SettingGroup>
    </>
  );
}
