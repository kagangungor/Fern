import { useState, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { parseCcLayout, parsePanelOrder, type CcLayout, type PanelId } from "../../panelOrder";
import { DEFAULT_DUAL_CLOCK_ZONE } from "../../dualClock";
import {
  parseNotchDateFormat,
  parseNotchDatePosition,
  type NotchDateFormat,
  type NotchDatePosition,
} from "../../notchDate";
import { normalizeWidgetConfig } from "../../widgetConfig";
import type { MonitorMode, WidgetConfig } from "../types";
import {
  applySetting,
  readBool,
  saveSetting,
  type SettingsGetter,
  type SettingsSyncMap,
} from "./shared";

const readScrollDirection = (v: string | null) =>
  v === "inverted" ? "inverted" : "natural";

export function useNotchSettings(monitorCount: number) {
  const [calendarEnabled, setCalendarEnabled] = useState(true);
  const [timerEnabled, setTimerEnabled] = useState(true);
  const [timerSoundEnabled, setTimerSoundEnabled] = useState(true);
  const [notchTimerProgress, setNotchTimerProgress] = useState(
    () => localStorage.getItem("fern-notch-timer-progress") !== "false"
  );
  const [stopwatchEnabled, setStopwatchEnabled] = useState(true);
  const [dualClockEnabled, setDualClockEnabled] = useState(
    () => localStorage.getItem("fern-dual-clock-enabled") === "true"
  );
  const [dateEnabled, setDateEnabled] = useState(
    () => localStorage.getItem("fern-notch-date-enabled") === "true"
  );
  const [dateFormat, setDateFormat] = useState<NotchDateFormat>(() =>
    parseNotchDateFormat(localStorage.getItem("fern-notch-date-format"))
  );
  const [datePosition, setDatePosition] = useState<NotchDatePosition>(() =>
    parseNotchDatePosition(localStorage.getItem("fern-notch-date-position"))
  );
  const [dualClockZone, setDualClockZone] = useState(
    () => localStorage.getItem("fern-dual-clock-zone") || DEFAULT_DUAL_CLOCK_ZONE
  );
  const [dualClockLabel, setDualClockLabel] = useState(
    () => localStorage.getItem("fern-dual-clock-label") || DEFAULT_DUAL_CLOCK_ZONE
  );
  const [musicModeEnabled, setMusicModeEnabled] = useState(true);
  const [musicCompactNotch, setMusicCompactNotch] = useState(true);
  const [notchScrollVolume, setNotchScrollVolume] = useState(
    () => localStorage.getItem("fern-notch-scroll-volume") === "true"
  );
  const [rememberMode, setRememberMode] = useState(
    () => localStorage.getItem("fern-notch-remember-mode") === "true"
  );
  const [shelfPersist, setShelfPersist] = useState(
    () => localStorage.getItem("fern-shelf-persist") === "true"
  );
  const [shelfKeepOpen, setShelfKeepOpen] = useState(
    () => localStorage.getItem("fern-shelf-keep-open") === "true"
  );
  const [agentApiEnabled, setAgentApiEnabled] = useState(
    () => localStorage.getItem("fern-agent-api") === "true"
  );
  const [agentSoundsEnabled, setAgentSoundsEnabled] = useState(
    () => localStorage.getItem("fern-agent-sounds") !== "false"
  );
  const [agentMascotEnabled, setAgentMascotEnabled] = useState(
    () => localStorage.getItem("fern-agent-mascot") !== "false"
  );
  const [agentKeepVisible, setAgentKeepVisible] = useState(
    () => localStorage.getItem("fern-agent-keep-visible") === "true"
  );
  const [notchEdgeDelay, setNotchEdgeDelay] = useState(
    () => localStorage.getItem("fern-notch-edge-delay") || "0"
  );
  const [mediaAmbienceEnabled, setMediaAmbienceEnabled] = useState(true);
  const [artworkThemeEnabled, setArtworkThemeEnabled] = useState(true);
  const [mediaCompactGlowEnabled, setMediaCompactGlowEnabled] = useState(true);
  const [lyricsEnabled, setLyricsEnabled] = useState(
    () => localStorage.getItem("fern-lyrics-enabled") !== "false"
  );
  const [lyricsSeekEnabled, setLyricsSeekEnabled] = useState(
    () => localStorage.getItem("fern-lyrics-seek-enabled") !== "false"
  );
  const [mediaLayout, setMediaLayout] = useState<"classic" | "compact">(
    () => (localStorage.getItem("fern-media-layout") as "classic" | "compact") || "classic"
  );
  const [statusWidgets, setStatusWidgets] = useState<WidgetConfig>({
    left: ["weather"],
    right: ["battery"],
  });
  const [panelControlCenter, setPanelControlCenter] = useState(
    () => localStorage.getItem("fern-panel-control-center-enabled") !== "false"
  );
  const [panelOrder, setPanelOrder] = useState<PanelId[] | null>(() =>
    parsePanelOrder(localStorage.getItem("fern-panel-order"))
  );
  const [ccLayout, setCcLayout] = useState<CcLayout>(() =>
    parseCcLayout(localStorage.getItem("fern-cc-layout"))
  );
  const [panelShelf, setPanelShelf] = useState(
    () => localStorage.getItem("fern-panel-shelf-enabled") !== "false"
  );
  const [panelAi, setPanelAi] = useState(
    () => localStorage.getItem("fern-panel-ai-enabled") !== "false"
  );
  const [panelStatus, setPanelStatus] = useState(
    () => localStorage.getItem("fern-panel-status-enabled") !== "false"
  );
  const [panelScrollDirection, setPanelScrollDirection] = useState(() =>
    readScrollDirection(localStorage.getItem("fern-notch-scroll-direction"))
  );
  const [notchMode, setNotchMode] = useState("fixed");
  const [notchEnabled, setNotchEnabled] = useState(
    () => localStorage.getItem("fern-notch-enabled") !== "false"
  );
  const [notchFloatGap, setNotchFloatGap] = useState(
    () => localStorage.getItem("fern-notch-float-gap") ?? "0"
  );
  const [notchRespectWorkArea, setNotchRespectWorkArea] = useState(
    () => localStorage.getItem("fern-notch-respect-workarea") === "true"
  );
  const [notchMonitorMode, setNotchMonitorMode] = useState<MonitorMode>(
    () => (localStorage.getItem("fern-notch-monitor-mode") as MonitorMode) || "primary"
  );
  const [notchMonitorId, setNotchMonitorId] = useState(
    () => localStorage.getItem("fern-notch-monitor-id") || ""
  );
  const [notchModeByMonitor, setNotchModeByMonitor] = useState<Record<string, string>>({});

  const hydrate = useCallback((getVal: SettingsGetter) => {
    applySetting(getVal("fern-calendar-enabled"), setCalendarEnabled, readBool);
    applySetting(
      getVal("fern-timer-enabled") ?? getVal("fern-calendar-enabled"),
      setTimerEnabled,
      readBool
    );
    applySetting(getVal("fern-timer-sound-enabled"), setTimerSoundEnabled, readBool);
    applySetting(getVal("fern-notch-timer-progress"), setNotchTimerProgress, readBool);
    applySetting(
      getVal("fern-stopwatch-enabled") ?? getVal("fern-calendar-enabled"),
      setStopwatchEnabled,
      readBool
    );
    applySetting(getVal("fern-dual-clock-enabled"), setDualClockEnabled, readBool);
    applySetting(getVal("fern-dual-clock-zone"), setDualClockZone, (v) => v);
    applySetting(getVal("fern-dual-clock-label"), setDualClockLabel, (v) => v);
    applySetting(getVal("fern-notch-date-enabled"), setDateEnabled, readBool);
    applySetting(getVal("fern-notch-date-format"), setDateFormat, parseNotchDateFormat);
    applySetting(getVal("fern-notch-date-position"), setDatePosition, parseNotchDatePosition);
    applySetting(getVal("fern-music-mode-enabled"), setMusicModeEnabled, readBool);
    applySetting(getVal("fern-music-compact-notch"), setMusicCompactNotch, readBool);
    applySetting(getVal("fern-notch-scroll-volume"), setNotchScrollVolume, (v) => v === "true");
    applySetting(getVal("fern-shelf-persist"), setShelfPersist, (v) => v === "true");
    applySetting(getVal("fern-shelf-keep-open"), setShelfKeepOpen, (v) => v === "true");
    applySetting(getVal("fern-notch-remember-mode"), setRememberMode, (v) => v === "true");
    applySetting(getVal("fern-media-ambience-enabled"), setMediaAmbienceEnabled, readBool);
    applySetting(getVal("fern-media-artwork-theme"), setArtworkThemeEnabled, readBool);
    applySetting(
      getVal("fern-media-compact-glow-enabled"),
      setMediaCompactGlowEnabled,
      readBool
    );
    applySetting(getVal("fern-lyrics-enabled"), setLyricsEnabled, readBool);
    applySetting(getVal("fern-lyrics-seek-enabled"), setLyricsSeekEnabled, readBool);
    applySetting(getVal("fern-agent-api"), setAgentApiEnabled, (v) => v === "true");
    applySetting(getVal("fern-agent-sounds"), setAgentSoundsEnabled, (v) => v !== "false");
    applySetting(getVal("fern-agent-mascot"), setAgentMascotEnabled, (v) => v !== "false");
    applySetting(getVal("fern-agent-keep-visible"), setAgentKeepVisible, (v) => v === "true");
    applySetting(getVal("fern-notch-edge-delay"), setNotchEdgeDelay, (v) => v);
    applySetting(
      getVal("fern-panel-control-center-enabled"),
      setPanelControlCenter,
      (v) => v !== "false"
    );
    applySetting(getVal("fern-panel-shelf-enabled"), setPanelShelf, (v) => v !== "false");
    applySetting(getVal("fern-panel-ai-enabled"), setPanelAi, (v) => v !== "false");
    applySetting(getVal("fern-panel-order"), setPanelOrder, (v) => parsePanelOrder(v));
    applySetting(getVal("fern-cc-layout"), setCcLayout, (v) => parseCcLayout(v));
    applySetting(getVal("fern-panel-status-enabled"), setPanelStatus, (v) => v !== "false");
    applySetting(
      getVal("fern-notch-scroll-direction"),
      setPanelScrollDirection,
      readScrollDirection
    );
    applySetting(getVal("fern-notch-mode"), setNotchMode, (v) =>
      v === "auto-hide" ? "smart" : v
    );
    applySetting(
      getVal("fern-notch-enabled"),
      setNotchEnabled,
      (v) => String(v) !== "false"
    );
    applySetting(getVal("fern-notch-float-gap"), setNotchFloatGap, (v) => String(v ?? "0"));
    applySetting(
      getVal("fern-notch-respect-workarea"),
      setNotchRespectWorkArea,
      readBool
    );
    applySetting(
      getVal("fern-notch-monitor-mode"),
      setNotchMonitorMode,
      (v) => v as MonitorMode
    );
    applySetting(getVal("fern-notch-monitor-id"), setNotchMonitorId, (v) => v);

    const notchByMonVal = getVal("fern-notch-mode-by-monitor");
    if (notchByMonVal) {
      try {
        setNotchModeByMonitor(JSON.parse(notchByMonVal));
      } catch {}
    }

    const widgetsVal = getVal("fern-status-widgets");
    if (widgetsVal) {
      try {
        const parsed = JSON.parse(widgetsVal);
        if (parsed && Array.isArray(parsed.left) && Array.isArray(parsed.right)) {
          setStatusWidgets(normalizeWidgetConfig(parsed));
        }
      } catch {}
    }
  }, []);

  const syncMap: SettingsSyncMap = {
    "fern-notch-mode": setNotchMode,
    "fern-notch-monitor-mode": (v) => setNotchMonitorMode(v as MonitorMode),
    "fern-notch-monitor-id": setNotchMonitorId,
    "fern-notch-mode-by-monitor": (v) => {
      try {
        setNotchModeByMonitor(JSON.parse(v));
      } catch {}
    },
    "fern-notch-enabled": (v) => setNotchEnabled(String(v) !== "false"),
    "fern-notch-float-gap": (v) => setNotchFloatGap(String(v ?? "0")),
    "fern-notch-respect-workarea": (v) =>
      setNotchRespectWorkArea(v === true || v === "true"),
    "fern-panel-control-center-enabled": (v) =>
      setPanelControlCenter(v !== false && v !== "false"),
    "fern-panel-shelf-enabled": (v) => setPanelShelf(v !== false && v !== "false"),
    "fern-panel-ai-enabled": (v) => setPanelAi(v !== false && v !== "false"),
    "fern-panel-order": (v) => setPanelOrder(parsePanelOrder(v === null ? null : String(v))),
    "fern-cc-layout": (v) => setCcLayout(parseCcLayout(v === null ? null : String(v))),
    "fern-panel-status-enabled": (v) => setPanelStatus(v !== false && v !== "false"),
    "fern-notch-scroll-direction": (v) => setPanelScrollDirection(String(v)),
    "fern-calendar-enabled": setCalendarEnabled,
    "fern-timer-enabled": setTimerEnabled,
    "fern-timer-sound-enabled": setTimerSoundEnabled,
    "fern-notch-timer-progress": setNotchTimerProgress,
    "fern-stopwatch-enabled": setStopwatchEnabled,
    "fern-dual-clock-enabled": setDualClockEnabled,
    "fern-dual-clock-zone": (v) => setDualClockZone(String(v)),
    "fern-dual-clock-label": (v) => setDualClockLabel(String(v)),
    "fern-notch-date-enabled": (v) => setDateEnabled(v === true || v === "true"),
    "fern-notch-date-format": (v) => setDateFormat(parseNotchDateFormat(v)),
    "fern-notch-date-position": (v) => setDatePosition(parseNotchDatePosition(v)),
    "fern-music-mode-enabled": setMusicModeEnabled,
    "fern-music-compact-notch": setMusicCompactNotch,
    "fern-notch-scroll-volume": setNotchScrollVolume,
    "fern-shelf-persist": setShelfPersist,
    "fern-shelf-keep-open": setShelfKeepOpen,
    "fern-notch-remember-mode": setRememberMode,
    "fern-media-ambience-enabled": setMediaAmbienceEnabled,
    "fern-media-artwork-theme": setArtworkThemeEnabled,
    "fern-media-compact-glow-enabled": setMediaCompactGlowEnabled,
    "fern-lyrics-enabled": setLyricsEnabled,
    "fern-lyrics-seek-enabled": setLyricsSeekEnabled,
    "fern-media-layout": setMediaLayout,
    "fern-agent-api": (v) => setAgentApiEnabled(v === "true" || v === true),
    "fern-agent-sounds": (v) => setAgentSoundsEnabled(v !== "false" && v !== false),
    "fern-agent-mascot": (v) => setAgentMascotEnabled(v !== "false" && v !== false),
    "fern-agent-keep-visible": (v) => setAgentKeepVisible(v === "true" || v === true),
    "fern-notch-edge-delay": setNotchEdgeDelay,
  };

  const toggleCalendar = () => {
    const next = !calendarEnabled;
    setCalendarEnabled(next);
    saveSetting("fern-calendar-enabled", String(next));
  };

  const toggleTimerEnabled = () => {
    const next = !timerEnabled;
    setTimerEnabled(next);
    saveSetting("fern-timer-enabled", String(next));
  };

  const toggleTimerSound = () => {
    const next = !timerSoundEnabled;
    setTimerSoundEnabled(next);
    saveSetting("fern-timer-sound-enabled", String(next));
  };

  const toggleNotchTimerProgress = () => {
    const next = !notchTimerProgress;
    setNotchTimerProgress(next);
    saveSetting("fern-notch-timer-progress", String(next));
  };

  const toggleStopwatchEnabled = () => {
    const next = !stopwatchEnabled;
    setStopwatchEnabled(next);
    saveSetting("fern-stopwatch-enabled", String(next));
  };

  const toggleDualClock = () => {
    const next = !dualClockEnabled;
    setDualClockEnabled(next);
    saveSetting("fern-dual-clock-enabled", String(next));
  };

  const toggleDate = () => {
    const next = !dateEnabled;
    setDateEnabled(next);
    saveSetting("fern-notch-date-enabled", String(next));
  };

  const selectDateFormat = (format: NotchDateFormat) => {
    setDateFormat(format);
    saveSetting("fern-notch-date-format", format);
  };

  const selectDatePosition = (position: NotchDatePosition) => {
    setDatePosition(position);
    saveSetting("fern-notch-date-position", position);
  };

  const selectDualClockZone = ({ label, zone }: { label: string; zone: string }) => {
    setDualClockZone(zone);
    setDualClockLabel(label);
    saveSetting("fern-dual-clock-zone", zone);
    saveSetting("fern-dual-clock-label", label);
  };

  const toggleMusicMode = () => {
    const next = !musicModeEnabled;
    setMusicModeEnabled(next);
    saveSetting("fern-music-mode-enabled", String(next));
  };

  const toggleMusicCompactNotch = () => {
    const next = !musicCompactNotch;
    setMusicCompactNotch(next);
    saveSetting("fern-music-compact-notch", String(next));
  };

  const toggleNotchScrollVolume = () => {
    const next = !notchScrollVolume;
    setNotchScrollVolume(next);
    saveSetting("fern-notch-scroll-volume", String(next));
  };

  const toggleRememberMode = () => {
    const next = !rememberMode;
    setRememberMode(next);
    saveSetting("fern-notch-remember-mode", String(next));
  };

  const toggleShelfPersist = () => {
    const next = !shelfPersist;
    setShelfPersist(next);
    saveSetting("fern-shelf-persist", String(next));
  };

  const toggleShelfKeepOpen = () => {
    const next = !shelfKeepOpen;
    setShelfKeepOpen(next);
    saveSetting("fern-shelf-keep-open", String(next));
  };

  const toggleMediaLayout = (layout: "classic" | "compact") => {
    setMediaLayout(layout);
    saveSetting("fern-media-layout", layout);
  };

  const toggleAgentApi = () => {
    const next = !agentApiEnabled;
    setAgentApiEnabled(next);
    saveSetting("fern-agent-api", String(next));
  };

  const toggleAgentSounds = () => {
    const next = !agentSoundsEnabled;
    setAgentSoundsEnabled(next);
    saveSetting("fern-agent-sounds", String(next));
  };

  const toggleAgentMascot = () => {
    const next = !agentMascotEnabled;
    setAgentMascotEnabled(next);
    saveSetting("fern-agent-mascot", String(next));
  };

  const toggleAgentKeepVisible = () => {
    const next = !agentKeepVisible;
    setAgentKeepVisible(next);
    saveSetting("fern-agent-keep-visible", String(next));
  };

  const handleNotchEdgeDelayChange = (val: string) => {
    setNotchEdgeDelay(val);
    saveSetting("fern-notch-edge-delay", val);
  };

  const toggleAmbience = () => {
    const next = !mediaAmbienceEnabled;
    setMediaAmbienceEnabled(next);
    saveSetting("fern-media-ambience-enabled", String(next));
  };

  const toggleArtworkTheme = () => {
    const next = !artworkThemeEnabled;
    setArtworkThemeEnabled(next);
    saveSetting("fern-media-artwork-theme", String(next));
  };

  const toggleCompactGlow = () => {
    const next = !mediaCompactGlowEnabled;
    setMediaCompactGlowEnabled(next);
    saveSetting("fern-media-compact-glow-enabled", String(next));
  };

  const toggleLyrics = () => {
    const next = !lyricsEnabled;
    setLyricsEnabled(next);
    saveSetting("fern-lyrics-enabled", String(next));
  };

  const toggleLyricsSeek = () => {
    const next = !lyricsSeekEnabled;
    setLyricsSeekEnabled(next);
    saveSetting("fern-lyrics-seek-enabled", String(next));
  };

  const toggleNotchEnabled = () => {
    const next = !notchEnabled;
    setNotchEnabled(next);
    saveSetting("fern-notch-enabled", String(next));
  };

  const changeNotchFloatGap = (value: string) => {
    setNotchFloatGap(value);
    saveSetting("fern-notch-float-gap", value);
  };

  const toggleNotchRespectWorkArea = () => {
    const next = !notchRespectWorkArea;
    setNotchRespectWorkArea(next);
    saveSetting("fern-notch-respect-workarea", String(next));
  };

  const togglePanelControlCenter = () => {
    const next = !panelControlCenter;
    setPanelControlCenter(next);
    saveSetting("fern-panel-control-center-enabled", String(next));
  };

  const reorderPanels = (order: PanelId[]) => {
    setPanelOrder(order);
    saveSetting("fern-panel-order", JSON.stringify(order));
  };

  const changeCcLayout = (next: CcLayout) => {
    setCcLayout(next);
    saveSetting("fern-cc-layout", JSON.stringify(next));
  };

  const resetCcLayout = () => {
    setCcLayout({});
    localStorage.removeItem("fern-cc-layout");
    invoke("save_setting", { key: "fern-cc-layout", value: null }).catch(() => {});
  };

  const resetPanelOrder = () => {
    setPanelOrder(null);
    localStorage.removeItem("fern-panel-order");
    invoke("save_setting", { key: "fern-panel-order", value: null }).catch(() => {});
  };

  const togglePanelShelf = () => {
    const next = !panelShelf;
    setPanelShelf(next);
    saveSetting("fern-panel-shelf-enabled", String(next));
  };

  const togglePanelAi = () => {
    const next = !panelAi;
    setPanelAi(next);
    saveSetting("fern-panel-ai-enabled", String(next));
  };

  const togglePanelStatus = () => {
    const next = !panelStatus;
    setPanelStatus(next);
    saveSetting("fern-panel-status-enabled", String(next));
  };

  const changePanelScrollDirection = (value: string) => {
    const norm = value === "inverted" ? "inverted" : "natural";
    setPanelScrollDirection(norm);
    saveSetting("fern-notch-scroll-direction", norm);
  };

  const setNotchModeValue = (newMode: string) => {
    setNotchMode(newMode);
    saveSetting("fern-notch-mode", newMode);
    if (notchMonitorMode !== "all" || monitorCount <= 1) {
      setNotchModeByMonitor({});
      saveSetting("fern-notch-mode-by-monitor", "{}");
    }
  };

  const setNotchMonitorModeValue = (mode: MonitorMode) => {
    setNotchMonitorMode(mode);
    saveSetting("fern-notch-monitor-mode", mode);
  };

  const setNotchMonitorIdValue = (id: string) => {
    setNotchMonitorId(id);
    saveSetting("fern-notch-monitor-id", id);
  };

  const replaceNotchModesByMonitor = (next: Record<string, string>) => {
    setNotchModeByMonitor(next);
    saveSetting("fern-notch-mode-by-monitor", JSON.stringify(next));
  };

  const setNotchModeForMonitor = (monitorId: string, mode: string | null) => {
    setNotchModeByMonitor((prev) => {
      const next = { ...prev };
      if (mode === null) delete next[monitorId];
      else next[monitorId] = mode;
      saveSetting("fern-notch-mode-by-monitor", JSON.stringify(next));
      return next;
    });
  };

  const handleWidgetsChange = (config: WidgetConfig) => {
    const normalized = normalizeWidgetConfig(config);
    setStatusWidgets(normalized);
    saveSetting("fern-status-widgets", JSON.stringify(normalized));
  };

  return {
    hydrate,
    syncMap,
    state: {
      notchEnabled,
      toggleNotchEnabled,
      notchFloatGap,
      changeNotchFloatGap,
      notchRespectWorkArea,
      toggleNotchRespectWorkArea,
      notchMode,
      setNotchModeValue,
      calendarEnabled,
      toggleCalendar,
      timerEnabled,
      toggleTimerEnabled,
      timerSoundEnabled,
      toggleTimerSound,
      notchTimerProgress,
      toggleNotchTimerProgress,
      stopwatchEnabled,
      toggleStopwatchEnabled,
      dualClockEnabled,
      toggleDualClock,
      dualClockZone,
      dualClockLabel,
      selectDualClockZone,
      dateEnabled,
      toggleDate,
      dateFormat,
      selectDateFormat,
      datePosition,
      selectDatePosition,
      musicModeEnabled,
      toggleMusicMode,
      musicCompactNotch,
      toggleMusicCompactNotch,
      notchScrollVolume,
      toggleNotchScrollVolume,
      shelfPersist,
      toggleShelfPersist,
      shelfKeepOpen,
      toggleShelfKeepOpen,
      rememberMode,
      toggleRememberMode,
      mediaLayout,
      toggleMediaLayout,
      agentApiEnabled,
      toggleAgentApi,
      agentSoundsEnabled,
      toggleAgentSounds,
      agentMascotEnabled,
      toggleAgentMascot,
      agentKeepVisible,
      toggleAgentKeepVisible,
      notchEdgeDelay,
      handleNotchEdgeDelayChange,
      mediaAmbienceEnabled,
      artworkThemeEnabled,
      toggleArtworkTheme,
      toggleAmbience,
      mediaCompactGlowEnabled,
      toggleCompactGlow,
      lyricsEnabled,
      toggleLyrics,
      lyricsSeekEnabled,
      toggleLyricsSeek,
      statusWidgets,
      handleWidgetsChange,
      panelControlCenter,
      togglePanelControlCenter,
      panelShelf,
      togglePanelShelf,
      panelAi,
      togglePanelAi,
      panelOrder,
      reorderPanels,
      resetPanelOrder,
      ccLayout,
      changeCcLayout,
      resetCcLayout,
      panelStatus,
      togglePanelStatus,
      panelScrollDirection,
      changePanelScrollDirection,
      notchMonitorMode,
      setNotchMonitorModeValue,
      notchMonitorId,
      setNotchMonitorIdValue,
      notchModeByMonitor,
      setNotchModeForMonitor,
      replaceNotchModesByMonitor,
    },
  };
}
