import { useState, useCallback, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { DEFAULT_START_MENU_IDS, parseStartMenuItems, START_MENU_IDS } from "../../dock/startMenu";
import type { AppChoice } from "../dock/defaultApps";
import type { MonitorMode } from "../types";
import {
  applySetting,
  DOCK_MENU_IDS,
  parseDrives,
  parseMenuItems,
  readBool,
  saveSetting,
  type SettingsGetter,
  type SettingsSyncMap,
} from "./shared";

export function useDockSettings(monitorCount: number) {
  const [dockAttentionEnabled, setDockAttentionEnabled] = useState(
    () => localStorage.getItem("fern-dock-attention-enabled") !== "false"
  );
  const [dockHideDelay, setDockHideDelay] = useState(
    () => localStorage.getItem("fern-dock-hide-delay") || "800"
  );
  const [dockEnabled, setDockEnabled] = useState(true);
  const [dockPreviewEnabled, setDockPreviewEnabled] = useState(true);
  const [dockConsoleWindows, setDockConsoleWindows] = useState(
    () => localStorage.getItem("fern-dock-console-windows") === "true"
  );
  const [dockAppVolumeScroll, setDockAppVolumeScroll] = useState(
    () => localStorage.getItem("fern-dock-app-volume-scroll") !== "false"
  );
  const [dockSearchEnabled, setDockSearchEnabled] = useState(true);
  const [dockSearchLauncher, setDockSearchLauncher] = useState(
    () => localStorage.getItem("fern-search-launcher") || "fern"
  );
  const [dockCalendarEnabled, setDockCalendarEnabled] = useState(true);
  const [dockTray, setDockTray] = useState(
    () => localStorage.getItem("fern-dock-tray-enabled") !== "false"
  );
  const [dockShowDesktop, setDockShowDesktop] = useState(
    () => localStorage.getItem("fern-dock-show-desktop-corner") === "true"
  );
  const [dockTaskView, setDockTaskView] = useState(
    () => localStorage.getItem("fern-dock-taskview-enabled") === "true"
  );
  const [dockRecycle, setDockRecycle] = useState(
    () => localStorage.getItem("fern-dock-recycle-enabled") === "true"
  );
  const [dockDrives, setDockDrives] = useState<string[]>(() =>
    parseDrives(localStorage.getItem("fern-dock-drives"))
  );
  const [dockIconOnly, setDockIconOnly] = useState(
    () => localStorage.getItem("fern-dock-icon-only") === "true"
  );
  const [startIcon, setStartIcon] = useState(
    () => localStorage.getItem("fern-start-icon") || "default"
  );
  const [dockAdaptive, setDockAdaptive] = useState(
    () => localStorage.getItem("fern-dock-adaptive") === "true"
  );
  const [dockReserveSpace, setDockReserveSpace] = useState(
    () => localStorage.getItem("fern-dock-reserve-space") !== "false"
  );
  const [dockFloatGap, setDockFloatGap] = useState(
    () => localStorage.getItem("fern-dock-float-gap") ?? "0"
  );
  const [dockHideOnStart, setDockHideOnStart] = useState(
    () => localStorage.getItem("fern-dock-hide-on-start") !== "false"
  );
  const [dockWinNumberEnabled, setDockWinNumberEnabled] = useState(
    () => localStorage.getItem("fern-dock-win-number-enabled") !== "false"
  );
  const [dockMixedReorder, setDockMixedReorder] = useState(
    () => localStorage.getItem("fern-dock-mixed-reorder") === "true"
  );
  const [dockIndicator, setDockIndicator] = useState(
    () => localStorage.getItem("fern-dock-indicator") ?? "bar"
  );
  const [dockMenuItems, setDockMenuItems] = useState<string[]>(() =>
    parseMenuItems(localStorage.getItem("fern-dock-menu-items"))
  );
  const [dockStartMenuItems, setDockStartMenuItems] = useState<string[]>(() =>
    parseStartMenuItems(localStorage.getItem("fern-dock-start-menu-items"))
  );
  const [fileManager, setFileManager] = useState(() => localStorage.getItem("fern-file-manager") || "default");
  const [terminalApp, setTerminalApp] = useState(() => localStorage.getItem("fern-terminal") || "default");
  const [defaultAppChoices, setDefaultAppChoices] = useState<{ file_managers: AppChoice[]; terminals: AppChoice[] }>({
    file_managers: [],
    terminals: [],
  });
  const [dockMenuTasks, setDockMenuTasks] = useState(
    () => localStorage.getItem("fern-dock-menu-tasks") !== "false"
  );
  const [dockMenuRecent, setDockMenuRecent] = useState(
    () => localStorage.getItem("fern-dock-menu-recent") !== "false"
  );
  const [dockShowEndTask, setDockShowEndTask] = useState(
    () => localStorage.getItem("fern-dock-show-end-task") !== "false"
  );
  const [dockNativeMenu, setDockNativeMenu] = useState(
    () => localStorage.getItem("fern-dock-native-menu") === "true"
  );
  const [dockStripDarkPlate, setDockStripDarkPlate] = useState(
    () => localStorage.getItem("fern-dock-strip-dark-plate") !== "false"
  );
  const [dockMode, setDockMode] = useState(() => {
    const raw = localStorage.getItem("fern-dock-mode") || "smart";
    return raw === "auto-hide" ? "smart" : raw;
  });
  const [dockMonitorMode, setDockMonitorMode] = useState<MonitorMode>(
    () => (localStorage.getItem("fern-dock-monitor-mode") as MonitorMode) || "primary"
  );
  const [dockMonitorId, setDockMonitorId] = useState(
    () => localStorage.getItem("fern-dock-monitor-id") || ""
  );
  const [dockModeByMonitor, setDockModeByMonitor] = useState<Record<string, string>>({});

  useEffect(() => {
    invoke<typeof defaultAppChoices | null>("get_default_app_choices")
      .then((found) => found && setDefaultAppChoices(found))
      .catch(() => {});
  }, []);

  const hydrate = useCallback((getVal: SettingsGetter) => {
    applySetting(
      getVal("fern-dock-attention-enabled"),
      setDockAttentionEnabled,
      (v) => v !== "false"
    );
    applySetting(getVal("fern-dock-hide-delay"), setDockHideDelay, (v) => v);
    applySetting(getVal("fern-dock-enabled"), setDockEnabled, readBool);
    applySetting(getVal("fern-dock-preview-enabled"), setDockPreviewEnabled, readBool);
    applySetting(getVal("fern-dock-console-windows"), setDockConsoleWindows, readBool);
    applySetting(
      getVal("fern-dock-app-volume-scroll"),
      setDockAppVolumeScroll,
      (v) => v !== "false"
    );
    applySetting(getVal("fern-dock-search-enabled"), setDockSearchEnabled, readBool);
    applySetting(getVal("fern-search-launcher"), setDockSearchLauncher, (v) => String(v));
    applySetting(getVal("fern-dock-calendar-enabled"), setDockCalendarEnabled, readBool);
    applySetting(getVal("fern-dock-tray-enabled"), setDockTray, (v) => v !== "false");
    applySetting(getVal("fern-dock-taskview-enabled"), setDockTaskView, readBool);
    applySetting(getVal("fern-dock-show-desktop-corner"), setDockShowDesktop, readBool);
    applySetting(getVal("fern-dock-recycle-enabled"), setDockRecycle, readBool);
    applySetting(getVal("fern-dock-indicator"), setDockIndicator, (v) => v ?? "bar");
    applySetting(getVal("fern-dock-menu-items"), setDockMenuItems, parseMenuItems);
    applySetting(getVal("fern-dock-start-menu-items"), setDockStartMenuItems, parseStartMenuItems);
    applySetting(getVal("fern-file-manager"), setFileManager, (v) => (v && String(v).trim() ? String(v) : "default"));
    applySetting(getVal("fern-terminal"), setTerminalApp, (v) => (v && String(v).trim() ? String(v) : "default"));
    applySetting(getVal("fern-dock-menu-tasks"), setDockMenuTasks, (v) => v !== "false");
    applySetting(getVal("fern-dock-menu-recent"), setDockMenuRecent, (v) => v !== "false");
    applySetting(
      getVal("fern-dock-show-end-task"),
      setDockShowEndTask,
      (v) => v !== "false"
    );
    applySetting(getVal("fern-dock-native-menu"), setDockNativeMenu, readBool);
    applySetting(
      getVal("fern-dock-strip-dark-plate"),
      setDockStripDarkPlate,
      (v) => v !== "false"
    );
    applySetting(getVal("fern-dock-drives"), setDockDrives, parseDrives);
    applySetting(getVal("fern-dock-icon-only"), setDockIconOnly, readBool);
    applySetting(getVal("fern-start-icon"), setStartIcon, (v) => v);
    applySetting(getVal("fern-dock-adaptive"), setDockAdaptive, readBool);
    applySetting(
      getVal("fern-dock-reserve-space"),
      setDockReserveSpace,
      (v) => String(v) !== "false"
    );
    applySetting(getVal("fern-dock-float-gap"), setDockFloatGap, (v) => String(v ?? "0"));
    applySetting(
      getVal("fern-dock-hide-on-start"),
      setDockHideOnStart,
      (v) => String(v) !== "false"
    );
    applySetting(getVal("fern-dock-win-number-enabled"), setDockWinNumberEnabled, readBool);
    applySetting(getVal("fern-dock-mixed-reorder"), setDockMixedReorder, readBool);
    applySetting(getVal("fern-dock-mode"), setDockMode, (v) =>
      v === "auto-hide" ? "smart" : v
    );
    applySetting(
      getVal("fern-dock-monitor-mode"),
      setDockMonitorMode,
      (v) => v as MonitorMode
    );
    applySetting(getVal("fern-dock-monitor-id"), setDockMonitorId, (v) => v);

    const dockByMonVal = getVal("fern-dock-mode-by-monitor");
    if (dockByMonVal) {
      try {
        setDockModeByMonitor(JSON.parse(dockByMonVal));
      } catch {}
    }
  }, []);

  const syncMap: SettingsSyncMap = {
    "fern-dock-mode": setDockMode,
    "fern-dock-monitor-mode": (v) => setDockMonitorMode(v as MonitorMode),
    "fern-dock-monitor-id": setDockMonitorId,
    "fern-dock-mode-by-monitor": (v) => {
      try {
        setDockModeByMonitor(JSON.parse(v));
      } catch {}
    },
    "fern-dock-enabled": setDockEnabled,
    "fern-dock-tray-enabled": (v) => setDockTray(v !== false && v !== "false"),
    "fern-dock-taskview-enabled": setDockTaskView,
    "fern-dock-show-desktop-corner": setDockShowDesktop,
    "fern-dock-recycle-enabled": setDockRecycle,
    "fern-dock-indicator": (v) => setDockIndicator(String(v)),
    "fern-dock-menu-items": (v) => setDockMenuItems(parseMenuItems(v)),
    "fern-dock-start-menu-items": (v) => setDockStartMenuItems(parseStartMenuItems(v)),
    "fern-file-manager": (v) => setFileManager(v && String(v).trim() ? String(v) : "default"),
    "fern-terminal": (v) => setTerminalApp(v && String(v).trim() ? String(v) : "default"),
    "fern-dock-menu-tasks": (v) => setDockMenuTasks(v !== false && v !== "false"),
    "fern-dock-menu-recent": (v) => setDockMenuRecent(v !== false && v !== "false"),
    "fern-dock-show-end-task": (v) => setDockShowEndTask(v !== false && v !== "false"),
    "fern-dock-native-menu": setDockNativeMenu,
    "fern-dock-drives": (v) => setDockDrives(parseDrives(v)),
    "fern-dock-icon-only": setDockIconOnly,
    "fern-start-icon": setStartIcon,
    "fern-dock-adaptive": setDockAdaptive,
    "fern-dock-reserve-space": (v) => setDockReserveSpace(v !== false && v !== "false"),
    "fern-dock-float-gap": (v) => setDockFloatGap(String(v ?? "0")),
    "fern-dock-hide-on-start": (v) => setDockHideOnStart(v !== false && v !== "false"),
    "fern-dock-win-number-enabled": setDockWinNumberEnabled,
    "fern-dock-preview-enabled": setDockPreviewEnabled,
    "fern-dock-console-windows": (v: any) =>
      setDockConsoleWindows(v === true || v === "true"),
    "fern-dock-app-volume-scroll": (v: any) =>
      setDockAppVolumeScroll(v !== false && v !== "false"),
    "fern-dock-search-enabled": setDockSearchEnabled,
    "fern-search-launcher": setDockSearchLauncher,
    "fern-dock-calendar-enabled": setDockCalendarEnabled,
    "fern-dock-mixed-reorder": setDockMixedReorder,
    "fern-dock-attention-enabled": (v) =>
      setDockAttentionEnabled(v !== "false" && v !== false),
    "fern-dock-strip-dark-plate": (v) =>
      setDockStripDarkPlate(v !== "false" && v !== false),
    "fern-dock-hide-delay": setDockHideDelay,
  };

  const toggleDockAttention = () => {
    const next = !dockAttentionEnabled;
    setDockAttentionEnabled(next);
    saveSetting("fern-dock-attention-enabled", String(next));
  };

  const handleDockHideDelayChange = (val: string) => {
    setDockHideDelay(val);
    saveSetting("fern-dock-hide-delay", val);
  };

  const toggleDock = () => {
    const next = !dockEnabled;
    setDockEnabled(next);
    saveSetting("fern-dock-enabled", String(next));
  };

  const toggleDockConsoleWindows = () => {
    const next = !dockConsoleWindows;
    setDockConsoleWindows(next);
    saveSetting("fern-dock-console-windows", String(next));
  };

  const toggleDockAppVolumeScroll = () => {
    const next = !dockAppVolumeScroll;
    setDockAppVolumeScroll(next);
    saveSetting("fern-dock-app-volume-scroll", String(next));
  };

  const toggleDockPreview = () => {
    const next = !dockPreviewEnabled;
    setDockPreviewEnabled(next);
    saveSetting("fern-dock-preview-enabled", String(next));
  };

  const toggleDockSearch = () => {
    const next = !dockSearchEnabled;
    setDockSearchEnabled(next);
    saveSetting("fern-dock-search-enabled", String(next));
  };

  const setDockSearchLauncherValue = (val: string) => {
    setDockSearchLauncher(val);
    saveSetting("fern-search-launcher", val).finally(() => {
      invoke("reload_hotkeys").catch(() => {});
    });
  };

  const toggleDockTray = () => {
    const next = !dockTray;
    setDockTray(next);
    saveSetting("fern-dock-tray-enabled", String(next));
  };

  const toggleDockShowDesktop = () => {
    const next = !dockShowDesktop;
    setDockShowDesktop(next);
    saveSetting("fern-dock-show-desktop-corner", String(next));
  };

  const toggleDockTaskView = () => {
    const next = !dockTaskView;
    setDockTaskView(next);
    saveSetting("fern-dock-taskview-enabled", String(next));
  };

  const toggleDockRecycle = () => {
    const next = !dockRecycle;
    setDockRecycle(next);
    saveSetting("fern-dock-recycle-enabled", String(next));
  };

  const toggleDockDrive = (letter: string) => {
    const next = dockDrives.includes(letter)
      ? dockDrives.filter((d) => d !== letter)
      : [...dockDrives, letter].sort();
    setDockDrives(next);
    saveSetting("fern-dock-drives", JSON.stringify(next));
  };

  const toggleDockCalendar = () => {
    const next = !dockCalendarEnabled;
    setDockCalendarEnabled(next);
    saveSetting("fern-dock-calendar-enabled", String(next));
  };

  const changeDockIndicator = (value: string) => {
    setDockIndicator(value);
    saveSetting("fern-dock-indicator", value);
  };

  const toggleDockMenuItem = (id: string) => {
    const next = dockMenuItems.includes(id)
      ? dockMenuItems.filter((x) => x !== id)
      : DOCK_MENU_IDS.filter((x) => x === id || dockMenuItems.includes(x));
    setDockMenuItems(next);
    saveSetting("fern-dock-menu-items", JSON.stringify(next));
  };

  const changeFileManager = (value: string) => {
    setFileManager(value);
    saveSetting("fern-file-manager", value);
  };

  const changeTerminalApp = (value: string) => {
    setTerminalApp(value);
    saveSetting("fern-terminal", value);
  };

  const toggleDockStartMenuItem = (id: string) => {
    const next = START_MENU_IDS.filter((x) => dockStartMenuItems.includes(x) !== (x === id));
    setDockStartMenuItems(next);
    saveSetting("fern-dock-start-menu-items", JSON.stringify(next));
  };

  const toggleDockMenuTasks = () => {
    const next = !dockMenuTasks;
    setDockMenuTasks(next);
    saveSetting("fern-dock-menu-tasks", String(next));
  };

  const toggleDockMenuRecent = () => {
    const next = !dockMenuRecent;
    setDockMenuRecent(next);
    saveSetting("fern-dock-menu-recent", String(next));
  };

  const toggleDockShowEndTask = () => {
    const next = !dockShowEndTask;
    setDockShowEndTask(next);
    saveSetting("fern-dock-show-end-task", String(next));
  };

  const toggleDockNativeMenu = () => {
    const next = !dockNativeMenu;
    setDockNativeMenu(next);
    saveSetting("fern-dock-native-menu", String(next));
  };

  const resetDockMenuDefaults = () => {
    setDockMenuItems(DOCK_MENU_IDS);
    setDockStartMenuItems(DEFAULT_START_MENU_IDS);
    setFileManager("default");
    setTerminalApp("default");
    setDockMenuTasks(true);
    setDockMenuRecent(true);
    setDockShowEndTask(true);
    setDockNativeMenu(false);
    saveSetting("fern-dock-menu-items", JSON.stringify(DOCK_MENU_IDS));
    saveSetting("fern-dock-start-menu-items", JSON.stringify(DEFAULT_START_MENU_IDS));
    saveSetting("fern-file-manager", "default");
    saveSetting("fern-terminal", "default");
    saveSetting("fern-dock-menu-tasks", "true");
    saveSetting("fern-dock-menu-recent", "true");
    saveSetting("fern-dock-show-end-task", "true");
    saveSetting("fern-dock-native-menu", "false");
  };

  const toggleDockStripDarkPlate = async () => {
    const next = !dockStripDarkPlate;
    setDockStripDarkPlate(next);
    await saveSetting("fern-dock-strip-dark-plate", String(next));
    await invoke("clear_icon_cache").catch(console.error);
  };

  const toggleDockMixedReorder = () => {
    const next = !dockMixedReorder;
    setDockMixedReorder(next);
    saveSetting("fern-dock-mixed-reorder", String(next));
  };

  const toggleDockIconOnly = () => {
    const next = !dockIconOnly;
    setDockIconOnly(next);
    saveSetting("fern-dock-icon-only", String(next));
  };

  const handleStartIconChange = (icon: string) => {
    setStartIcon(icon);
    saveSetting("fern-start-icon", icon);
  };

  const toggleDockAdaptive = () => {
    const next = !dockAdaptive;
    setDockAdaptive(next);
    saveSetting("fern-dock-adaptive", String(next));
  };

  const toggleDockReserveSpace = () => {
    const next = !dockReserveSpace;
    setDockReserveSpace(next);
    saveSetting("fern-dock-reserve-space", String(next));
  };

  const changeDockFloatGap = (value: string) => {
    setDockFloatGap(value);
    saveSetting("fern-dock-float-gap", value);
  };

  const toggleDockHideOnStart = () => {
    const next = !dockHideOnStart;
    setDockHideOnStart(next);
    saveSetting("fern-dock-hide-on-start", String(next));
  };

  const toggleDockWinNumber = () => {
    const next = !dockWinNumberEnabled;
    setDockWinNumberEnabled(next);
    saveSetting("fern-dock-win-number-enabled", String(next));
  };

  const setDockModeValue = (newMode: string) => {
    setDockMode(newMode);
    saveSetting("fern-dock-mode", newMode);
    if (dockMonitorMode !== "all" || monitorCount <= 1) {
      setDockModeByMonitor({});
      saveSetting("fern-dock-mode-by-monitor", "{}");
    }
  };

  const setDockMonitorModeValue = (mode: MonitorMode) => {
    setDockMonitorMode(mode);
    saveSetting("fern-dock-monitor-mode", mode);
  };

  const setDockMonitorIdValue = (id: string) => {
    setDockMonitorId(id);
    saveSetting("fern-dock-monitor-id", id);
  };

  const setDockModeForMonitor = (monitorId: string, mode: string | null) => {
    setDockModeByMonitor((prev) => {
      const next = { ...prev };
      if (mode === null) delete next[monitorId];
      else next[monitorId] = mode;
      saveSetting("fern-dock-mode-by-monitor", JSON.stringify(next));
      return next;
    });
  };

  const replaceDockModesByMonitor = (next: Record<string, string>) => {
    setDockModeByMonitor(next);
    saveSetting("fern-dock-mode-by-monitor", JSON.stringify(next));
  };

  return {
    hydrate,
    syncMap,
    state: {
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
      startIcon,
      handleStartIconChange,
      dockAdaptive,
      toggleDockAdaptive,
      dockReserveSpace,
      toggleDockReserveSpace,
      dockFloatGap,
      changeDockFloatGap,
      dockHideOnStart,
      toggleDockHideOnStart,
      dockWinNumberEnabled,
      toggleDockWinNumber,
      dockMixedReorder,
      toggleDockMixedReorder,
      dockIndicator,
      changeDockIndicator,
      dockMenuItems,
      toggleDockMenuItem,
      dockStartMenuItems,
      toggleDockStartMenuItem,
      fileManager,
      changeFileManager,
      terminalApp,
      changeTerminalApp,
      defaultAppChoices,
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
      dockAttentionEnabled,
      toggleDockAttention,
      dockHideDelay,
      handleDockHideDelayChange,
      dockMonitorMode,
      setDockMonitorModeValue,
      dockMonitorId,
      setDockMonitorIdValue,
      dockModeByMonitor,
      setDockModeForMonitor,
      replaceDockModesByMonitor,
    },
  };
}
