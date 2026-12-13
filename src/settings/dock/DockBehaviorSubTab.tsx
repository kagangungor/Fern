import { SettingGroup } from "../SettingGroup";
import { SettingRow } from "../SettingRow";
import { Dropdown } from "../Dropdown";
import { EdgeArea } from "../EdgeArea";
import { DockSplitProfiles } from "../DockSplitProfiles";
import { PreviewDelay } from "../PreviewDelay";
import type { MonitorInfo, MonitorMode } from "../types";
import { useT } from "../../i18n";

export interface DockBehaviorSubTabProps {
  dockMode: string;
  setDockModeValue: (mode: string) => void;
  dockReserveSpace: boolean;
  toggleDockReserveSpace: () => void;
  dockHideDelay: string;
  handleDockHideDelayChange: (delay: string) => void;
  dockHideOnStart: boolean;
  toggleDockHideOnStart: () => void;
  monitors: MonitorInfo[];
  dockMonitorMode: MonitorMode;
  setDockMonitorModeValue: (mode: MonitorMode) => void;
  dockMonitorId: string;
  setDockMonitorIdValue: (id: string) => void;
  dockModeByMonitor: Record<string, string>;
  setDockModeForMonitor: (monitorId: string, mode: string | null) => void;
  multiMonitor: boolean;
  perMonitorEnabled: boolean;
  togglePerMonitor: () => void;
  showPerMonitor: boolean;
  dockPreviewEnabled: boolean;
  toggleDockPreview: () => void;
  dockConsoleWindows: boolean;
  toggleDockConsoleWindows: () => void;
  dockAppVolumeScroll: boolean;
  toggleDockAppVolumeScroll: () => void;
  dockWinNumberEnabled: boolean;
  toggleDockWinNumber: () => void;
  dockMixedReorder: boolean;
  toggleDockMixedReorder: () => void;
}

export function DockBehaviorSubTab({
  dockMode,
  setDockModeValue,
  dockReserveSpace,
  toggleDockReserveSpace,
  dockHideDelay,
  handleDockHideDelayChange,
  dockHideOnStart,
  toggleDockHideOnStart,
  monitors,
  dockMonitorMode,
  setDockMonitorModeValue,
  dockMonitorId,
  setDockMonitorIdValue,
  dockModeByMonitor,
  setDockModeForMonitor,
  multiMonitor,
  perMonitorEnabled,
  togglePerMonitor,
  showPerMonitor,
  dockPreviewEnabled,
  toggleDockPreview,
  dockConsoleWindows,
  toggleDockConsoleWindows,
  dockAppVolumeScroll,
  toggleDockAppVolumeScroll,
  dockWinNumberEnabled,
  toggleDockWinNumber,
  dockMixedReorder,
  toggleDockMixedReorder,
}: DockBehaviorSubTabProps) {
  const t = useT();

  const hasFixedMonitor =
    dockMode === "fixed" ||
    (showPerMonitor && monitors.some((m) => (dockModeByMonitor[m.id] || dockMode) === "fixed"));

  const hasNonFixedMonitor =
    dockMode !== "fixed" ||
    (showPerMonitor && monitors.some((m) => (dockModeByMonitor[m.id] || dockMode) !== "fixed"));

  return (
    <>
      <SettingGroup id="dock-main" title={t("dock.group")}>
        {!showPerMonitor && (
          <SettingRow label={t("dock.behavior")} desc={t(`dock.behavior.${dockMode}.desc`)}>
            <Dropdown
              value={dockMode}
              onChange={setDockModeValue}
              options={[
                { value: "fixed", label: t("common.fixed") },
                { value: "smart", label: t("common.smart") },
                { value: "peek", label: t("common.peek") },
              ]}
            />
          </SettingRow>
        )}

        {hasFixedMonitor && (
          <SettingRow label={t("dock.reserveSpace")} desc={t("dock.reserveSpace.desc")} nested>
            <label className="toggle-switch">
              <input type="checkbox" checked={dockReserveSpace} onChange={toggleDockReserveSpace} />
              <span className="slider"></span>
            </label>
          </SettingRow>
        )}

        <DockSplitProfiles />

        {!showPerMonitor && (dockMode === "smart" || dockMode === "peek") && (
          <SettingRow label={t("dock.hideDelay")} desc={t("dock.hideDelay.desc")} nested>
            <Dropdown
              value={dockHideDelay}
              onChange={handleDockHideDelayChange}
              options={[
                { value: "300", label: "300 ms" },
                { value: "500", label: "500 ms" },
                { value: "800", label: "800 ms" },
                { value: "1200", label: "1200 ms" },
                { value: "2000", label: "2000 ms" },
              ]}
            />
          </SettingRow>
        )}

        {hasNonFixedMonitor && <EdgeArea settingKey="fern-dock-edge-area" />}

        <SettingRow label={t("dock.hideOnStart")} desc={t("dock.hideOnStart.desc")} divider={false}>
          <label className="toggle-switch">
            <input type="checkbox" checked={dockHideOnStart} onChange={toggleDockHideOnStart} />
            <span className="slider"></span>
          </label>
        </SettingRow>
      </SettingGroup>

      <SettingGroup id="dock-monitors" title={t("settings.group.monitors")}>
        <SettingRow
          label={t("common.showOn")}
          desc={t("dock.showOn.desc")}
          divider={dockMonitorMode === "specific" || multiMonitor}
        >
          <Dropdown
            value={dockMonitorMode}
            onChange={(v) => setDockMonitorModeValue(v as MonitorMode)}
            options={[
              { value: "primary", label: t("common.monitors.primary") },
              { value: "all", label: t("common.monitors.all") },
              { value: "specific", label: t("common.monitors.specific") },
            ]}
          />
        </SettingRow>

        {dockMonitorMode === "specific" && (
          <SettingRow label={t("common.monitor")} desc={t("dock.monitor.desc")} nested divider={false}>
            <Dropdown
              value={dockMonitorId}
              onChange={setDockMonitorIdValue}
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
              <input type="checkbox" checked={perMonitorEnabled} onChange={togglePerMonitor} />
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
                value={dockModeByMonitor[m.id] || dockMode}
                onChange={(v) => setDockModeForMonitor(m.id, v)}
                options={[
                  { value: "fixed", label: t("common.fixed") },
                  { value: "smart", label: t("common.smart") },
                  { value: "peek", label: t("common.peek") },
                ]}
              />
            </SettingRow>
          ))}
      </SettingGroup>

      <SettingGroup id="dock-interaction" title={t("settings.group.interaction")}>
        <SettingRow label={t("dock.previews")} desc={t("dock.previews.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={dockPreviewEnabled} onChange={toggleDockPreview} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        {dockPreviewEnabled && <PreviewDelay nested />}

        <SettingRow label={t("dock.consoleWindows")} desc={t("dock.consoleWindows.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={dockConsoleWindows} onChange={toggleDockConsoleWindows} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("dock.appVolumeScroll")} desc={t("dock.appVolumeScroll.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={dockAppVolumeScroll} onChange={toggleDockAppVolumeScroll} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("dock.winNumber")} desc={t("dock.winNumber.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={dockWinNumberEnabled} onChange={toggleDockWinNumber} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow
          label={t("dock.mixed")}
          desc={dockMixedReorder ? t("dock.mixed.on") : t("dock.mixed.off")}
          divider={false}
        >
          <label className="toggle-switch">
            <input type="checkbox" checked={dockMixedReorder} onChange={toggleDockMixedReorder} />
            <span className="slider"></span>
          </label>
        </SettingRow>
      </SettingGroup>
    </>
  );
}
