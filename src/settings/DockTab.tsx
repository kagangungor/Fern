import { useEffect, useState } from "react";
import type { ChangeEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import type { MonitorInfo, MonitorMode } from "./types";
import { usePerMonitor } from "./usePerMonitor";
import { useT } from "../i18n";
import { DisabledFeatureCard } from "./DisabledFeatureCard";
import { DockBehaviorSubTab } from "./dock/DockBehaviorSubTab";
import { DockItemsSubTab, type DriveInfo } from "./dock/DockItemsSubTab";
import { DockStyleSubTab } from "./dock/DockStyleSubTab";
import { DockMenuSubTab } from "./dock/DockMenuSubTab";
import type { AppChoice } from "./dock/defaultApps";

export interface DockTabProps {
  activeSubTab?: string;
  dockEnabled: boolean;
  toggleDock: () => void;
  dockMode: string;
  setDockModeValue: (mode: string) => void;
  dockPreviewEnabled: boolean;
  toggleDockPreview: () => void;
  dockConsoleWindows: boolean;
  toggleDockConsoleWindows: () => void;
  dockAppVolumeScroll: boolean;
  toggleDockAppVolumeScroll: () => void;
  dockSearchEnabled: boolean;
  toggleDockSearch: () => void;
  dockSearchLauncher: string;
  setDockSearchLauncherValue: (val: string) => void;
  dockCalendarEnabled: boolean;
  toggleDockCalendar: () => void;
  dockTray: boolean;
  toggleDockTray: () => void;
  dockTaskView: boolean;
  toggleDockTaskView: () => void;
  dockShowDesktop: boolean;
  toggleDockShowDesktop: () => void;
  dockRecycle: boolean;
  toggleDockRecycle: () => void;
  dockDrives: string[];
  toggleDockDrive: (letter: string) => void;
  dockIconOnly: boolean;
  toggleDockIconOnly: () => void;
  dockAdaptive: boolean;
  toggleDockAdaptive: () => void;
  dockReserveSpace: boolean;
  toggleDockReserveSpace: () => void;
  dockFloatGap: string;
  changeDockFloatGap: (value: string) => void;
  dockHideOnStart: boolean;
  toggleDockHideOnStart: () => void;
  startIcon: string;
  handleStartIconChange: (icon: string) => void;
  dockWinNumberEnabled: boolean;
  toggleDockWinNumber: () => void;
  dockMixedReorder: boolean;
  toggleDockMixedReorder: () => void;
  dockAttentionEnabled: boolean;
  toggleDockAttention: () => void;
  dockHideDelay: string;
  handleDockHideDelayChange: (delay: string) => void;
  dockIndicator: string;
  changeDockIndicator: (indicator: string) => void;
  dockMenuTasks: boolean;
  toggleDockMenuTasks: () => void;
  dockMenuRecent: boolean;
  toggleDockMenuRecent: () => void;
  dockShowEndTask: boolean;
  toggleDockShowEndTask: () => void;
  dockNativeMenu: boolean;
  toggleDockNativeMenu: () => void;
  resetDockMenuDefaults: () => void;
  dockStripDarkPlate: boolean;
  toggleDockStripDarkPlate: () => void;
  dockMenuItems: string[];
  toggleDockMenuItem: (id: string) => void;
  dockStartMenuItems: string[];
  toggleDockStartMenuItem: (id: string) => void;
  fileManager: string;
  changeFileManager: (value: string) => void;
  terminalApp: string;
  changeTerminalApp: (value: string) => void;
  defaultAppChoices: { file_managers: AppChoice[]; terminals: AppChoice[] };
  monitors: MonitorInfo[];
  dockMonitorMode: MonitorMode;
  setDockMonitorModeValue: (mode: MonitorMode) => void;
  dockMonitorId: string;
  setDockMonitorIdValue: (id: string) => void;
  dockModeByMonitor: Record<string, string>;
  setDockModeForMonitor: (monitorId: string, mode: string | null) => void;
  replaceDockModes: (next: Record<string, string>) => void;
}

export function DockTab({
  activeSubTab = "behavior",
  dockEnabled,
  toggleDock,
  dockMode,
  setDockModeValue,
  dockPreviewEnabled,
  toggleDockPreview,
  dockConsoleWindows,
  toggleDockConsoleWindows,
  dockAppVolumeScroll,
  toggleDockAppVolumeScroll,
  dockSearchEnabled,
  toggleDockSearch,
  dockSearchLauncher,
  setDockSearchLauncherValue,
  dockCalendarEnabled,
  toggleDockCalendar,
  dockTray,
  toggleDockTray,
  dockTaskView,
  toggleDockTaskView,
  dockShowDesktop,
  toggleDockShowDesktop,
  dockRecycle,
  toggleDockRecycle,
  dockDrives,
  toggleDockDrive,
  dockIconOnly,
  toggleDockIconOnly,
  dockAdaptive,
  toggleDockAdaptive,
  dockReserveSpace,
  toggleDockReserveSpace,
  dockFloatGap,
  changeDockFloatGap,
  dockHideOnStart,
  toggleDockHideOnStart,
  startIcon,
  handleStartIconChange,
  dockWinNumberEnabled,
  toggleDockWinNumber,
  dockMixedReorder,
  toggleDockMixedReorder,
  dockAttentionEnabled,
  toggleDockAttention,
  dockHideDelay,
  handleDockHideDelayChange,
  dockIndicator,
  changeDockIndicator,
  dockMenuTasks,
  toggleDockMenuTasks,
  dockMenuRecent,
  toggleDockMenuRecent,
  dockShowEndTask,
  toggleDockShowEndTask,
  dockNativeMenu,
  toggleDockNativeMenu,
  resetDockMenuDefaults,
  dockStripDarkPlate,
  toggleDockStripDarkPlate,
  dockMenuItems,
  toggleDockMenuItem,
  dockStartMenuItems,
  toggleDockStartMenuItem,
  fileManager,
  changeFileManager,
  terminalApp,
  changeTerminalApp,
  defaultAppChoices,
  monitors,
  dockMonitorMode,
  setDockMonitorModeValue,
  dockMonitorId,
  setDockMonitorIdValue,
  dockModeByMonitor,
  setDockModeForMonitor,
  replaceDockModes,
}: DockTabProps) {
  const t = useT();
  const perMonitor = usePerMonitor(dockMode, dockModeByMonitor, replaceDockModes, monitors);
  const multiMonitor = dockMonitorMode === "all" && monitors.length > 1;
  const showPerMonitor = multiMonitor && perMonitor.enabled;
  const [drives, setDrives] = useState<DriveInfo[]>([]);

  useEffect(() => {
    invoke<DriveInfo[]>("get_drives").then(setDrives).catch(() => {});
  }, []);

  const handleStartIconUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      handleStartIconChange(`custom:${reader.result as string}`);
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const [hiddenApps, setHiddenApps] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem("fern-dock-hidden-apps");
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const handleUnhideApp = (id: string) => {
    const updated = hiddenApps.filter((h) => h !== id);
    setHiddenApps(updated);
    localStorage.setItem("fern-dock-hidden-apps", JSON.stringify(updated));
    invoke("save_setting", { key: "fern-dock-hidden-apps", value: JSON.stringify(updated) }).catch(() => {});
    emit("refresh-hidden-apps").catch(() => {});
  };

  if (!dockEnabled) {
    return (
      <DisabledFeatureCard
        title={t("settings.disabled.dock.title")}
        desc={t("settings.disabled.dock.desc")}
        buttonLabel={t("settings.disabled.dock.enable")}
        onEnable={toggleDock}
      />
    );
  }

  switch (activeSubTab) {
    case "items":
      return (
        <DockItemsSubTab
          dockAttentionEnabled={dockAttentionEnabled}
          toggleDockAttention={toggleDockAttention}
          dockSearchEnabled={dockSearchEnabled}
          toggleDockSearch={toggleDockSearch}
          dockSearchLauncher={dockSearchLauncher}
          setDockSearchLauncherValue={setDockSearchLauncherValue}
          dockCalendarEnabled={dockCalendarEnabled}
          toggleDockCalendar={toggleDockCalendar}
          dockTray={dockTray}
          toggleDockTray={toggleDockTray}
          dockTaskView={dockTaskView}
          toggleDockTaskView={toggleDockTaskView}
          dockShowDesktop={dockShowDesktop}
          toggleDockShowDesktop={toggleDockShowDesktop}
          dockRecycle={dockRecycle}
          toggleDockRecycle={toggleDockRecycle}
          drives={drives}
          dockDrives={dockDrives}
          toggleDockDrive={toggleDockDrive}
        />
      );
    case "style":
      return (
        <DockStyleSubTab
          dockMode={dockMode}
          dockIndicator={dockIndicator}
          changeDockIndicator={changeDockIndicator}
          dockIconOnly={dockIconOnly}
          toggleDockIconOnly={toggleDockIconOnly}
          dockStripDarkPlate={dockStripDarkPlate}
          toggleDockStripDarkPlate={toggleDockStripDarkPlate}
          dockAdaptive={dockAdaptive}
          toggleDockAdaptive={toggleDockAdaptive}
          dockFloatGap={dockFloatGap}
          changeDockFloatGap={changeDockFloatGap}
          startIcon={startIcon}
          handleStartIconChange={handleStartIconChange}
          handleStartIconUpload={handleStartIconUpload}
        />
      );
    case "menu":
      return (
        <DockMenuSubTab
          dockMenuTasks={dockMenuTasks}
          toggleDockMenuTasks={toggleDockMenuTasks}
          dockMenuRecent={dockMenuRecent}
          toggleDockMenuRecent={toggleDockMenuRecent}
          dockShowEndTask={dockShowEndTask}
          toggleDockShowEndTask={toggleDockShowEndTask}
          dockNativeMenu={dockNativeMenu}
          toggleDockNativeMenu={toggleDockNativeMenu}
          resetDockMenuDefaults={resetDockMenuDefaults}
          dockMenuItems={dockMenuItems}
          toggleDockMenuItem={toggleDockMenuItem}
          dockStartMenuItems={dockStartMenuItems}
          toggleDockStartMenuItem={toggleDockStartMenuItem}
          fileManager={fileManager}
          changeFileManager={changeFileManager}
          terminalApp={terminalApp}
          changeTerminalApp={changeTerminalApp}
          defaultAppChoices={defaultAppChoices}
          hiddenApps={hiddenApps}
          handleUnhideApp={handleUnhideApp}
        />
      );
    case "behavior":
    default:
      return (
        <DockBehaviorSubTab
          dockMode={dockMode}
          setDockModeValue={setDockModeValue}
          dockReserveSpace={dockReserveSpace}
          toggleDockReserveSpace={toggleDockReserveSpace}
          dockHideDelay={dockHideDelay}
          handleDockHideDelayChange={handleDockHideDelayChange}
          dockHideOnStart={dockHideOnStart}
          toggleDockHideOnStart={toggleDockHideOnStart}
          monitors={monitors}
          dockMonitorMode={dockMonitorMode}
          setDockMonitorModeValue={setDockMonitorModeValue}
          dockMonitorId={dockMonitorId}
          setDockMonitorIdValue={setDockMonitorIdValue}
          dockModeByMonitor={dockModeByMonitor}
          setDockModeForMonitor={setDockModeForMonitor}
          multiMonitor={multiMonitor}
          perMonitorEnabled={perMonitor.enabled}
          togglePerMonitor={perMonitor.toggle}
          showPerMonitor={showPerMonitor}
          dockPreviewEnabled={dockPreviewEnabled}
          toggleDockPreview={toggleDockPreview}
          dockConsoleWindows={dockConsoleWindows}
          toggleDockConsoleWindows={toggleDockConsoleWindows}
          dockAppVolumeScroll={dockAppVolumeScroll}
          toggleDockAppVolumeScroll={toggleDockAppVolumeScroll}
          dockWinNumberEnabled={dockWinNumberEnabled}
          toggleDockWinNumber={toggleDockWinNumber}
          dockMixedReorder={dockMixedReorder}
          toggleDockMixedReorder={toggleDockMixedReorder}
        />
      );
  }
}
