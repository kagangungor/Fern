import { motion, AnimatePresence, useAnimation } from "framer-motion";
import { useEffect, useState, useCallback, useRef, useMemo, type CSSProperties } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { UpdateCheckResult } from "./updater";
import "./App.css";
import "./surfaces.css";
import "./devices/devices.css";
import "./components/QuickPanel.css";
import { DeviceArt } from "./devices/DeviceArt";
import { deviceArtFor } from "./devices/deviceArtFor";
import { deviceLookFor } from "./devices/deviceLooks";
import { usbArtFor, usbDisplayName, isWiredAudio } from "./devices/usbArtFor";
import type { DeviceArtKey } from "./devices/art";
import type { BudsBattery } from "./devices/connectedDevices";
import {
  DEVICE_ALERT_RECOVERY_MS,
  enqueueDeviceAlert,
  shouldClearDeviceAlertOnModeChange,
  shouldPreserveModeOnHover,
  shouldScheduleOnScreenRecovery,
} from "./devices/deviceAlertState";
import { ConnectedDevicesPanel } from "./components/ConnectedDevicesPanel";
import { useConnectedDevices } from "./hooks/useConnectedDevices";
import { useRestState } from "./hooks/useRestState";
import { restingInterval } from "./restingInterval";

import { initTheme } from "./theme";
import { SurfaceShape } from "./components/SurfaceShape";
import { PrivacyAura } from "./components/PrivacyAura";
import { playAgentSound } from "./agentSounds";
import {
  AgentLeft,
  AgentPanel,
  agentSessionKey,
  resolveSelectedAgentSession,
  shouldAgentAutoOpen,
  shouldAutoCloseAgentPanel,
  shouldCollapseAgentPanelFromPeer,
  type AgentActivity,
  type AgentPanelCollapseEvent,
} from "./components/AgentStatus";
import { PlayIcon, PauseIcon, SkipBackIcon, SkipForwardIcon, VolumeLowIcon, VolumeHighIcon, VolumeLevelIcon, MusicNoteIcon } from "./icons";
import { CompactMediaPlayer } from "./CompactMediaPlayer";
import { artAccent } from "./music/palette";
import { LiveSyncedLyricsView } from "./components/SyncedLyricsView";
import { useLyrics } from "./hooks/useLyrics";
import { useWeather } from "./hooks/useWeather";
import { useSettingsSync } from "./hooks/useSettingsSync";
import { useTrailingThrottle } from "./hooks/useTrailingThrottle";
import { useCaldav } from "./hooks/useCaldav";
import { NotchCalendar } from "./components/NotchCalendar";
import { NotchClock, StopwatchReadout } from "./components/NotchClock";
import { ConnectionsView } from "./components/ConnectionsView";
import { NotchTour, TOUR_STEPS } from "./components/NotchTour";
import { useStopwatch } from "./hooks/useStopwatch";
import { dateLocale, useT } from "./i18n";
import { NotchShelf, useShelf } from "./components/NotchShelf";
import { NotchAiChat } from "./components/NotchAiChat";
import { getInitialAiSizeMode, prefetchAiStatus, type AiSizeMode } from "./ai/useAiChat";
import {
  parseCcLayout,
  parsePanelOrder,
  parseScrollDirection,
  panelScrollStep,
  readRememberedPanel,
  resolveCcLayout,
  resolveInitialHoverPanel,
  saveRememberedPanel,
  type CcKind,
  type PanelId,
  type ScrollDirection,
} from "./panelOrder";
import { NotchProgressBorder } from "./components/NotchProgressBorder";
import { computeWidgetsRowWidth, normalizeWidgetConfig, type WidgetConfig } from "./widgetConfig";
import {
  DEFAULT_DUAL_CLOCK_ZONE,
  dayShiftLabel,
  formatZoneTime,
  measureDualClock,
  measureMainClock,
  measureNotchDate,
  zoneDayShift,
  zoneDifferenceLabel,
  zoneOffsetLabel,
} from "./dualClock";
import {
  formatNotchDate,
  parseNotchDateFormat,
  parseNotchDatePosition,
  type NotchDateFormat,
  type NotchDatePosition,
} from "./notchDate";
import {
  Mic2,
  Cpu,
  MemoryStick,
  Activity,
  HardDrive,
  ArrowUpDown,
  Wifi,
  EthernetPort,
  WifiOff,
  ChevronLeft,
  MicOff,
} from "lucide-react";
import type {
  BatteryDetails,
  WifiStatus,
  MediaInfo,
  DeviceAlert,
  BluetoothConnection,
  UsbConnection,
} from "./notch/types";
import {
  WifiIcon,
  EthernetIcon,
  TrayIcon,
  BatteryIcon,
  GreenDownArrowIcon,
  BluetoothIcon,
  SettingsIcon,
  BrightnessIcon,
  MoonIcon,
  DockIcon,
  NotchIcon,
  BellIcon,
  ReloadIcon,
  BatterySaverIcon,
} from "./notch/icons";
import {
  getTimerChimeCtx,
  playTimerChime,
  batteryTooltip,
  deviceAlertStatus,
  DEVICE_ALERT_MS,
  DEVICE_ALERT_QUEUE,
  formatLocalClock,
  msUntilNextMinute,
} from "./notch/utils";
import { Visualizer } from "./notch/Visualizer";
import { TitleMarquee } from "./notch/TitleMarquee";
import { TimeDisplay } from "./notch/TimeDisplay";
import { DeviceBatteryRing, DeviceBudsBattery } from "./notch/DeviceAlerts";
import { UpdateActivity } from "./notch/UpdateActivity";
import {
  AI_PANEL_ENTER_TRANSITION,
  NOTCH_RECT_RESIZE_THROTTLE_MS,
  resolveNotchSizeTransition,
  shouldUseSmoothAiSpring,
  shouldUseSmoothMusicSpring,
} from "./notch/notchTransition";

export { Visualizer };

const PANEL_EXIT = { opacity: 0, transition: { duration: 0.09, ease: "easeOut" as const } };
const PANEL_ENTER_TRANSITION = { duration: 0.16, ease: "easeOut" as const, delay: 0.11 };

function App() {
  const t = useT();
  useEffect(() => {
    return initTheme({ backdrop: true });
  }, []);

  const [dualClock, setDualClock] = useState<{ main: string; dual: string; shift: number }>({
    main: "",
    dual: "",
    shift: 0,
  });
  const [isHovered, setIsHovered] = useState(false);
  const isHoveredRef = useRef(isHovered);
  isHoveredRef.current = isHovered;
  const [isReady, setIsReady] = useState(false);
  const [scale, setScale] = useState(() => parseFloat(localStorage.getItem("fern-scale") || "1.0"));
  const [timeFormat24h, setTimeFormat24h] = useState(() => localStorage.getItem("fern-time-format-24h") === "true");

  const rest = useRestState();
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [privacyState, setPrivacyState] = useState<{ mic_active: boolean; cam_active: boolean }>({ mic_active: false, cam_active: false });
  const [privacyAuraEnabled, setPrivacyAuraEnabled] = useState(() => {
    return localStorage.getItem("fern-privacy-aura-enabled") !== "false";
  });


  const [batteryLevel, setBatteryLevel] = useState(100);
  const [isCharging, setIsCharging] = useState(false);
  const [batterySecondsLeft, setBatterySecondsLeft] = useState<number | null>(null);
  const [batteryDetails, setBatteryDetails] = useState<BatteryDetails | null>(null);
  const [widgetTip, setWidgetTip] = useState<string | null>(null);
  const [hasBattery, setHasBattery] = useState(() => localStorage.getItem("fern-has-battery") !== "false");
  const [showPowerPulse, setShowPowerPulse] = useState(false);
  const [showLowBatteryPulse, setShowLowBatteryPulse] = useState(false);
  const [lowBatteryThreshold, setLowBatteryThreshold] = useState(() => parseInt(localStorage.getItem("fern-low-battery-threshold") || "20"));
  const prevChargingRef = useRef<boolean | null>(null);
  const powerPulseTimeoutRef = useRef<any>(null);
  const lowBatteryPulseShownRef = useRef<boolean>(false);
  const batteryLow = hasBattery && !isCharging && batteryLevel <= lowBatteryThreshold;

  const [eventPeek, setEventPeek] = useState(false);
  const eventPeekTimeoutRef = useRef<any>(null);
  const updatePulseTimerRef = useRef<any>(null);
  const triggerEventPeek = useCallback((duration = 3000) => {
    setEventPeek(true);
    if (eventPeekTimeoutRef.current) clearTimeout(eventPeekTimeoutRef.current);
    eventPeekTimeoutRef.current = setTimeout(() => setEventPeek(false), duration);
  }, []);

  const [notchMode, setNotchMode] = useState(() => {
    const raw = localStorage.getItem("fern-notch-mode") || "fixed";
    if (raw === "auto-hide") return "smart";
    return raw;
  });


  useEffect(() => {
    if (hasBattery && isReady && prevChargingRef.current !== null && prevChargingRef.current !== isCharging) {
      setShowPowerPulse(true);
      if (notchMode === 'peek') triggerEventPeek(4000);
      if (powerPulseTimeoutRef.current) clearTimeout(powerPulseTimeoutRef.current);
      powerPulseTimeoutRef.current = setTimeout(() => {
        setShowPowerPulse(false);
      }, 4000);
    }
    prevChargingRef.current = isCharging;
  }, [isCharging, isReady, notchMode, triggerEventPeek, hasBattery]);

  useEffect(() => {
    // Trigger pulse when dropping below threshold while discharging
    if (hasBattery && isReady && batteryLevel <= lowBatteryThreshold && !isCharging && !lowBatteryPulseShownRef.current) {
      setShowLowBatteryPulse(true);
      if (notchMode === 'peek') triggerEventPeek(5000);
      lowBatteryPulseShownRef.current = true;
      setTimeout(() => setShowLowBatteryPulse(false), 5000);
    }

    // Reset the "shown" state if battery is charged or threshold is lowered
    if (isCharging || batteryLevel > lowBatteryThreshold) {
      lowBatteryPulseShownRef.current = false;
    }
  }, [batteryLevel, isCharging, lowBatteryThreshold, isReady, notchMode, triggerEventPeek, hasBattery]);

  // Weather state (managed by useWeather hook)

  // Media state
  const [isPlaying, setIsPlaying] = useState(false);
  const [mediaInfo, setMediaInfo] = useState<MediaInfo>({
    title: "",
    artist: "",
    is_playing: false,
    has_media: false
  });
  const [albumArtUrl, setAlbumArtUrl] = useState<string | null>(null);
  const [albumArtKey, setAlbumArtKey] = useState(0);
  const [musicAccent, setMusicAccent] = useState("");
  const musicAccentCache = useRef(new Map<string, string>());
  const [volume, setVolume] = useState(0.5);
  const [isMuted, setIsMuted] = useState(false);
  // Sliders show 0 while muted, like the overlay.
  const displayVolume = isMuted ? 0 : volume;
  // null until the first fetch so the pill doesn't flash a wrong default.
  const [wifiStatus, setWifiStatus] = useState<WifiStatus | null>(null);
  const wifiEnabled = wifiStatus?.enabled ?? false;
  const wifiConnected = wifiStatus?.connected ?? false;
  const [bluetoothEnabled, setBluetoothEnabled] = useState(true);
  const [settingsLegacyMode, setSettingsLegacyMode] = useState(() => localStorage.getItem("fern-legacy-mode") === "true");
  const [ccView, setCcView] = useState<'main' | 'wifi' | 'bluetooth' | 'audio' | 'devices'>('main');
  const [connectionsHeight, setConnectionsHeight] = useState(220);
  const [calendarHeight, setCalendarHeight] = useState(292);
  const showConnections = !settingsLegacyMode && ccView !== 'main';
  const showConnectionsRef = useRef(showConnections);
  showConnectionsRef.current = showConnections;
  const [lanStatus, setLanStatus] = useState<{ present: boolean; connected: boolean; name: string } | null>(null);
  const showLan = !settingsLegacyMode && !!lanStatus?.connected && !(wifiStatus?.enabled && wifiStatus.connected);
  const [batterySaverEnabled, setBatterySaverEnabled] = useState(false);
  const [currentBrightness, setCurrentBrightness] = useState(50);

  // System metrics for status widgets
  const [cpuUsage, setCpuUsage] = useState(0);
  const [ramUsage, setRamUsage] = useState(0);
  const [diskSpace, setDiskSpace] = useState(0);
  const [netUpSpeed, setNetUpSpeed] = useState(0);
  const [netDownSpeed, setNetDownSpeed] = useState(0);
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [netWidgetMode, setNetWidgetMode] = useState<"speed" | "status">(() => localStorage.getItem("fern-net-widget-mode") === "status" ? "status" : "speed");
  const [statusWidgets, setStatusWidgets] = useState<WidgetConfig>({ left: ["weather"], right: ["battery"] });

  const [windowLabel, setWindowLabel] = useState<string>("");
  useEffect(() => {
    setWindowLabel(getCurrentWebviewWindow().label);
  }, []);
  const isNotchWindow = windowLabel === 'main' || windowLabel.startsWith('main-');

  // Update state
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [showUpdateIndicator, setShowUpdateIndicator] = useState(() => localStorage.getItem("fern-show-update-indicator") !== "false");
  const [showUpdatePulse, setShowUpdatePulse] = useState(false);

  useEffect(() => {
    if (windowLabel !== 'main') return;

    let unlisten: (() => void) | undefined;
    let disposed = false;

    listen<UpdateCheckResult>("update-available", (event) => {
      setUpdateAvailable(event.payload.available);
      if (!event.payload.available) {
        setShowUpdatePulse(false);
        if (updatePulseTimerRef.current) clearTimeout(updatePulseTimerRef.current);
        return;
      }
      setShowUpdatePulse(true);
      if (notchMode === 'peek') triggerEventPeek(6000);
      if (updatePulseTimerRef.current) clearTimeout(updatePulseTimerRef.current);
      updatePulseTimerRef.current = setTimeout(() => {
        setShowUpdatePulse(false);
      }, 6000);
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });

    invoke<UpdateCheckResult>("get_update_state")
      .then((state) => setUpdateAvailable(state.available))
      .catch((e) => console.error("Failed to read update state:", e));

    return () => {
      disposed = true;
      unlisten?.();
      if (updatePulseTimerRef.current) clearTimeout(updatePulseTimerRef.current);
    };
  }, [windowLabel, notchMode, triggerEventPeek]);

  const [isVisible, setIsVisible] = useState(true);
  const [isImpacted, setIsImpacted] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [startupAnimating, setStartupAnimating] = useState(false);

  const [dockMode, setDockMode] = useState(() => {
    const raw = localStorage.getItem("fern-dock-mode") || "smart";
    if (raw === "auto-hide") return "smart";
    return raw;
  });
  const [dndActive, setDndActive] = useState(false);
  const [dockEnabled, setDockEnabled] = useState(() => localStorage.getItem("fern-dock-enabled") !== "false");
  const [notchEnabled, setNotchEnabled] = useState(() => localStorage.getItem("fern-notch-enabled") !== "false");
  const [notchFloatGap, setNotchFloatGap] = useState(() => Number(localStorage.getItem("fern-notch-float-gap")) || 0);
  const [openOnClick, setOpenOnClick] = useState(() => localStorage.getItem("fern-notch-open") === "click");
  const [notchOffset, setNotchOffset] = useState(() => {
    const n = Number(localStorage.getItem("fern-notch-offset"));
    return Number.isFinite(n) ? n : 0;
  });
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const keyboardCloseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cycleNotchRef = useRef<() => void>(() => {});
  const collapseNotchRef = useRef<() => void>(() => {});
  const shelfHoldsOpenRef = useRef<() => boolean>(() => false);
  const [isNotchHovered, setIsNotchHovered] = useState(false);
  const [agentSessions, setAgentSessions] = useState<AgentActivity[]>([]);
  const [selectedAgentSessionId, setSelectedAgentSessionId] = useState<string | null>(null);
  const [userPickedAgentSession, setUserPickedAgentSession] = useState(false);
  const agentActivity = useMemo(
    () => resolveSelectedAgentSession(agentSessions, selectedAgentSessionId),
    [agentSessions, selectedAgentSessionId],
  );
  const agentActivityRef = useRef<AgentActivity | null>(null);
  agentActivityRef.current = agentActivity;
  const lastAgentSoundKeysRef = useRef<Map<string, string>>(new Map());
  const [settingsAgentMascot, setSettingsAgentMascot] = useState(() => localStorage.getItem("fern-agent-mascot") !== "false");
  const [settingsAgentKeepVisible, setSettingsAgentKeepVisible] = useState(() => localStorage.getItem("fern-agent-keep-visible") === "true");
  const [agentPicks, setAgentPicks] = useState<{ id: number; choices: number[] }>({ id: 0, choices: [] });
  const [agentPanelHeight, setAgentPanelHeight] = useState<number | null>(null);
  const windowLabelRef = useRef("");
  windowLabelRef.current = windowLabel;

  const [isEdgeHovered, setIsEdgeHovered] = useState(false);
  const [isOverlapped, setIsOverlapped] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [interactionState, setInteractionState] = useState<'active' | 'grace' | 'none'>('none');
  const fernRef = useRef<HTMLDivElement>(null);
  const dockEnabledInitial = useRef(true);
  const dockModeInitial = useRef(true);
  const notchModeInitial = useRef(true);

  const [fernMode, setFernMode] = useState<'music' | 'calendar' | 'command-center' | 'status' | 'shelf' | 'ai' | 'device' | 'devices' | 'agent'>('status');
  const [tourActive, setTourActive] = useState(false);
  const [tourStep, setTourStep] = useState(0);
  const [deviceAlert, setDeviceAlert] = useState<DeviceAlert | null>(null);
  const [budsById, setBudsById] = useState<Record<string, BudsBattery>>({});
  const [deviceAlertOnScreen, setDeviceAlertOnScreen] = useState(false);
  const deviceAlertRef = useRef<DeviceAlert | null>(null);
  deviceAlertRef.current = deviceAlert;
  const deviceAlertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deviceAlertQueueRef = useRef<Omit<DeviceAlert, "runId">[]>([]);
  const presentDeviceAlertRef = useRef<(alert: Omit<DeviceAlert, "runId">) => void>(() => {});
  const connectedDevices = useConnectedDevices(windowLabel === "main");

  const isAnyInteraction = isHovered || isNotchHovered || isEdgeHovered;
  const anyAgentNeedsYou = isNotchWindow && agentSessions.some((s) => shouldAgentAutoOpen(s));
  const agentHoldsNotchVisible = isNotchWindow && agentSessions.length > 0 && (
    settingsAgentKeepVisible || anyAgentNeedsYou
  );
  const isHidden = !isVisible ||
    (notchMode !== 'fixed' && isFullscreen) ||
    (!startupAnimating && !tourActive && !deviceAlertOnScreen && !agentHoldsNotchVisible && (
      (notchMode === 'smart' && isOverlapped && interactionState === 'none') ||
      (notchMode === 'peek' && interactionState === 'none' && !eventPeek)
    ));

  useEffect(() => {
    if (isAnyInteraction) {
      setInteractionState('active');
    } else if (interactionState !== 'none') {
      setInteractionState('grace');
      const timer = setTimeout(() => setInteractionState('none'), 800);
      return () => clearTimeout(timer);
    }
  }, [isAnyInteraction]);

  useEffect(() => {
    if (!notchEnabled) {
      setIsHovered(false);
      setIsNotchHovered(false);
    }
  }, [notchEnabled]);

  useEffect(() => {
    if (isNotchWindow) {
      invoke('set_notch_hovered', { hovered: notchEnabled && isNotchHovered }).catch(() => { });
    }
  }, [isNotchHovered, notchEnabled, isNotchWindow]);

  // Tell the backend when the notch is hidden (smart/peek) or disabled so it stays click-through.
  useEffect(() => {
    if (isNotchWindow) {
      invoke('set_notch_hidden', { hidden: !isVisible || isHidden || !notchEnabled }).catch(() => { });
    }
  }, [isVisible, isHidden, notchEnabled, isNotchWindow]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => () => {
    clearTimeout(keyboardCloseTimer.current);
  }, []);

  useEffect(() => {
    if (!windowLabel) return;

    // Only animate the main top-bar
    if (windowLabel !== 'main') {
      setIsReady(true);
      setIsImpacted(true);
      setIsExpanded(true);
      return;
    }

    const proceedWithStartup = () => {
      const checkVisibility = async () => {
        try {
          const win = getCurrentWebviewWindow();
          const visible = await win.isVisible();
          if (visible) {
            setStartupAnimating(true);
            setIsReady(true);
            setTimeout(() => {
              setIsImpacted(true);
              setIsExpanded(true);
            }, 240);
            setTimeout(() => setStartupAnimating(false), 1500);
            return true;
          }
        } catch (e) { }
        return false;
      };

      const interval = setInterval(async () => {
        if (await checkVisibility()) clearInterval(interval);
      }, 100);

      checkVisibility();
      return interval;
    };

    const DOCK_SYNC_DELAY_MS = 400;
    const waitForSplash = () => {
      let started = false;
      let interval: any;
      let syncTimer: any;
      const begin = () => {
        if (started) return;
        started = true;
        syncTimer = setTimeout(() => { interval = proceedWithStartup(); }, DOCK_SYNC_DELAY_MS);
      };
      const unlistenSplash = listen("splash-done", () => {
        begin();
        unlistenSplash.then(fn => fn());
      });
      const safetyTimer = setTimeout(() => {
        begin();
        unlistenSplash.then(fn => fn());
      }, 6000);
      return () => {
        clearTimeout(safetyTimer);
        clearTimeout(syncTimer);
        if (interval) clearInterval(interval);
        unlistenSplash.then(fn => fn());
      };
    };

    return waitForSplash();
  }, [windowLabel]);

  // Settings state
  const [settingsWeatherEnabled, setSettingsWeatherEnabled] = useState(() => localStorage.getItem("fern-weather-enabled") !== "false");
  const [settingsCalendarEnabled, setSettingsCalendarEnabled] = useState(() => localStorage.getItem("fern-calendar-enabled") !== "false");
  const [settingsTimerEnabled, setSettingsTimerEnabled] = useState(
    () => (localStorage.getItem("fern-timer-enabled") ?? localStorage.getItem("fern-calendar-enabled")) !== "false",
  );
  const [settingsTimerSoundEnabled, setSettingsTimerSoundEnabled] = useState(
    () => localStorage.getItem("fern-timer-sound-enabled") !== "false",
  );
  const [settingsTimerProgressEnabled, setSettingsTimerProgressEnabled] = useState(
    () => localStorage.getItem("fern-notch-timer-progress") !== "false",
  );
  const [settingsStopwatchEnabled, setSettingsStopwatchEnabled] = useState(
    () => (localStorage.getItem("fern-stopwatch-enabled") ?? localStorage.getItem("fern-calendar-enabled")) !== "false",
  );
  const showClockColumn = settingsTimerEnabled || settingsStopwatchEnabled;
  const [settingsDualClockEnabled, setSettingsDualClockEnabled] = useState(() => localStorage.getItem("fern-dual-clock-enabled") === "true");
  const [dualClockZone, setDualClockZone] = useState(() => localStorage.getItem("fern-dual-clock-zone") || DEFAULT_DUAL_CLOCK_ZONE);
  const [dualClockLabel, setDualClockLabel] = useState(() => localStorage.getItem("fern-dual-clock-label") || DEFAULT_DUAL_CLOCK_ZONE);
  const [settingsDateEnabled, setSettingsDateEnabled] = useState(() => localStorage.getItem("fern-notch-date-enabled") === "true");
  const [dateFormat, setDateFormat] = useState<NotchDateFormat>(() => parseNotchDateFormat(localStorage.getItem("fern-notch-date-format")));
  const [datePosition, setDatePosition] = useState<NotchDatePosition>(() => parseNotchDatePosition(localStorage.getItem("fern-notch-date-position")));
  const [dateText, setDateText] = useState("");
  const productivityEnabled = settingsCalendarEnabled || showClockColumn;
  const [settingsMusicModeEnabled, setSettingsMusicModeEnabled] = useState(() => localStorage.getItem("fern-music-mode-enabled") !== "false");
  const [settingsMusicCompactNotch, setSettingsMusicCompactNotch] = useState(() => localStorage.getItem("fern-music-compact-notch") !== "false");

  presentDeviceAlertRef.current = (alert) => {
    const duration = alert.connected ? DEVICE_ALERT_MS.connected : DEVICE_ALERT_MS.disconnected;
    setDeviceAlert({ ...alert, runId: Date.now() });
    setDeviceAlertOnScreen(true);
    setFernMode("device");
    if (notchMode === "peek") triggerEventPeek(duration);
    if (deviceAlertTimerRef.current) clearTimeout(deviceAlertTimerRef.current);
    deviceAlertTimerRef.current = setTimeout(() => {
      deviceAlertTimerRef.current = null;
      const next = deviceAlertQueueRef.current.shift();
      if (next && !isHoveredRef.current) presentDeviceAlertRef.current(next);
      else {
        deviceAlertQueueRef.current = [];
        setDeviceAlert(null);
      }
    }, duration);
  };

  const showDeviceAlert = useCallback((alert: Omit<DeviceAlert, "runId">) => {
    if (tourActiveRef.current || fernModeRef.current === "shelf") return;
    const outcome = enqueueDeviceAlert(
      deviceAlertRef.current,
      deviceAlertQueueRef.current,
      alert,
      DEVICE_ALERT_QUEUE,
    );
    deviceAlertQueueRef.current = outcome.queue;
    if (outcome.action === "queue") return;
    presentDeviceAlertRef.current(alert);
  }, []);

  useEffect(() => () => {
    if (deviceAlertTimerRef.current) clearTimeout(deviceAlertTimerRef.current);
  }, []);

  useEffect(() => {
    if (fernMode === "device" && !deviceAlert) {
      setFernMode(isHovered ? (mediaInfo.has_media && isPlaying ? "music" : "status") : (mediaInfo.has_media && isPlaying && settingsMusicCompactNotch ? "music" : "status"));
    }
  }, [fernMode, deviceAlert, isHovered, mediaInfo.has_media, isPlaying, settingsMusicCompactNotch]);

  useEffect(() => {
    if (shouldClearDeviceAlertOnModeChange(fernMode, deviceAlert !== null)) {
      if (deviceAlertTimerRef.current) {
        clearTimeout(deviceAlertTimerRef.current);
        deviceAlertTimerRef.current = null;
      }
      deviceAlertQueueRef.current = [];
      setDeviceAlert(null);
    }
  }, [fernMode, deviceAlert]);

  useEffect(() => {
    if (!shouldScheduleOnScreenRecovery(deviceAlertOnScreen, fernMode, deviceAlert !== null)) return;
    const timer = setTimeout(() => {
      setDeviceAlertOnScreen(false);
    }, DEVICE_ALERT_RECOVERY_MS);
    return () => clearTimeout(timer);
  }, [deviceAlertOnScreen, fernMode, deviceAlert]);

  useEffect(() => {
    if (windowLabel !== "main") return;
    const unlistenConnection = listen<BluetoothConnection>("bluetooth-connection", ({ payload }) => {
      showDeviceAlert({
        id: payload.id,
        art: deviceLookFor(payload.name) ?? deviceArtFor(payload),
        name: payload.name,
        connected: payload.connected,
        battery: payload.battery,
      });
      if (!payload.connected) {
        setBudsById((all) => {
          if (!(payload.id in all)) return all;
          const { [payload.id]: _gone, ...rest } = all;
          return rest;
        });
      }
    });

    const unlistenBattery = listen<{ id: string; battery: number }>("bluetooth-battery", ({ payload }) => {
      setDeviceAlert((alert) =>
        alert && alert.id === payload.id && alert.connected ? { ...alert, battery: payload.battery } : alert
      );
    });

    const unlistenBuds = listen<BudsBattery & { id: string }>("bluetooth-buds", ({ payload }) => {
      const { id, ...buds } = payload;
      setDeviceAlert((alert) => (alert && alert.id === id && alert.connected ? { ...alert, buds } : alert));
      setBudsById((all) => ({ ...all, [id]: buds }));
    });

    const showWired = ({ payload }: { payload: UsbConnection }) => {
      const name = usbDisplayName(payload);
      showDeviceAlert({
        id: payload.id,
        art: (isWiredAudio(payload.class) ? deviceLookFor(name) : null) ?? usbArtFor(payload),
        name,
        connected: payload.connected,
        battery: null,
        usb: true,
      });
    };

    const unlistenUsb = listen<UsbConnection>("usb-connection", showWired);
    const unlistenJack = listen<UsbConnection>("wired-audio-connection", showWired);

    const w = window as any;
    w.__fernDeviceAlert = (art: DeviceArtKey, name: string, connected = true, battery: number | null = 80) => {
      showDeviceAlert({ id: "test-device", art, name, connected, battery });
    };
    w.__fernUsb = (cls: string, name: string, connected = true) => {
      showWired({ payload: { id: "test-usb", class: cls, name, connected } });
    };
    w.__fernBuds = (id: string, left: [number, boolean] | null, right: [number, boolean] | null, c: [number, boolean] | null) => {
      const part = (p: [number, boolean] | null) => (p ? { level: p[0], charging: p[1] } : null);
      const buds: BudsBattery & { id: string } = {
        id,
        left: part(left),
        right: part(right),
        case: part(c),
      };
      setDeviceAlert((alert) => (alert && alert.id === id ? { ...alert, buds } : alert));
      setBudsById((all) => ({ ...all, [id]: buds }));
    };

    return () => {
      unlistenConnection.then((f) => f());
      unlistenBattery.then((f) => f());
      unlistenUsb.then((f) => f());
      unlistenJack.then((f) => f());
      unlistenBuds.then((f) => f());
    };
  }, [windowLabel, showDeviceAlert]);

  const [settingsScrollVolume, setSettingsScrollVolume] = useState(() => localStorage.getItem("fern-notch-scroll-volume") === "true");
  const [settingsScrollDirection, setSettingsScrollDirection] = useState<ScrollDirection>(() =>
    parseScrollDirection(localStorage.getItem("fern-notch-scroll-direction"))
  );
  const [settingsShelfPersist, setSettingsShelfPersist] = useState(() => localStorage.getItem("fern-shelf-persist") === "true");
  const [settingsShelfKeepOpen, setSettingsShelfKeepOpen] = useState(() => localStorage.getItem("fern-shelf-keep-open") === "true");
  const [settingsRememberMode, setSettingsRememberMode] = useState(() => localStorage.getItem("fern-notch-remember-mode") === "true");
  const [panelControlCenter, setPanelControlCenter] = useState(() => localStorage.getItem("fern-panel-control-center-enabled") !== "false");
  const [panelShelf, setPanelShelf] = useState(() => localStorage.getItem("fern-panel-shelf-enabled") !== "false");
  const [panelAi, setPanelAi] = useState(() => localStorage.getItem("fern-panel-ai-enabled") !== "false");
  const panelAiRef = useRef(panelAi);
  panelAiRef.current = panelAi;
  const aiInputFocusedRef = useRef(false);
  const aiBusyRef = useRef(false);
  const [aiSizeMode, setAiSizeMode] = useState<AiSizeMode>('compact');
  const [aiFocusToken, setAiFocusToken] = useState(0);

  useEffect(() => {
    if (!isReady || !isNotchWindow || !panelAi) return;
    const timer = setTimeout(() => {
      void prefetchAiStatus();
    }, 1500);
    return () => clearTimeout(timer);
  }, [isReady, isNotchWindow, panelAi]);
  const [panelStatus, setPanelStatus] = useState(() => localStorage.getItem("fern-panel-status-enabled") !== "false");
  const [panelOrder, setPanelOrder] = useState(() => parsePanelOrder(localStorage.getItem("fern-panel-order")));
  const [ccLayout, setCcLayout] = useState(() => parseCcLayout(localStorage.getItem("fern-cc-layout")));
  const ccResolved = resolveCcLayout(ccLayout);
  const ccStyle = (kind: CcKind, id: string) => {
    const index = ccResolved[kind].indexOf(id);
    return index < 0 ? { display: 'none' as const } : { order: index };
  };
  const rememberedModeRef = useRef<PanelId | null>(null);
  const [settingsVisualizerEnabled, setSettingsVisualizerEnabled] = useState(() => localStorage.getItem("fern-visualizer-enabled") !== "false");
  const [settingsAlbumArtEnabled, setSettingsAlbumArtEnabled] = useState(() => localStorage.getItem("fern-media-album-art-enabled") !== "false");
  const [settingsAmbienceEnabled, setSettingsAmbienceEnabled] = useState(() => localStorage.getItem("fern-media-ambience-enabled") !== "false");
  const [settingsArtworkTheme, setSettingsArtworkTheme] = useState(() => localStorage.getItem("fern-media-artwork-theme") !== "false");
  const [settingsCompactGlowEnabled, setSettingsCompactGlowEnabled] = useState(() => localStorage.getItem("fern-media-compact-glow-enabled") !== "false");
  const [settingsCornersEnabled, setSettingsCornersEnabled] = useState(() => localStorage.getItem("fern-corners-enabled") === "true");
  const [mediaLayout, setMediaLayout] = useState<'classic' | 'compact'>(() => (localStorage.getItem("fern-media-layout") as 'classic' | 'compact') || 'compact');
  const [compactVolumeExpanded, setCompactVolumeExpanded] = useState(false);
  const [settingsLyricsEnabled, setSettingsLyricsEnabled] = useState(() => localStorage.getItem("fern-lyrics-enabled") !== "false");
  const [settingsLyricsSeekEnabled, setSettingsLyricsSeekEnabled] = useState(() => localStorage.getItem("fern-lyrics-seek-enabled") !== "false");
  const [isLyricsOpen, setIsLyricsOpen] = useState(() => localStorage.getItem("fern-notch-lyrics-open") === "true");

  // Weather hook
  const { temperature, weatherCondition, weatherIcon: WeatherIcon, cityName, tempUnit } = useWeather(settingsWeatherEnabled);

  // Lyrics and live playback timing hooks (shared across compact and classic layouts)
  const { lyrics, lyricsLoading } = useLyrics(
    mediaInfo.title,
    mediaInfo.artist,
    mediaInfo.duration_ms,
    isLyricsOpen && mediaInfo.has_media && settingsMusicModeEnabled && fernMode === 'music',
    settingsLyricsEnabled
  );

  const refreshNotchMode = () => {
    invoke<string>('get_notch_mode_for_window').then(setNotchMode).catch(() => {});
  };

  const refreshDockMode = () => {
    invoke<string>('get_dock_mode_for_window').then(setDockMode).catch(() => {});
  };

  useEffect(() => {
    const unlisten = listen("monitors-changed", () => { refreshNotchMode(); refreshDockMode(); });
    return () => { unlisten.then(f => f()); };
  }, []);

  useEffect(() => {
    if (!windowLabel) return;
    let disposed = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let unlistenDock: Promise<() => void> | null = null;
    const schedule = (fn: () => void, ms: number) => {
      if (disposed) return;
      const id = setTimeout(() => {
        if (!disposed) fn();
      }, ms);
      timers.push(id);
    };

    invoke("load_settings").then((settings: any) => {
      if (disposed) return;
      const getVal = (key: string, fallback: string | null = null) => {
        const val = settings[key];
        if (val !== undefined && val !== null) return String(val);
        const local = localStorage.getItem(key);
        if (local !== null) return local;
        return fallback;
      };

      setSettingsWeatherEnabled(getVal("fern-weather-enabled", "true") !== "false");
      setSettingsCalendarEnabled(getVal("fern-calendar-enabled", "true") !== "false");
      setSettingsTimerEnabled((getVal("fern-timer-enabled") ?? getVal("fern-calendar-enabled", "true")) !== "false");
      setSettingsTimerSoundEnabled(getVal("fern-timer-sound-enabled", "true") !== "false");
      setSettingsStopwatchEnabled((getVal("fern-stopwatch-enabled") ?? getVal("fern-calendar-enabled", "true")) !== "false");
      setSettingsDualClockEnabled(getVal("fern-dual-clock-enabled", "false") === "true");
      setDualClockZone(getVal("fern-dual-clock-zone") || DEFAULT_DUAL_CLOCK_ZONE);
      setDualClockLabel(getVal("fern-dual-clock-label") || DEFAULT_DUAL_CLOCK_ZONE);
      setSettingsDateEnabled(getVal("fern-notch-date-enabled", "false") === "true");
      setDateFormat(parseNotchDateFormat(getVal("fern-notch-date-format")));
      setDatePosition(parseNotchDatePosition(getVal("fern-notch-date-position")));
      setSettingsMusicModeEnabled(getVal("fern-music-mode-enabled", "true") !== "false");
      setSettingsMusicCompactNotch(getVal("fern-music-compact-notch", "true") !== "false");
      const viz = getVal("fern-media-visualizer-enabled") ?? getVal("fern-visualizer-enabled", "true");
      setSettingsVisualizerEnabled(viz !== "false");
      setSettingsAlbumArtEnabled(getVal("fern-media-album-art-enabled", "true") !== "false");
      setSettingsAmbienceEnabled(getVal("fern-media-ambience-enabled", "true") !== "false");
      setSettingsArtworkTheme(getVal("fern-media-artwork-theme", "true") !== "false");
      setSettingsCompactGlowEnabled(getVal("fern-media-compact-glow-enabled", "true") !== "false");
      setSettingsCornersEnabled(getVal("fern-corners-enabled", "false") === "true");
      setNotchEnabled(getVal("fern-notch-enabled", "true") !== "false");
      setNotchFloatGap(Number(getVal("fern-notch-float-gap", "0")) || 0);
      const notchOpen = getVal("fern-notch-open", "hover") || "hover";
      localStorage.setItem("fern-notch-open", notchOpen);
      setOpenOnClick(notchOpen === "click");
      const rawOffset = Number(getVal("fern-notch-offset", "0"));
      const nextOffset = Number.isFinite(rawOffset) ? rawOffset : 0;
      localStorage.setItem("fern-notch-offset", String(nextOffset));
      setNotchOffset(nextOffset);
      setTimeFormat24h(getVal("fern-time-format-24h") === "true");
      setSettingsLegacyMode(getVal("fern-legacy-mode") === "true");
      setSettingsAgentMascot(getVal("fern-agent-mascot", "true") !== "false");
      setSettingsAgentKeepVisible(getVal("fern-agent-keep-visible", "false") === "true");
      const scrollVolume = getVal("fern-notch-scroll-volume") === "true";
      localStorage.setItem("fern-notch-scroll-volume", String(scrollVolume));
      setSettingsScrollVolume(scrollVolume);
      const scrollDir = parseScrollDirection(getVal("fern-notch-scroll-direction"));
      localStorage.setItem("fern-notch-scroll-direction", scrollDir);
      setSettingsScrollDirection(scrollDir);

      const thresholdStr = getVal("fern-low-battery-threshold", "20");
      if (thresholdStr) setLowBatteryThreshold(parseInt(thresholdStr as string));

      refreshNotchMode();
      refreshDockMode();

      if (windowLabel === 'main') {
        const firstRun = localStorage.getItem("fern-first-run") === null;
        if (firstRun) {
          invoke<boolean>("get_autostart").then(enabled => {
            if (!enabled) invoke("set_autostart", { enabled: true }).catch(() => { });
          }).catch(() => { });
          localStorage.setItem("fern-first-run", "done");
        }
        const rawDockMode = getVal("fern-dock-mode", "smart") as string;
        const dockMode = rawDockMode === "auto-hide" ? "smart" : rawDockMode;
        const syncWindows = async () => {
          const dockEnabled = getVal("fern-dock-enabled", "true") === "true";
          const resolvedNotchMode = await invoke<string>('get_notch_mode_for_window').catch(() => "fixed");
          await Promise.all([
            dockEnabled ? invoke("init_dock", { mode: dockMode }) : Promise.resolve(),
            invoke("change_notch_mode", { mode: resolvedNotchMode }),
          ]);
          await invoke("sync_appbar");
        };

        const dockEnabled = getVal("fern-dock-enabled", "true") === "true";
        const runDockInit = () => {
          // 1. Snappy initial sync
          schedule(syncWindows, 400);
          // 2. Safety-net dock retry
          if (dockEnabled) {
            schedule(() => invoke("init_dock", { mode: dockMode }).catch(() => {}), 1500);
          }
          // 3. Layout corrections
          schedule(() => invoke("sync_appbar"), 1000);
          schedule(() => invoke("sync_appbar"), 2500);
          schedule(() => invoke("sync_appbar"), 5000);
        };

        const runDockInitAfterSplash = () => {
          let dockStarted = false;
          unlistenDock = listen("splash-done", () => {
            if (dockStarted || disposed) return;
            dockStarted = true;
            runDockInit();
            unlistenDock?.then(fn => fn());
            unlistenDock = null;
          });
          schedule(() => {
            if (dockStarted || disposed) return;
            dockStarted = true;
            runDockInit();
            unlistenDock?.then(fn => fn());
            unlistenDock = null;
          }, 6000);
        };

        runDockInitAfterSplash();
      }

      const scaleVal = getVal("fern-scale");
      if (scaleVal !== null) setScale(parseFloat(scaleVal));

      const widgetsVal = getVal("fern-status-widgets");
      if (widgetsVal) {
        try {
          const parsed = JSON.parse(widgetsVal);
          if (parsed && Array.isArray(parsed.left) && Array.isArray(parsed.right)) {
            setStatusWidgets(normalizeWidgetConfig(parsed));
          }
        } catch {}
      }
    }).catch(console.error);

    return () => {
      disposed = true;
      timers.forEach(clearTimeout);
      unlistenDock?.then(fn => fn());
    };
  }, [windowLabel]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // Disable context menu globally
    const preventContext = (e: MouseEvent) => e.preventDefault();
    document.addEventListener('contextmenu', preventContext);

    const unlistenHotkey = listen("notch-hotkey-toggle", () => {
      setIsVisible((prev) => !prev);
    });

    const unlistenCycleHotkey = listen("notch-hotkey-cycle", () => {
      if (windowLabel !== 'main') return;
      cycleNotchRef.current();
    });

    const unlistenAiHotkey = listen("ai-hotkey-open", () => {
      if (!isNotchWindow || !panelAiRef.current) return;
      clearTimeout(keyboardCloseTimer.current);
      setIsVisible(true);
      setIsHovered(true);
      setAiSizeMode(getInitialAiSizeMode());
      setFernMode('ai');
      setAiFocusToken((n) => n + 1);
      invoke("set_window_keyboard_focus", { enabled: true }).catch(() => {});
    });

    const unlistenVisibility = listen<boolean>("visibility-change", (event) => {
      setIsVisible(event.payload);
    });

    // Only this notch's events, the other monitor's notch shouldn't react.
    const thisWindow = getCurrentWebviewWindow();

    const unlistenNotchOverlap = thisWindow.listen<boolean>("notch-overlap", (event) => {
      setIsOverlapped(event.payload);
    });

    const unlistenNotchEdgeHover = thisWindow.listen<boolean>("notch-edge-hover", (event) => {
      setIsEdgeHovered(event.payload);
    });

    // A click-through window gets no mouse events, so its mouseleave never comes. The backend says so instead.
    const unlistenNotchCursorLeft = thisWindow.listen("notch-cursor-left", () => {
      setIsNotchHovered(false);
      if (!tourActiveRef.current && fernModeRef.current !== 'ai') {
        setIsHovered(false);
      }
    });

    const unlistenNotchFullscreen = thisWindow.listen<boolean>("notch-fullscreen", (event) => {
      setIsFullscreen(event.payload);
      if (event.payload) {
        setIsEdgeHovered(false);
        setIsNotchHovered(false);
        setIsHovered(false);
      }
    });

    const unlistenSettingsReset = listen("settings-reset", () => {
      localStorage.clear();
      window.location.reload();
    });

    invoke<boolean>("get_microphone_mute")
      .then(setIsMicMuted)
      .catch(() => {});

    invoke<{ mic_active: boolean; cam_active: boolean }>("get_privacy_status")
      .then(setPrivacyState)
      .catch(() => {});

    const unlistenMute = listen<{ is_muted: boolean }>("mic-mute-changed", (event) => {
      setIsMicMuted(event.payload.is_muted);
    });

    const unlistenPrivacy = listen<{ mic_active: boolean; cam_active: boolean }>("privacy-status-changed", (event) => {
      setPrivacyState(event.payload);
    });

    const unlistenAuraSetting = listen<{ enabled: boolean }>("privacy-aura-setting-changed", (event) => {
      setPrivacyAuraEnabled(event.payload.enabled);
    });

    return () => {
      unlistenVisibility.then(f => f());
      unlistenHotkey.then(f => f());
      unlistenCycleHotkey.then(f => f());
      unlistenAiHotkey.then(f => f());
      unlistenNotchOverlap.then(f => f());
      unlistenNotchEdgeHover.then(f => f());
      unlistenNotchCursorLeft.then(f => f());
      unlistenNotchFullscreen.then(f => f());
      unlistenSettingsReset.then(f => f());
      unlistenMute.then(f => f());
      unlistenPrivacy.then(f => f());
      unlistenAuraSetting.then(f => f());
      document.removeEventListener('contextmenu', preventContext);
    };
  }, [windowLabel]);

  // Settings sync — consolidated dispatch for all settings events
  useSettingsSync(
    {
      "fern-net-widget-mode": (value) => setNetWidgetMode(value === "status" ? "status" : "speed"),
      "fern-weather-enabled": setSettingsWeatherEnabled,
      "fern-calendar-enabled": setSettingsCalendarEnabled,
      "fern-timer-enabled": setSettingsTimerEnabled,
      "fern-timer-sound-enabled": setSettingsTimerSoundEnabled,
      "fern-notch-timer-progress": setSettingsTimerProgressEnabled,
      "fern-stopwatch-enabled": setSettingsStopwatchEnabled,
      "fern-dual-clock-enabled": setSettingsDualClockEnabled,
      "fern-dual-clock-zone": (value) => setDualClockZone(String(value)),
      "fern-dual-clock-label": (value) => setDualClockLabel(String(value)),
      "fern-notch-date-enabled": (value) => setSettingsDateEnabled(value === true || value === "true"),
      "fern-notch-date-format": (value) => setDateFormat(parseNotchDateFormat(value)),
      "fern-notch-date-position": (value) => setDatePosition(parseNotchDatePosition(value)),
      "fern-music-mode-enabled": setSettingsMusicModeEnabled,
      "fern-music-compact-notch": setSettingsMusicCompactNotch,
      "fern-notch-scroll-volume": setSettingsScrollVolume,
      "fern-notch-scroll-direction": (v) => setSettingsScrollDirection(parseScrollDirection(v === null ? null : String(v))),
      "fern-shelf-persist": setSettingsShelfPersist,
      "fern-shelf-keep-open": setSettingsShelfKeepOpen,
      "fern-notch-remember-mode": setSettingsRememberMode,
      "fern-panel-control-center-enabled": (v) => setPanelControlCenter(v !== false && v !== "false"),
      "fern-panel-shelf-enabled": (v) => setPanelShelf(v !== false && v !== "false"),
      "fern-panel-ai-enabled": (v) => setPanelAi(v !== false && v !== "false"),
      "fern-panel-status-enabled": (v) => setPanelStatus(v !== false && v !== "false"),
      "fern-panel-order": (v) => setPanelOrder(parsePanelOrder(v === null ? null : String(v))),
      "fern-cc-layout": (v) => setCcLayout(parseCcLayout(v === null ? null : String(v))),
      "fern-media-visualizer-enabled": setSettingsVisualizerEnabled,
      "fern-visualizer-enabled": setSettingsVisualizerEnabled,
      "fern-media-album-art-enabled": setSettingsAlbumArtEnabled,
      "fern-media-ambience-enabled": setSettingsAmbienceEnabled,
      "fern-media-artwork-theme": setSettingsArtworkTheme,
      "fern-media-compact-glow-enabled": setSettingsCompactGlowEnabled,
      "fern-lyrics-enabled": setSettingsLyricsEnabled,
      "fern-lyrics-seek-enabled": setSettingsLyricsSeekEnabled,
      "fern-media-layout": setMediaLayout,
      "fern-corners-enabled": setSettingsCornersEnabled,
      "fern-scale": setScale,
      "fern-low-battery-threshold": setLowBatteryThreshold,
      "fern-dock-enabled": setDockEnabled,
      "fern-notch-enabled": (v) => setNotchEnabled(String(v) !== "false"),
      "fern-notch-float-gap": (v) => setNotchFloatGap(Number(v) || 0),
      "fern-notch-open": (v) => {
        const next = String(v);
        localStorage.setItem("fern-notch-open", next);
        setOpenOnClick(next === "click");
      },
      "fern-notch-offset": (v) => {
        const n = Number(v);
        const next = Number.isFinite(n) ? n : 0;
        localStorage.setItem("fern-notch-offset", String(next));
        setNotchOffset(next);
      },
      "fern-dock-mode": refreshDockMode,
      "fern-dock-mode-by-monitor": refreshDockMode,
      "fern-dock-monitor-mode": refreshDockMode,
      "fern-dock-monitor-id": refreshDockMode,
      "fern-notch-mode": refreshNotchMode,
      "fern-notch-mode-by-monitor": refreshNotchMode,
      "fern-notch-monitor-mode": refreshNotchMode,
      "fern-notch-monitor-id": refreshNotchMode,
      "fern-status-widgets": (value) => {
        try {
          const parsed = JSON.parse(value);
          if (parsed && Array.isArray(parsed.left) && Array.isArray(parsed.right)) {
            setStatusWidgets(normalizeWidgetConfig(parsed));
          }
        } catch {}
      },
      "fern-show-update-indicator": (value) => setShowUpdateIndicator(String(value) === "true"),
      "fern-agent-mascot": (value) => setSettingsAgentMascot(value !== false && value !== "false"),
      "fern-agent-keep-visible": (value) => setSettingsAgentKeepVisible(value === true || value === "true"),
      "fern-time-format-24h": setTimeFormat24h,
      "fern-legacy-mode": setSettingsLegacyMode,
    },
    [windowLabel]
  );

  // Side effects: dock-enabled (skip first render — startup code handles initial state)
  useEffect(() => {
    if (windowLabel !== 'main') return;
    if (dockEnabledInitial.current) { dockEnabledInitial.current = false; return; }
    if (dockEnabled) {
      invoke("init_dock", { mode: localStorage.getItem("fern-dock-mode") || "smart" });
    } else {
      invoke("toggle_dock", { enable: false });
    }
    setTimeout(() => invoke("sync_appbar"), 200);
  }, [dockEnabled, windowLabel]);

  // Side effects: dock-mode (skip first render)
  useEffect(() => {
    if (windowLabel !== 'main') return;
    if (dockModeInitial.current) { dockModeInitial.current = false; return; }
    invoke("change_dock_mode", { mode: dockMode });
    setTimeout(() => invoke("sync_appbar"), 200);
  }, [dockMode, windowLabel]);

  // Side effects: notch-mode (skip first render)
  useEffect(() => {
    if (windowLabel !== 'main') return;
    if (notchModeInitial.current) { notchModeInitial.current = false; return; }
    invoke("change_notch_mode", { mode: notchMode });
  }, [notchMode, windowLabel]);

  const tourAutoStartedRef = useRef(false);

  const fernModeRef = useRef(fernMode);
  fernModeRef.current = fernMode;
  const compactTargetModeRef = useRef<'music' | 'status'>('status');
  compactTargetModeRef.current = mediaInfo.has_media && isPlaying && settingsMusicCompactNotch ? 'music' : 'status';
  const notifyAgentPanelCollapsed = useCallback(() => {
    if (!isNotchWindow || !windowLabelRef.current) return;
    emit<AgentPanelCollapseEvent>("agent-panel-collapsed", {
      source: windowLabelRef.current,
      askId: agentActivityRef.current?.ask?.id,
    }).catch(() => {});
  }, [isNotchWindow]);
  const tourLiveRef = useRef({ volume: 0.5, brightness: 50, wifi: false, bluetooth: true, notchMode: 'smart', dockMode: 'smart' });
  tourLiveRef.current = { volume, brightness: currentBrightness, wifi: wifiEnabled, bluetooth: bluetoothEnabled, notchMode, dockMode };
  const tourSnapshotRef = useRef<{ mode: 'music' | 'calendar' | 'command-center' | 'status'; volume: number; brightness: number; wifi: boolean; bluetooth: boolean; notchMode: string; dockMode: string } | null>(null);
  const [tourDone, setTourDone] = useState<Set<string>>(() => new Set());
  const tourCountsRef = useRef<Record<string, number>>({});
  const tourStepRef = useRef(0);
  tourStepRef.current = tourStep;
  const tourActiveRef = useRef(false);
  tourActiveRef.current = tourActive;

  const tourSignal = useCallback((kind: string) => {
    if (!tourActiveRef.current) return;
    const def = TOUR_STEPS[tourStepRef.current];
    if (!def || def.signal !== kind) return;
    tourCountsRef.current[kind] = (tourCountsRef.current[kind] ?? 0) + 1;
    if (tourCountsRef.current[kind] >= (def.need ?? 1)) {
      setTourDone((prev) => (prev.has(def.key) ? prev : new Set(prev).add(def.key)));
    }
  }, []);
  const tourSignalRef = useRef(tourSignal);
  tourSignalRef.current = tourSignal;

  const startTour = useCallback(() => {
    const current = fernModeRef.current;
    const live = tourLiveRef.current;
    tourSnapshotRef.current = {
      mode: current === 'music' || current === 'calendar' || current === 'command-center' ? current : 'status',
      ...live,
    };
    tourCountsRef.current = {};
    setTourDone(new Set());
    setTourStep(0);
    setIsHovered(true);
    setFernMode('status');
    setTourActive(true);
  }, []);

  const closeTour = useCallback(() => {
    const snap = tourSnapshotRef.current;
    tourSnapshotRef.current = null;
    if (snap) {
      const live = tourLiveRef.current;
      if (Math.abs(live.volume - snap.volume) > 0.001) {
        setVolume(snap.volume);
        invoke("set_volume", { volume: snap.volume }).catch(() => {});
      }
      if (Math.abs(live.brightness - snap.brightness) > 0.5) {
        setCurrentBrightness(snap.brightness);
        invoke("set_brightness", { brightness: snap.brightness }).catch(() => {});
      }
      if (live.wifi !== snap.wifi) invoke("set_wifi_state", { enabled: snap.wifi }).catch(() => {});
      if (live.bluetooth !== snap.bluetooth) {
        setBluetoothEnabled(snap.bluetooth);
        invoke("set_bluetooth_state", { enabled: snap.bluetooth }).catch(() => {});
      }
      if (live.notchMode !== snap.notchMode) {
        setNotchMode(snap.notchMode);
        invoke("set_notch_mode_for_window", { mode: snap.notchMode })
          .then(() => invoke("change_notch_mode", { mode: snap.notchMode }))
          .catch(() => {});
      }
      if (live.dockMode !== snap.dockMode) {
        setDockMode(snap.dockMode);
        localStorage.setItem("fern-dock-mode", snap.dockMode);
        invoke("save_setting", { key: "fern-dock-mode", value: snap.dockMode }).catch(() => {});
        invoke("change_dock_mode", { mode: snap.dockMode }).catch(() => {});
      }
    }
    setFernMode(snap?.mode ?? 'status');
    setCcView('main');
    setTourActive(false);
    localStorage.setItem("fern-tour-seen", "1");
    invoke("save_setting", { key: "fern-tour-seen", value: "1" }).catch(console.error);
  }, []);

  useEffect(() => {
    if (ccView !== 'main' || fernMode === 'command-center') tourSignalRef.current('cc');
    if (fernMode === 'shelf') tourSignalRef.current('shelf');
  }, [ccView, fernMode]);

  useEffect(() => {
    if (windowLabel !== 'main') return;
    const unlisten = listen("shelf-item-added", () => tourSignalRef.current('shelf'));
    const unlistenDock = listen("tour-dock-action", () => tourSignalRef.current('dock'));
    return () => { unlisten.then(f => f()); unlistenDock.then(f => f()); };
  }, [windowLabel]);

  useEffect(() => {
    if (windowLabel !== 'main' || settingsLegacyMode || !isReady || !isExpanded || tourAutoStartedRef.current) return;
    tourAutoStartedRef.current = true;
    if (localStorage.getItem("fern-tour-seen") === "1") return;
    const timer = setTimeout(startTour, 1500);
    return () => clearTimeout(timer);
  }, [windowLabel, settingsLegacyMode, isReady, isExpanded, startTour]);

  useEffect(() => {
    if (windowLabel !== 'main') return;
    const unlisten = listen("start-tour", startTour);
    return () => { unlisten.then(f => f()); };
  }, [windowLabel, startTour]);

  useEffect(() => {
    if (ccView !== 'main' && (!isHovered || fernMode !== 'command-center')) setCcView('main');
  }, [ccView, isHovered, fernMode]);
  const caldav = useCaldav();

  // Window height is now kept constant to prevent rendering layout lag and sharp corners

  const wheelAccumRef = useRef(0);
  const wheelIdleTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wheelGestureLockRef = useRef(false);
  const WHEEL_STEP_THRESHOLD = 60;
  const WHEEL_IDLE_RESET_MS = 180;

  useEffect(() => () => {
    if (wheelIdleTimeoutRef.current) clearTimeout(wheelIdleTimeoutRef.current);
  }, []);

  // Music shifts position based on playing state:
  // Playing: command-center → music → status → calendar (active, near command-center)
  // Paused:  command-center → status → music → calendar (secondary, after status)
  const availableNotchModes = (keepCurrentStatus = true) => {
    const musicBeforeStatus = isPlaying && mediaInfo.has_media && settingsMusicModeEnabled;
    const modes: PanelId[] = panelOrder
      ? [...panelOrder]
      : musicBeforeStatus
        ? ['command-center', 'music', 'status', 'calendar', 'shelf', 'ai']
        : ['command-center', 'status', 'music', 'calendar', 'shelf', 'ai'];
    const noStatusWidgets = !panelStatus || statusWidgets.left.length + statusWidgets.right.length === 0;
    return modes.filter(m => {
      if (m === 'status' && noStatusWidgets && (!keepCurrentStatus || fernMode !== 'status')) return false;
      if (m === 'music' && (!settingsMusicModeEnabled || !mediaInfo.has_media)) return false;
      if (m === 'calendar' && !productivityEnabled) return false;
      if (m === 'shelf' && (!isNotchWindow || settingsLegacyMode || !panelShelf)) return false;
      if (m === 'ai' && (!isNotchWindow || settingsLegacyMode || !panelAi)) return false;
      if (m === 'command-center' && !panelControlCenter) return false;
      return true;
    });
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (fernMode === 'command-center' && (showConnections || ccView !== 'main')) return;
    if (fernMode === 'devices') return;
    const target = e.target as HTMLElement;
    if (target.closest('.cv-root, .cv-list, .cal-scroll, .timer-column, .shelf-row, .connected-devices-panel, .ai-messages, .ai-composer, .ai-setup, .agent-sessions-bar')) return;
    const scroller = target.closest('.cal-scroll') as HTMLElement | null;
    if (scroller && scroller.scrollHeight > scroller.clientHeight + 1) return;

    if (!isHovered) return;

    // Use absolute values to detect horizontal swipe gestures on trackpad
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (wheelIdleTimeoutRef.current) clearTimeout(wheelIdleTimeoutRef.current);
    wheelIdleTimeoutRef.current = setTimeout(() => {
      wheelAccumRef.current = 0;
      wheelGestureLockRef.current = false;
    }, WHEEL_IDLE_RESET_MS);
    if (wheelGestureLockRef.current) return;
    if (Math.abs(delta) < 2) return; // Ignore near-zero noise

    wheelAccumRef.current += delta;

    if (Math.abs(wheelAccumRef.current) < WHEEL_STEP_THRESHOLD) return;
    const direction = panelScrollStep(wheelAccumRef.current, settingsScrollDirection);
    wheelAccumRef.current = 0;
    const native = e.nativeEvent as WheelEvent & { wheelDeltaX?: number; wheelDeltaY?: number };
    const notch = Math.abs(native.wheelDeltaY || native.wheelDeltaX || 0);
    if (notch < 120 || notch % 120 !== 0) wheelGestureLockRef.current = true;

    const availableModes = availableNotchModes();
    const wheelModes: Array<PanelId | 'agent'> =
      isNotchWindow && agentSessions.length > 0 ? ['agent', ...availableModes] : availableModes;

    const currentIndex = (wheelModes as readonly string[]).indexOf(fernMode);
    if (currentIndex === -1) {
      if (fernMode === 'agent' && availableModes[0]) {
        notifyAgentPanelCollapsed();
        setFernMode(availableModes[0]);
      }
      return;
    }

    const nextIndex = (currentIndex + direction + wheelModes.length) % wheelModes.length;
    const nextMode = wheelModes[nextIndex];
    if (fernMode === 'agent' && nextMode !== 'agent') {
      notifyAgentPanelCollapsed();
    }
    manualMusicRef.current = nextMode === 'music';
    if (nextMode === 'ai') setAiSizeMode(getInitialAiSizeMode());
    setFernMode(nextMode);
    tourSignal('panel');
  };



  // Timer state
  const [timerSeconds, setTimerSeconds] = useState(0);
  const [timerTotalSeconds, setTimerTotalSeconds] = useState(0);
  const [isTimerRunning, setIsTimerRunning] = useState(false);
  const [isCompactTimerVisible, setIsCompactTimerVisible] = useState(false);
  const [isTimerFinished, setIsTimerFinished] = useState(false);
  const timerIntervalRef = useRef<any>(null);

  const formatTimerTime = (totalSeconds: number) => {
    const mins = Math.floor(Math.abs(totalSeconds) / 60);
    const secs = Math.abs(totalSeconds) % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const startTimerSeconds = (seconds: number) => {
    // Unlock audio on this click so the chime can play later.
    getTimerChimeCtx();
    setTimerTotalSeconds(seconds);
    setTimerSeconds(seconds);
    setIsTimerRunning(true);
    setIsTimerFinished(false);
  };

  const toggleTimer = () => {
    if (!isTimerRunning) {
      getTimerChimeCtx();
      if (timerTotalSeconds === 0 && timerSeconds > 0) {
        setTimerTotalSeconds(timerSeconds);
      }
    }
    setIsTimerRunning(!isTimerRunning);
  };
  const resetTimer = () => {
    setIsTimerRunning(false);
    setTimerSeconds(0);
    setTimerTotalSeconds(0);
    setIsTimerFinished(false);
  };

  const timerProgressRatio = timerTotalSeconds > 0
    ? Math.min(1, Math.max(0, (timerTotalSeconds - timerSeconds) / timerTotalSeconds))
    : (isTimerFinished ? 1 : 0);
  const timerProgressPercent = Math.round(timerProgressRatio * 1000) / 10;
  const showTimerProgressBar = settingsTimerProgressEnabled && settingsTimerEnabled && (
    (timerTotalSeconds > 0 && (isTimerRunning || timerSeconds > 0)) || isTimerFinished
  );

  const stopwatch = useStopwatch();

  useEffect(() => {
    if (!settingsTimerEnabled) resetTimer();
  }, [settingsTimerEnabled]);

  useEffect(() => {
    if (!settingsStopwatchEnabled) stopwatch.reset();
  }, [settingsStopwatchEnabled]);

  useEffect(() => {
    if (isTimerRunning && timerSeconds > 0) {
      timerIntervalRef.current = setInterval(() => {
        setTimerSeconds(s => s - 1);
      }, 1000);
    } else if (isTimerRunning && timerSeconds === 0) {
      setIsTimerRunning(false);
      setIsTimerFinished(true);
    }
    return () => {
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    };
  }, [isTimerRunning, timerSeconds === 0]);

  // On finish: chime, and peek the notch.
  const prevTimerFinishedRef = useRef(false);
  useEffect(() => {
    if (isTimerFinished && !prevTimerFinishedRef.current) {
      if (settingsTimerSoundEnabled) playTimerChime();
      if (notchMode === 'peek') triggerEventPeek(6000);
    }
    prevTimerFinishedRef.current = isTimerFinished;
  }, [isTimerFinished, settingsTimerSoundEnabled, notchMode, triggerEventPeek]);

  useEffect(() => {
    if (!isTimerFinished) return;
    const dismiss = setTimeout(resetTimer, 6000);
    return () => clearTimeout(dismiss);
  }, [isTimerFinished]);

  const lastTrackRef = useRef<string | null>(null);
  const lastPlayingRef = useRef<boolean>(false);
  const manualMusicRef = useRef<boolean>(false);

  // Auto-switch to music mode only when a *new* track starts while playing,
  // or when playback transitions from paused to playing.
  useEffect(() => {
    const isNewTrackWhilePlaying = mediaInfo.title !== lastTrackRef.current && isPlaying;
    const justStartedPlaying = isPlaying && !lastPlayingRef.current;

    // Peek notch on media events (play start or track change)
    if (notchMode === 'peek' && (isNewTrackWhilePlaying || justStartedPlaying)) {
      triggerEventPeek(3000);
    }

    if (settingsMusicModeEnabled && settingsMusicCompactNotch && mediaInfo.has_media && isPlaying
        && fernMode === 'status' && !isHovered && (isNewTrackWhilePlaying || justStartedPlaying)) {
      manualMusicRef.current = false;
      setFernMode('music');
    }

    lastTrackRef.current = mediaInfo.title;
    lastPlayingRef.current = isPlaying;
  }, [mediaInfo.has_media, isPlaying, mediaInfo.title, settingsMusicModeEnabled, settingsMusicCompactNotch, isHovered, fernMode, notchMode, triggerEventPeek]);

  // Auto-switch back from music if music stops for 5 seconds
  // Skip if user manually scrolled to music mode
  useEffect(() => {
    let timer: any;
    if (!isPlaying && fernMode === 'music' && !manualMusicRef.current) {
      timer = setTimeout(() => {
        setFernMode('status');
      }, 5000);
    }
    return () => clearTimeout(timer);
  }, [isPlaying, fernMode]);

  useEffect(() => {
    if (!productivityEnabled && fernMode === 'calendar') {
      setFernMode('status');
    }
  }, [productivityEnabled, fernMode]);

  useEffect(() => {
    if (!settingsMusicModeEnabled && fernMode === 'music') {
      setFernMode('status');
    }
  }, [settingsMusicModeEnabled, fernMode]);

  useEffect(() => {
    if (!settingsMusicCompactNotch && fernMode === 'music' && !isHovered) {
      setFernMode('status');
    }
  }, [settingsMusicCompactNotch, fernMode, isHovered]);

  useEffect(() => {
    if (settingsMusicModeEnabled && settingsMusicCompactNotch && mediaInfo.has_media && isPlaying && fernMode === 'status' && !isHovered) {
      setFernMode('music');
    }
  }, [settingsMusicModeEnabled, settingsMusicCompactNotch, mediaInfo.has_media, isPlaying, fernMode, isHovered]);

  // Dual clock updates at minute boundaries only when enabled
  const clockLocale = dateLocale();
  useEffect(() => {
    if (!settingsDualClockEnabled || settingsLegacyMode) {
      setDualClock((prev) => (prev.dual === "" ? prev : { main: "", dual: "", shift: 0 }));
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    const sync = () => {
      const now = new Date();
      setDualClock({
        main: formatLocalClock(now, !timeFormat24h, clockLocale),
        dual: formatZoneTime(now, dualClockZone, !timeFormat24h, clockLocale),
        shift: zoneDayShift(now, dualClockZone),
      });
      timer = setTimeout(sync, msUntilNextMinute(now));
    };

    sync();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [timeFormat24h, settingsDualClockEnabled, settingsLegacyMode, dualClockZone, clockLocale]);

  // Date beside the time. Re-read every 30s so it rolls over at midnight.
  useEffect(() => {
    if (!settingsDateEnabled) { setDateText(""); return; }
    const update = () => {
      if (document.hidden) return;
      setDateText(formatNotchDate(new Date(), dateFormat));
    };
    update();
    const interval = setInterval(update, 30000);
    const onVis = () => { if (!document.hidden) update(); };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [settingsDateEnabled, dateFormat]);

  // Toggle compact timer view every 5 seconds if running
  useEffect(() => {
    if ((isTimerRunning || stopwatch.running) && fernMode !== 'calendar') {
      const timerToggleInterval = setInterval(() => {
        setIsCompactTimerVisible(prev => !prev);
      }, 5000);
      return () => clearInterval(timerToggleInterval);
    }
    setIsCompactTimerVisible(false);
  }, [isTimerRunning, stopwatch.running, fernMode]);

  // Battery API
  useEffect(() => {
    let battery: any = null;

    const initBattery = async () => {
      try {
        const fake = localStorage.getItem("fern-debug-battery");
        if (fake) {
          const [level, charging] = fake.split(",");
          (window as any).__fernFakeBattery = true;
          setBatteryLevel(Number(level) || 0);
          setIsCharging(charging === "true");
          setHasBattery(true);
          return;
        }
        battery = await (navigator as any).getBattery();

        const updateBattery = () => {
          setBatteryLevel(Math.round(battery.level * 100));
          setIsCharging(battery.charging);
          const seconds = battery.charging ? battery.chargingTime : battery.dischargingTime;
          setBatterySecondsLeft(Number.isFinite(seconds) ? seconds : null);
        };

        updateBattery();

        battery.addEventListener("levelchange", updateBattery);
        battery.addEventListener("chargingchange", updateBattery);
        battery.addEventListener("chargingtimechange", updateBattery);
        battery.addEventListener("dischargingtimechange", updateBattery);

        return () => {
          battery.removeEventListener("levelchange", updateBattery);
          battery.removeEventListener("chargingchange", updateBattery);
          battery.removeEventListener("chargingtimechange", updateBattery);
          battery.removeEventListener("dischargingtimechange", updateBattery);
        };
      } catch (e) {
        // Battery API not supported
      }
    };

    initBattery();
  }, []);

  // Listen for Volume Changes
  useEffect(() => {
    const unlisten = listen<{ volume: number; is_muted: boolean }>("volume-change", (event) => {
      setVolume(event.payload.volume);
      setIsMuted(event.payload.is_muted);
    });
    return () => { unlisten.then(fn => fn()); };
  }, []);

  // Wi-Fi has three states (off, on, connected) and the radio state can't tell them apart.
  // Returns false so startup can retry.
  const refreshWifiStatus = useCallback(async (): Promise<boolean> => {
    invoke<{ present: boolean; connected: boolean; name: string }>("get_lan_status").then(setLanStatus).catch(() => {});
    try {
      setWifiStatus(await invoke<WifiStatus>("get_wifi_status"));
      return true;
    } catch {
      return false;
    }
  }, []);

  // Seed the Wi-Fi pill. The first call can fail while the WLAN service is starting, so retry.
  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const initializeWifiStatus = async (attempt: number) => {
      const loaded = await refreshWifiStatus();
      if (!loaded && !cancelled && attempt < 3) {
        retryTimer = setTimeout(() => void initializeWifiStatus(attempt + 1), (attempt + 1) * 1000);
      }
    };
    void initializeWifiStatus(0);
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [refreshWifiStatus]);

  // Keep Wi-Fi fresh while the command center is open (keyboard toggle, Windows quick settings).
  useEffect(() => {
    if (fernMode !== 'command-center') return;
    void refreshWifiStatus();
    const interval = setInterval(() => void refreshWifiStatus(), 5000);
    return () => clearInterval(interval);
  }, [fernMode, refreshWifiStatus]);

  // Load bluetooth/volume/brightness state on mount
  useEffect(() => {
    invoke<boolean>("get_bluetooth_state").then(setBluetoothEnabled).catch(() => { });
    invoke<boolean>("get_battery_saver_state").then(setBatterySaverEnabled).catch(() => { });
    invoke<boolean>("has_battery").then((present) => {
      if ((window as any).__fernFakeBattery) return;
      setHasBattery(present);
      localStorage.setItem("fern-has-battery", String(present));
      if (present) {
        invoke<BatteryDetails>("get_battery_details").then(setBatteryDetails).catch(() => {});
      }
    }).catch(() => { });
    invoke<{ volume: number; is_muted: boolean }>("get_volume_state")
      .then((state) => { setVolume(state.volume); setIsMuted(state.is_muted); })
      .catch(() => { });
    invoke<number>("get_brightness").then(setCurrentBrightness).catch(() => { });
  }, []);

  // Poll battery saver state every 5s only when a battery is present
  useEffect(() => {
    if (!hasBattery) return;
    const ms = restingInterval(5000, rest);
    if (ms === null) return;
    const interval = setInterval(() => {
      if (document.hidden) return;
      invoke<boolean>("get_battery_saver_state").then(setBatterySaverEnabled).catch(() => { });
    }, ms);
    return () => clearInterval(interval);
  }, [hasBattery, rest]);

  useEffect(() => {
    if (!hasBattery) return;
    invoke<BatteryDetails>("get_battery_details").then(setBatteryDetails).catch(() => {});
  }, [hasBattery, batteryLevel, isCharging, batterySaverEnabled]);

  // Poll only the system metrics whose status widgets are actually enabled
  const cpuActive = statusWidgets.left.includes("cpu") || statusWidgets.right.includes("cpu");
  const ramActive = statusWidgets.left.includes("ram") || statusWidgets.right.includes("ram");
  const diskActive = statusWidgets.left.includes("disk") || statusWidgets.right.includes("disk");
  const netSpeedActive =
    (statusWidgets.left.includes("net") || statusWidgets.right.includes("net")) &&
    netWidgetMode !== "status";

  useEffect(() => {
    if (!cpuActive && !ramActive && !diskActive && !netSpeedActive) return;
    const ms = restingInterval(3000, rest);
    if (ms === null) return;
    const fetchMetrics = () => {
      if (document.hidden) return;
      if (cpuActive) invoke<number>("get_cpu_usage").then(setCpuUsage).catch((e) => console.warn("CPU:", e));
      if (ramActive) invoke<number>("get_ram_usage").then(setRamUsage).catch((e) => console.warn("RAM:", e));
      if (diskActive) invoke<number>("get_disk_space").then(setDiskSpace).catch((e) => console.warn("Disk:", e));
      if (netSpeedActive) {
        invoke<[number, number]>("get_network_speed").then(([up, down]) => {
          setNetUpSpeed(up);
          setNetDownSpeed(down);
        }).catch(() => {});
      }
    };
    fetchMetrics();
    const interval = setInterval(fetchMetrics, ms);
    const onVis = () => { if (!document.hidden) fetchMetrics(); };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [cpuActive, ramActive, diskActive, netSpeedActive, rest]);

  const pingActive = statusWidgets.left.includes("ping") || statusWidgets.right.includes("ping");
  useEffect(() => {
    if (!pingActive) { setPingMs(null); return; }
    const ms = restingInterval(5000, rest);
    if (ms === null) return;
    const measure = () => {
      if (document.hidden) return;
      invoke<number | null>("get_ping_ms").then(setPingMs).catch(() => setPingMs(null));
    };
    measure();
    const interval = setInterval(measure, ms);
    const onVis = () => { if (!document.hidden) measure(); };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [pingActive, rest]);

  // Listen for brightness changes
  useEffect(() => {
    const unlisten = listen<{ brightness: number }>("brightness-change", (event) => {
      setCurrentBrightness(event.payload.brightness);
    });
    return () => { unlisten.then(fn => fn()); };
  }, []);

  useEffect(() => {
    const applySessions = (incoming: AgentActivity[], playSounds: boolean) => {
      const list = Array.isArray(incoming) ? incoming : [];
      const seen = lastAgentSoundKeysRef.current;
      const activeIds = new Set<string>();
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        const sid = agentSessionKey(s, i);
        activeIds.add(sid);
        const stateKey = `${s.state}:${s.ask?.id ?? ""}`;
        if (
          playSounds &&
          windowLabelRef.current === 'main' &&
          !s.quiet &&
          seen.get(sid) !== stateKey &&
          (s.state === 'needs_input' || s.state === 'done' || s.state === 'error')
        ) {
          playAgentSound(s.state);
        }
        seen.set(sid, stateKey);
      }
      for (const sid of Array.from(seen.keys())) {
        if (!activeIds.has(sid)) seen.delete(sid);
      }
      setAgentSessions(list);
      setSelectedAgentSessionId((prev) => {
        if (list.length === 0) return null;
        const urgent = list.find((s) => Boolean(s.ask));
        if (urgent?.session_id && urgent.session_id !== prev) {
          return urgent.session_id;
        }
        if (prev && list.some((s, i) => agentSessionKey(s, i) === prev)) {
          return prev;
        }
        return agentSessionKey(list[0], 0);
      });
    };

    invoke<AgentActivity[]>("get_agent_sessions")
      .then((list) => applySessions(list, false))
      .catch(() => {});

    const unlisten = listen<AgentActivity[]>("agent-sessions", (event) => {
      applySessions(event.payload, true);
    });
    const unlistenCollapse = listen<AgentPanelCollapseEvent>("agent-panel-collapsed", (event) => {
      if (!shouldCollapseAgentPanelFromPeer(
        event.payload,
        windowLabelRef.current,
        fernModeRef.current,
        agentActivityRef.current?.ask?.id,
      )) {
        return;
      }
      setIsHovered(false);
      setFernMode(compactTargetModeRef.current);
    });
    return () => {
      unlisten.then((fn) => fn());
      unlistenCollapse.then((fn) => fn());
    };
  }, []);

  const mediaInfoRef = useRef(mediaInfo);
  mediaInfoRef.current = mediaInfo;

  useEffect(() => {
    if (!settingsArtworkTheme || !albumArtUrl) {
      setMusicAccent("");
      return;
    }
    const isLight = document.documentElement.classList.contains("light-mode");
    const cacheKey = `${isLight ? "L" : "D"}:${albumArtUrl}`;
    const cached = musicAccentCache.current.get(cacheKey);
    if (cached !== undefined) {
      setMusicAccent(cached);
      return;
    }
    let cancelled = false;
    artAccent(albumArtUrl, isLight).then((accent) => {
      if (musicAccentCache.current.size >= 32) {
        const firstKey = musicAccentCache.current.keys().next().value;
        if (firstKey) musicAccentCache.current.delete(firstKey);
      }
      musicAccentCache.current.set(cacheKey, accent);
      if (!cancelled) setMusicAccent(accent);
    });
    return () => {
      cancelled = true;
    };
  }, [albumArtUrl, settingsArtworkTheme]);

  // Native Windows Media Controls - Listen for updates from background worker
  useEffect(() => {
    const applyMedia = (incoming: MediaInfo | null) => {
      if (!incoming) return;

      const prev = mediaInfoRef.current;
      const { artwork_unchanged, ...rest } = incoming;
      const info: MediaInfo = artwork_unchanged ? { ...rest, artwork: prev.artwork } : rest;
      const prevArt = prev.artwork?.[0];
      const nextArt = info.artwork?.[0];
      const artChanged = prevArt !== nextArt;

      if (
        prev.title === info.title &&
        prev.artist === info.artist &&
        prev.is_playing === info.is_playing &&
        prev.has_media === info.has_media &&
        !artChanged &&
        prev.position_ms === info.position_ms &&
        prev.duration_ms === info.duration_ms
      ) {
        return;
      }

      mediaInfoRef.current = info;
      setMediaInfo(info);
      setIsPlaying(info.is_playing);

      if (info.artwork && info.artwork.length > 0) {
        const newArt = info.artwork[0];
        if (prevArt !== newArt) {
          setAlbumArtKey(k => k + 1);
          setAlbumArtUrl(newArt);
        }
      } else {
        setAlbumArtUrl(null);
      }
    };

    const unlisten = listen<MediaInfo>("media-update", (event) => applyMedia(event.payload));
    invoke<MediaInfo | null>("get_media_info").then(applyMedia).catch(() => {});

    return () => {
      unlisten.then(fn => fn());
    };
  }, []);

  // Media controls via Tauri commands
  /* Unused saveAndBroadcast removed to fix TS build error */
  const togglePlayPause = useCallback(async () => {
    try {
      await invoke("media_play_pause");
      setIsPlaying(!isPlaying);
    } catch (e) {
      console.error("Failed to toggle play/pause:", e);
    }
  }, [isPlaying]);


  const skipNext = useCallback(async () => {
    try {
      await invoke("media_next");
    } catch (e) {
      console.error("Failed to skip next:", e);
    }
  }, []);

  const skipPrevious = useCallback(async () => {
    try {
      await invoke("media_previous");
    } catch (e) {
      console.error("Failed to skip previous:", e);
    }
  }, []);

  // Slide-push animation for prev/next buttons
  const prevFront = useAnimation();
  const prevBack = useAnimation();
  const nextFront = useAnimation();
  const nextBack = useAnimation();

  const animatePrev = useCallback(async () => {
    prevFront.set({ x: 0 });
    prevBack.set({ x: 30 });
    prevFront.start({ x: -30, transition: { duration: 0.18, ease: [0.4, 0, 0.2, 1] } });
    await prevBack.start({ x: 0, transition: { duration: 0.18, ease: [0.4, 0, 0.2, 1] } });
    skipPrevious();
  }, [skipPrevious, prevFront, prevBack]);

  const animateNext = useCallback(async () => {
    nextFront.set({ x: 0 });
    nextBack.set({ x: -30 });
    nextFront.start({ x: 30, transition: { duration: 0.18, ease: [0.4, 0, 0.2, 1] } });
    await nextBack.start({ x: 0, transition: { duration: 0.18, ease: [0.4, 0, 0.2, 1] } });
    skipNext();
  }, [skipNext, nextFront, nextBack]);

  const sendVolume = useTrailingThrottle((newVol: number) => {
    invoke("set_volume", { volume: newVol }).catch(() => {});
  }, 50);

  const handleVolumeChange = useCallback((newVol: number) => {
    setVolume(newVol);
    // set_volume unmutes for any non-zero level.
    setIsMuted(newVol === 0);
    sendVolume(newVol);
    tourSignalRef.current('slider');
  }, [sendVolume]);


  // Open WiFi settings
  const openWifiSettings = useCallback(async () => {
    try {
      await invoke("open_wifi_settings");
    } catch (e) {
      console.error("Failed to open WiFi settings:", e);
    }
  }, []);

  // WiFi toggle
  const toggleWifi = useCallback(async () => {
    const previous = wifiStatus;
    const newState = !(previous?.enabled ?? false);
    setWifiStatus({ enabled: newState, connected: newState ? (previous?.connected ?? false) : false });
    try {
      await invoke("set_wifi_state", { enabled: newState });
      // The radio and association take a moment to settle.
      setTimeout(() => void refreshWifiStatus(), 800);
    } catch (e) {
      setWifiStatus(previous);
      console.error("Failed to toggle WiFi:", e);
    }
  }, [wifiStatus, refreshWifiStatus]);

  // Bluetooth toggle
  const toggleBluetooth = useCallback(async () => {
    const newState = !bluetoothEnabled;
    setBluetoothEnabled(newState);
    try {
      await invoke("set_bluetooth_state", { enabled: newState });
    } catch (e) {
      setBluetoothEnabled(!newState);
      console.error("Failed to toggle Bluetooth:", e);
    }
  }, [bluetoothEnabled]);

  // Battery Saver - opens settings (no public API to toggle without admin)
  const openBatterySaverSettings = useCallback(async () => {
    try {
      await invoke("open_battery_saver_settings");
    } catch (e) {
      console.error("Failed to open Battery Saver settings:", e);
    }
  }, []);


  // Brightness change with throttling
  const sendBrightness = useTrailingThrottle((newVal: number) => {
    invoke("set_brightness", { brightness: newVal }).catch(() => {});
  }, 50);

  const handleBrightnessChange = useCallback((newVal: number) => {
    setCurrentBrightness(newVal);
    sendBrightness(newVal);
    tourSignalRef.current('slider');
  }, [sendBrightness]);

  const openSettingsWindow = useCallback(async () => {
    try {
      await invoke("open_settings_window");
    } catch (e) {
      console.error("Failed to open settings window:", e);
    }
  }, []);

  const handleWifiRightClick = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (settingsLegacyMode) openWifiSettings();
    else setCcView('wifi');
  }, [openWifiSettings, settingsLegacyMode]);

  const toggleDockModeSetting = useCallback(async (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextMode = dockMode === "fixed" ? "smart" : dockMode === "smart" ? "peek" : "fixed";
    setDockMode(nextMode);
    tourSignalRef.current('mode');
    localStorage.setItem("fern-dock-mode", nextMode);

    invoke("save_setting", { key: "fern-dock-mode", value: nextMode }).catch(console.error);
    try {
      await invoke("change_dock_mode", { mode: nextMode });
    } catch (err) {
      console.error("Failed to change dock mode:", err);
    }
  }, [dockMode]);

  const toggleNotchModeSetting = useCallback(async (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextMode = notchMode === "fixed" ? "smart" : notchMode === "smart" ? "peek" : "fixed";
    setNotchMode(nextMode);
    tourSignalRef.current('mode');
    localStorage.setItem("fern-notch-mode", nextMode);
    invoke("save_setting", { key: "fern-notch-mode", value: nextMode }).catch(console.error);
    try {
      await invoke("set_notch_mode_for_window", { mode: nextMode });
      await invoke("change_notch_mode", { mode: nextMode });
    } catch (err) {
      console.error("Failed to change notch mode:", err);
    }
  }, [notchMode]);

  const handleBluetoothRightClick = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (settingsLegacyMode) invoke("open_bluetooth_settings");
    else setCcView('bluetooth');
  }, [settingsLegacyMode]);



  const toggleCalendarMode = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isTimerFinished) {
      resetTimer();
      return;
    }
    if (!productivityEnabled) return;

    if (fernModeRef.current === 'agent') notifyAgentPanelCollapsed();

    setFernMode(prev => {
      if (prev === 'calendar') {
        // Return to music mode if media is present and playing and music mode is enabled, otherwise status
        return (settingsMusicModeEnabled && mediaInfo.has_media && isPlaying) ? 'music' : 'status';
      }
      return 'calendar';
    });
  };

  const conditionLabel = (condition: string) => {
    const key = `weather.condition.${condition.toLowerCase().replace(/ /g, "")}`;
    const label = t(key);
    return label === key ? condition : label;
  };

  const handleVolumeWheel = (e: React.WheelEvent) => {
    if (!settingsScrollVolume) return;
    e.stopPropagation();
    const change = e.deltaY < 0 ? 0.02 : -0.02;
    handleVolumeChange(Math.min(1, Math.max(0, Math.round((displayVolume + change) * 100) / 100)));
  };

  const handleBrightnessWheel = (e: React.WheelEvent) => {
    if (!settingsScrollVolume) return;
    e.stopPropagation();
    handleBrightnessChange(Math.min(100, Math.max(0, Math.round(currentBrightness + (e.deltaY < 0 ? 2 : -2)))));
  };

  const tip = (text: string | undefined) =>
    settingsLegacyMode
      ? { "data-tooltip": text }
      : { onMouseEnter: () => setWidgetTip(text ?? null), onMouseLeave: () => setWidgetTip(null) };

  // Render a status widget by ID
  const renderStatusWidget = (id: string) => {
    switch (id) {
      case "weather":
        if (!settingsWeatherEnabled || temperature === null) return null;
        return (
          <div className="passive-feature" key="weather" {...tip(cityName ? `${conditionLabel(weatherCondition)} — ${cityName}` : conditionLabel(weatherCondition))}>
            <WeatherIcon size={12} strokeWidth={2.2} />
            <span className="label">{temperature}°{tempUnit === "fahrenheit" ? "F" : "C"}</span>
          </div>
        );
      case "battery":
        if (!hasBattery) return null;
        return (
          <div className="passive-feature" key="battery" {...tip(batteryTooltip(isCharging, batteryLevel, batterySecondsLeft, batteryDetails))}>
            <BatteryIcon charging={isCharging} level={batteryLevel} threshold={lowBatteryThreshold} />
            <span className="label">{batteryLevel}%</span>
          </div>
        );
      case "cpu":
        return (
          <div className="passive-feature" key="cpu" {...tip(t("widgets.cpu.tip"))}>
            <Cpu size={12} strokeWidth={2} />
            <span className="label">{cpuUsage}%</span>
          </div>
        );
      case "ram":
        return (
          <div className="passive-feature" key="ram" {...tip(t("widgets.ram.tip"))}>
            <MemoryStick size={12} strokeWidth={2} />
            <span className="label">{Math.round(ramUsage)}%</span>
          </div>
        );
      case "disk":
        return (
          <div className="passive-feature" key="disk" {...tip(t("widgets.disk.tip"))}>
            <HardDrive size={12} strokeWidth={2} />
            <span className="label">{diskSpace}GB</span>
          </div>
        );
      case "ping":
        return (
          <div className="passive-feature" key="ping" {...tip(t("widgets.ping.tip"))}>
            <Activity size={12} strokeWidth={2} />
            <span className="label">{pingMs === null ? "—" : `${pingMs}ms`}</span>
          </div>
        );
      case "net": {
        if (netWidgetMode === "status") {
          const online = wifiConnected || !!lanStatus?.connected;
          const Icon = showLan ? EthernetPort : online ? Wifi : WifiOff;
          const tipKey = showLan ? "widgets.net.ethernet" : online ? "widgets.net.wifi" : "widgets.net.offline";
          return (
            <div className="passive-feature" key="net" {...tip(t(tipKey))}>
              <Icon size={12} strokeWidth={2} />
            </div>
          );
        }
        return (
          <div className="passive-feature" key="net" {...tip(t("widgets.net.tip"))}>
            <ArrowUpDown size={12} strokeWidth={2} />
            <span className="label">↑{formatBytes(netUpSpeed)} ↓{formatBytes(netDownSpeed)}</span>
          </div>
        );
      }
      default:
        return null;
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes}B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}K`;
    return `${(bytes / (1024 * 1024)).toFixed(1)}M`;
  };

  const collapseAfterShelfDrag = () => {
    if (settingsShelfKeepOpen) return;
    setIsHovered(false);
    setIsNotchHovered(false);
    setFernMode(mediaInfo.has_media && isPlaying && settingsMusicCompactNotch ? 'music' : 'status');
  };
  const shelfDrag = useRef({ active: false, until: 0 });
  const shelfCollapseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const shelfHoldsOpen = () => shelfDrag.current.active || Date.now() < shelfDrag.current.until;
  const deferShelfCollapse = () => {
    clearTimeout(shelfCollapseTimer.current);
    const wait = Math.max(0, shelfDrag.current.until - Date.now());
    shelfCollapseTimer.current = setTimeout(async () => {
      if (shelfHoldsOpen()) return;
      const over = await invoke<boolean>('pointer_over_notch').catch(() => false);
      if (!over) collapseAfterShelfDrag();
    }, wait);
  };
  const shelf = useShelf(windowLabel, isNotchWindow && !settingsLegacyMode && panelShelf, settingsShelfPersist, {
    onDragEnter: () => {
      clearTimeout(keyboardCloseTimer.current);
      setIsHovered(true);
      setIsNotchHovered(true);
      setFernMode('shelf');
      tourSignalRef.current('shelf');
    },
    onDragLeave: collapseAfterShelfDrag,
    onDrop: () => {
      setFernMode('shelf');
      tourSignalRef.current('shelf');
    },
  });

  useEffect(() => {
    if ((fernMode === 'command-center' && !panelControlCenter) || (fernMode === 'shelf' && !panelShelf) || (fernMode === 'ai' && !panelAi)) {
      setFernMode('status');
    }
  }, [fernMode, panelControlCenter, panelShelf, panelAi]);

  useEffect(() => {
    setWidgetTip(null);
  }, [fernMode, isHovered]);

  // Music mode shows any time we have media info (playing or paused) and music mode setting is enabled
  const isMusicMode = mediaInfo.has_media && fernMode === 'music' && settingsMusicModeEnabled;

  // Keep Fern's smooth dark/glass surface + ambient glow intact; only tint the accent bar/visualizer.
  const musicTint =
    isMusicMode && settingsArtworkTheme && musicAccent
      ? ({ "--music-accent": musicAccent } as CSSProperties)
      : undefined;

  // Second clock beside the time
  const showDualClock = settingsDualClockEnabled && !settingsLegacyMode && dualClock.dual !== "";
  const dualClockSize = useMemo(
    () => (showDualClock ? measureDualClock(dualClock.main, dualClockLabel, dualClock.dual, dualClock.shift) : null),
    [showDualClock, dualClock, dualClockLabel]
  );
  const showDate = settingsDateEnabled && !settingsLegacyMode && dateText !== "";
  const dateWidth = useMemo(() => (showDate ? measureNotchDate(dateText) : 0), [showDate, dateText]);
  const mainClockSampleWidth = useMemo(
    () => (showDate && !showDualClock ? measureMainClock(formatLocalClock(new Date(2026, 0, 1, 22, 58), !timeFormat24h, clockLocale)) : 0),
    [showDate, showDualClock, timeFormat24h, clockLocale]
  );
  // Room the dual clock and the date take beside the time.
  const dualClockExtra = showDualClock
    ? (dualClockSize?.extra ?? 0) + dateWidth
    : showDate
      ? Math.max(0, mainClockSampleWidth + dateWidth - 60)
      : 0;
  const dualClockTooltip = useMemo(
    () => (showDualClock ? [dualClockLabel, zoneOffsetLabel(dualClockZone), zoneDifferenceLabel(dualClockZone)].filter(Boolean).join(" · ") : ""),
    // dualClock.dual changes every minute, which picks up DST changes in either zone.
    [showDualClock, dualClockLabel, dualClockZone, dualClock.dual]
  );

  // Privacy HUD states
  const micActive = privacyState.mic_active;
  const camActive = privacyState.cam_active;

  // Calculate width dynamically based on enabled features
  const agentNeedsYou = anyAgentNeedsYou;
  const agentWings = settingsAgentMascot && !!agentActivity && isNotchWindow && !isHovered && (fernMode === 'status' || isMusicMode);

  useEffect(() => {
    if (agentNeedsYou) {
      setFernMode('agent');
    }
  }, [agentNeedsYou, agentActivity?.ask?.id, agentActivity?.state]);

  useEffect(() => {
    if (shouldAutoCloseAgentPanel(fernMode, agentSessions, agentActivity, isHovered, userPickedAgentSession)) {
      setFernMode('status');
    }
    if (fernMode !== 'agent') {
      setAgentPanelHeight(null);
      if (userPickedAgentSession) setUserPickedAgentSession(false);
    }
  }, [fernMode, agentSessions, agentActivity, isHovered, userPickedAgentSession]);

  const getDynamicWidth = () => {
    if (fernMode === 'device' && deviceAlert) return 330;
    if (fernMode === 'devices') return 350;
    const hasNet = statusWidgets.left.includes("net") || statusWidgets.right.includes("net");
    const netExtra = hasNet ? 45 : 0;
    const totalWidgets = statusWidgets.left.length + statusWidgets.right.length;
    const privacyExtra = (isMicMuted ? 26 : 0) + ((privacyAuraEnabled && (micActive || camActive)) ? 22 : 0);
    const widgetsRowWidth = isHovered
      ? computeWidgetsRowWidth(
          statusWidgets.left.length,
          statusWidgets.right.length,
          netExtra,
          dualClockExtra,
          privacyExtra
        )
      : 0;
    const minStatusWidth = totalWidgets > 0
      ? Math.max(360 + dualClockExtra + privacyExtra, widgetsRowWidth)
      : 320 + dualClockExtra + privacyExtra;

    if (fernMode === 'agent') {
      return Math.max(360, widgetsRowWidth, 340 + dualClockExtra + privacyExtra);
    }

    if (fernMode === 'ai') {
      return Math.max(460, minStatusWidth);
    }
    if (fernMode === 'shelf') {
      const itemsWidth = 160 + Math.max(shelf.items.length, 1) * 68;
      return Math.min(500, Math.max(minStatusWidth, itemsWidth));
    }
    if (isCalendarMode) return Math.max(settingsCalendarEnabled && showClockColumn ? 480 : settingsCalendarEnabled ? 310 : 270, 140 + dualClockExtra, widgetsRowWidth);
    if (fernMode === 'command-center' && isHovered) {
      return Math.max(390 + dualClockExtra + privacyExtra, widgetsRowWidth);
    }
    if (fernMode === 'status' && isHovered) {
      return widgetsRowWidth || (200 + dualClockExtra + privacyExtra);
    }
    if (isMusicMode && isHovered) {
      const baseW = mediaLayout === 'compact'
        ? (isLyricsOpen && settingsLyricsEnabled ? 380 : 300)
        : (isLyricsOpen && settingsLyricsEnabled ? 380 : 340);
      return baseW + privacyExtra;
    }
    if ((showPowerPulse || showLowBatteryPulse || showUpdatePulse) && !isHovered) return 200;

    let w = 140 + dualClockExtra + (agentWings ? (isMusicMode ? 24 : 56) : 0);
    if (isMusicMode) {
      if (settingsVisualizerEnabled && isPlaying) w += 30;
      if (settingsAlbumArtEnabled) w += 30;

      if (isHovered) {
        w += 60;
      }
    }

    w += privacyExtra;

    return w;
  };

  const getDynamicHeight = () => {
    if (!isExpanded || isHidden) {
      return isImpacted ? 28.9 : 44.2;
    }
    if (fernMode === 'agent') {
      const ask = agentActivity?.ask;
      const qs = ask?.questions;
      const step = agentPicks.id === ask?.id ? agentPicks.choices.length : 0;
      const activeQ = qs?.[step] ?? qs?.[0];
      const maxH = activeQ ? 400 : 320;
      if (agentPanelHeight !== null) {
        return Math.min(maxH, Math.max(120, agentPanelHeight));
      }
      const panelW = Math.max(328, getDynamicWidth() - 32);
      const text = activeQ ? activeQ.question : ask?.detail ?? agentActivity?.detail ?? '';
      const charsPerLine = Math.max(32, Math.floor(panelW / 7));
      const lines = Math.min(8, Math.max(1, Math.ceil(text.length / charsPerLine)));
      const chipRows = activeQ
        ? (() => {
            let rows = 1;
            let rowW = 0;
            for (const o of activeQ.options) {
              const chipW = Math.min(panelW, Math.max(48, o.length * 7.2 + 28));
              const extraRows = Math.ceil(chipW / panelW);
              if (extraRows > 1) {
                if (rowW > 0) rows += 1;
                rows += extraRows - 1;
                rowW = panelW;
              } else if (rowW > 0 && rowW + 6 + chipW > panelW) {
                rows += 1;
                rowW = chipW;
              } else {
                rowW = rowW > 0 ? rowW + 6 + chipW : chipW;
              }
            }
            return Math.max(1, rows);
          })()
        : 0;
      if (activeQ) return Math.min(400, 114 + lines * 17 + chipRows * 32);
      const base = ask ? 194 : text ? 168 : 138;
      return Math.min(320, base + Math.max(0, lines - 1) * 16);
    }
    if (fernMode === 'device' && deviceAlert) return 76;
    if (fernMode === 'devices') return 320;
    if (fernMode === 'ai') return aiSizeMode === 'chat' ? 360 : aiSizeMode === 'tall' ? 236 : 214;
    if (fernMode === 'shelf') return shelf.items.length === 0 ? 96 : 176;
    if (fernMode === 'calendar') {
      if (!settingsCalendarEnabled) return 262;
      if (!caldav.connected) return 284;
      const minH = showClockColumn ? 262 : 228;
      return Math.min(356, Math.max(minH, calendarHeight));
    }
    if (fernMode === 'command-center') {
      if (!isHovered) return 36;
      if (showConnections) return Math.min(340, Math.max(132, connectionsHeight));
      const tileRows = Math.ceil(ccResolved.tiles.length / 2);
      const tilesH = tileRows ? tileRows * 42 + (tileRows - 1) * 10 + 14 : 0;
      const buttonsH = ccResolved.buttons.length ? 44 : 0;
      const slidersH = ccResolved.sliders.length ? ccResolved.sliders.length * 22 + (ccResolved.sliders.length - 1) * 12 + 14 : 0;
      return 46 + tilesH + buttonsH + slidersH;
    }
    if (fernMode === 'status') return 36;
    if (isMusicMode && isHovered) {
      const hasProgressBar = (mediaInfo.duration_ms ?? 0) > 0;
      let h = mediaLayout === 'compact' ? (hasProgressBar ? 146 : 126) : 120;
      if (mediaLayout === 'compact' && compactVolumeExpanded) {
        h += 36;
      }
      if (isLyricsOpen && settingsLyricsEnabled) {
        h += 122;
      }
      return h;
    }
    return 36;
  };

  const isCalendarMode = fernMode === 'calendar';

  const isExpandedMusic = isHovered && isMusicMode && !isCalendarMode;
  const isExpandedAi = isHovered && fernMode === 'ai';
  const prevHoveredRef = useRef(false);
  const useSmoothMusicSpring = shouldUseSmoothMusicSpring(prevHoveredRef.current, isExpandedMusic);
  const useSmoothAiSpring = shouldUseSmoothAiSpring(prevHoveredRef.current, isExpandedAi);
  useEffect(() => {
    prevHoveredRef.current = isHovered;
  }, [isHovered]);
  const notchSizeTransition = resolveNotchSizeTransition(useSmoothMusicSpring, useSmoothAiSpring);

  // Close compact media player expansions when notch is unhovered or mode changes
  useEffect(() => {
    if (mediaLayout === 'compact') {
      setCompactVolumeExpanded(false);
    }
  }, [isHovered, mediaLayout, fernMode]);

  const pillWidth = !isReady ? 34 : ((isExpanded || fernMode === "device") && !isHidden ? getDynamicWidth() : (isImpacted ? 39.1 : 30.6));
  const pillHeight = !isReady ? 34 : getDynamicHeight();
  const notchFloating = notchFloatGap > 0;
  const notchFlare = isImpacted && !notchFloating ? 13 : 0;
  const notchTopRadius = isImpacted && !notchFloating ? 0 : 18;
  const maxHalfShift = Math.max(0, (viewportWidth / (scale || 1) - pillWidth) / 2 - 8);
  const desiredOffset = notchOffset / (scale || 1);
  const clampedOffset = Math.max(-maxHalfShift, Math.min(maxHalfShift, desiredOffset));

  useEffect(() => {
    let lastSent = "";
    const updateRect = () => {
      if (!isNotchWindow) return;
      if (!notchEnabled) {
        const key = "0,0,0,0";
        if (key === lastSent) return;
        lastSent = key;
        invoke('update_notch_rect', { rect: { x: 0, y: 0, width: 0, height: 0 } }).catch(() => { lastSent = ""; });
        return;
      }
      if (fernRef.current) {
        const rect = fernRef.current.getBoundingClientRect();
        const card = tourActive ? document.querySelector('.tour-bar')?.getBoundingClientRect() : undefined;
        const left = card ? Math.min(rect.left, card.left) : rect.left;
        const right = card ? Math.max(rect.right, card.right) : rect.right;
        const bottom = card ? Math.max(rect.bottom, card.bottom) : rect.bottom;
        const next = {
          x: Math.round(left),
          y: Math.round(rect.y),
          width: Math.round(right - left),
          height: Math.round(bottom - rect.y)
        };
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const dpr = window.devicePixelRatio;
        const key = `${next.x},${next.y},${next.width},${next.height},${vw}x${vh}@${dpr}`;
        if (key === lastSent) return;
        lastSent = key;
        invoke('update_notch_rect', { rect: next, viewportWidth: vw, viewportHeight: vh, dpr }).catch(() => { lastSent = ""; });
      }
    };

    let lastResizeCall = 0;
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const throttledUpdateRect = () => {
      const now = performance.now();
      const elapsed = now - lastResizeCall;
      if (elapsed >= NOTCH_RECT_RESIZE_THROTTLE_MS) {
        lastResizeCall = now;
        if (resizeTimer) {
          clearTimeout(resizeTimer);
          resizeTimer = null;
        }
        updateRect();
        return;
      }
      if (resizeTimer) return;
      resizeTimer = setTimeout(() => {
        resizeTimer = null;
        lastResizeCall = performance.now();
        updateRect();
      }, NOTCH_RECT_RESIZE_THROTTLE_MS - elapsed);
    };

    updateRect();
    window.addEventListener('resize', throttledUpdateRect);
    const observer = new ResizeObserver(throttledUpdateRect);
    if (fernRef.current) observer.observe(fernRef.current);

    let rafId: number;
    const chaseStart = performance.now();
    const chase = () => {
      throttledUpdateRect();
      if (performance.now() - chaseStart < 700) {
        rafId = requestAnimationFrame(chase);
      }
    };
    rafId = requestAnimationFrame(chase);

    const pollMs = restingInterval(tourActive ? 500 : 3000, rest);
    const poll = pollMs === null ? undefined : setInterval(updateRect, pollMs);

    return () => {
      window.removeEventListener('resize', throttledUpdateRect);
      observer.disconnect();
      if (resizeTimer) clearTimeout(resizeTimer);
      if (poll !== undefined) clearInterval(poll);
      cancelAnimationFrame(rafId);
    };
  }, [isExpanded, isHidden, notchEnabled, notchFloatGap, notchOffset, clampedOffset, windowLabel, scale, tourActive, tourStep, fernMode, ccView, rest, isLyricsOpen, mediaLayout, compactVolumeExpanded]);

  const expandNotch = () => {
    clearTimeout(shelfCollapseTimer.current);
    clearTimeout(keyboardCloseTimer.current);
    setIsHovered(true);
    invoke<AgentActivity[]>("get_agent_sessions")
      .then((list) => {
        if (Array.isArray(list)) setAgentSessions(list);
      })
      .catch(() => {});
    if (!tourActive && fernMode !== 'ai' && !shouldPreserveModeOnHover(fernMode)) {
      const available = availableNotchModes(false);
      const remembered = settingsRememberMode
        ? (rememberedModeRef.current ?? readRememberedPanel(available))
        : null;
      if (agentNeedsYou) {
        setFernMode('agent');
        return 'agent' as const;
      }
      const next = resolveInitialHoverPanel(available, remembered);
      if (next === 'ai') setAiSizeMode(getInitialAiSizeMode());
      setFernMode(next);
      return next;
    }
    return fernMode;
  };

  const collapseNotch = () => {
    if (tourActive) return;
    if (fernMode === 'ai') return;
    if (fernMode === 'shelf' && shelfHoldsOpen()) {
      deferShelfCollapse();
      return;
    }
    setIsHovered(false);
    if (
      fernMode === 'command-center' ||
      fernMode === 'status' ||
      fernMode === 'music' ||
      fernMode === 'calendar' ||
      fernMode === 'shelf'
    ) {
      rememberedModeRef.current = fernMode;
      if (settingsRememberMode) saveRememberedPanel(fernMode);
    }
    const targetMode = mediaInfo.has_media && isPlaying && settingsMusicCompactNotch ? 'music' : 'status';
    if (fernMode === 'music') {
      setFernMode(targetMode);
    } else if (fernMode === 'command-center' || fernMode === 'calendar' || fernMode === 'status' || fernMode === 'shelf' || fernMode === 'agent') {
      if (fernMode === 'agent') notifyAgentPanelCollapsed();
      setUserPickedAgentSession(false);
      setFernMode(targetMode);
    }
  };

  collapseNotchRef.current = collapseNotch;
  shelfHoldsOpenRef.current = shelfHoldsOpen;
  cycleNotchRef.current = () => {
    if (!notchEnabled || tourActive) return;
    clearTimeout(keyboardCloseTimer.current);
    setIsVisible(true);

    let targetMode: string = fernMode;
    if (!isHovered) {
      targetMode = expandNotch();
      if (targetMode === 'ai') {
        setAiFocusToken((n) => n + 1);
        invoke("set_window_keyboard_focus", { enabled: true }).catch(() => {});
      }
    } else {
      const modes = availableNotchModes();
      if (modes.length > 0) {
        const idx = (modes as readonly string[]).indexOf(fernMode);
        const next = modes[(idx + 1) % modes.length];
        targetMode = next;
        manualMusicRef.current = next === 'music';
        if (next === 'ai') setAiSizeMode(getInitialAiSizeMode());
        if (fernMode === 'agent') notifyAgentPanelCollapsed();
        setFernMode(next);
        if (next === 'ai') {
          setAiFocusToken((n) => n + 1);
          invoke("set_window_keyboard_focus", { enabled: true }).catch(() => {});
        }
      }
    }

    if (targetMode !== 'ai') {
      keyboardCloseTimer.current = setTimeout(async () => {
        const shouldKeepOpen = () =>
          fernModeRef.current === 'ai' ||
          tourActiveRef.current ||
          showConnectionsRef.current ||
          (fernModeRef.current === 'shelf' && shelfHoldsOpenRef.current());
        if (shouldKeepOpen()) return;
        const over = await invoke<boolean>('pointer_over_notch').catch(() => false);
        if (over || shouldKeepOpen()) return;
        collapseNotchRef.current();
      }, 5000);
    }
  };




  return (
    <div className="screen" style={{ overflow: 'hidden' }}>
      {/* Screen Corners (Top) */}
      <AnimatePresence>
        {isVisible && settingsCornersEnabled && notchEnabled && (
          <>
            <motion.div
              className="screen-corner top-left"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, filter: "blur(0px)" }}
              exit={{ opacity: 0, filter: "blur(10px)" }}
            />
            <motion.div
              className="screen-corner top-right"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, filter: "blur(0px)" }}
              exit={{ opacity: 0, filter: "blur(10px)" }}
            />
          </>
        )}
      </AnimatePresence>

      <div style={{ zoom: scale, width: '100%', display: notchEnabled ? 'flex' : 'none', justifyContent: 'center', position: 'relative', left: clampedOffset }}>
        <motion.div
          ref={fernRef}
          className={`fern ${isHovered || fernMode === 'agent' ? 'expanded' : ''} ${isImpacted ? 'is-impacted' : ''} ${notchFloating ? 'notch-floating' : ''} ${isHidden ? 'fern-hidden' : ''}`}
          onMouseEnter={() => setIsNotchHovered(true)}
        onMouseLeave={() => setIsNotchHovered(false)}
        onWheel={handleWheel}
        initial={{ y: 250, width: 30.6, height: 44.2, borderTopLeftRadius: 18, borderTopRightRadius: 18, borderBottomLeftRadius: 18, borderBottomRightRadius: 18, scaleX: 1, scaleY: 1, opacity: 0 }}
        animate={{
          y: !isReady ? 250 : (isHidden ? -(100 + notchFloatGap) : 0),
          width: pillWidth,
          height: pillHeight,
          opacity: isReady && isVisible ? 1 : 0,
          scaleX: 1,
          scaleY: 1,
          borderTopLeftRadius: notchTopRadius,
          borderTopRightRadius: notchTopRadius,
          borderBottomLeftRadius: isCalendarMode ? 28 : 18,
          borderBottomRightRadius: isCalendarMode ? 28 : 18,
          pointerEvents: 'auto'
        }}
        onClickCapture={(e) => {
          if (!openOnClick || isHovered || isTimerFinished) return;
          if ((e.target as HTMLElement | null)?.closest('button')) return;
          e.stopPropagation();
          expandNotch();
        }}
        onClick={(e) => {
          e.stopPropagation();
        }}
        onHoverStart={() => {
          clearTimeout(shelfCollapseTimer.current);
          clearTimeout(keyboardCloseTimer.current);
          if (!openOnClick) expandNotch();
        }}
        onHoverEnd={() => {
          if (tourActive) return;
          if (fernMode === 'ai') return;
          if (fernMode === 'shelf' && shelfHoldsOpen()) {
            deferShelfCollapse();
            return;
          }
          if (openOnClick && !isHovered) return;
          collapseNotch();
        }}
        style={{ originY: 0, marginTop: notchFloatGap, ...musicTint }}
        transition={{
          width: notchSizeTransition.width,
          height: notchSizeTransition.height,
          y: { type: "spring", stiffness: 550, damping: 45, mass: 0.8, restDelta: 0.001 },
          opacity: { duration: 0.2 },
          borderTopLeftRadius: { type: "spring", stiffness: 1000, damping: 40 },
          borderTopRightRadius: { type: "spring", stiffness: 1000, damping: 40 },
          borderBottomLeftRadius: { type: "spring", stiffness: 1000, damping: 40 },
          borderBottomRightRadius: { type: "spring", stiffness: 1000, damping: 40 },
          default: { type: "spring", stiffness: 500, damping: 30, mass: 1 }
        }}
      >
        {/* Privacy Aura (SVG halo tracing notch flares and bottom perimeter) */}
        {privacyAuraEnabled && (micActive || camActive) && (
          <PrivacyAura
            flare={notchFlare}
            radius={isCalendarMode ? 28 : 18}
            type={camActive && micActive ? "both" : camActive ? "cam" : "mic"}
          />
        )}

        {widgetTip && isHovered && <div key={widgetTip} className="widget-tip">{widgetTip}</div>}

        <AnimatePresence mode="wait">
          {isExpanded && (
            <motion.div
              key="fern-content"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.1 }}
              style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', position: 'relative', zIndex: 1, borderRadius: 'inherit', overflow: tourActive ? 'visible' : 'hidden' }}
            >
              <div style={{ width: 'calc(100% - 24px)', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', position: 'relative' }}>
              {/* Direct conditional render (no outer AnimatePresence mode="wait") so nested
                  AnimatePresence instances inside CompactMediaPlayer can never deadlock unmount. */}
              {isHovered && isMusicMode && !isCalendarMode ? (
                <motion.div
                  key="expanded-music"
                  className="expanded-music-container"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={PANEL_ENTER_TRANSITION}
                >
                    {mediaLayout === 'compact' ? (
                      <CompactMediaPlayer
                        mediaInfo={mediaInfo}
                        albumArtUrl={albumArtUrl}
                        albumArtKey={albumArtKey}
                        isPlaying={isPlaying}
                        volume={displayVolume}
                        volumeExpanded={compactVolumeExpanded}
                        onVolumeExpandedChange={setCompactVolumeExpanded}
                        onTogglePlayPause={togglePlayPause}
                        onVolumeChange={handleVolumeChange}
                        prevFront={prevFront}
                        prevBack={prevBack}
                        nextFront={nextFront}
                        nextBack={nextBack}
                        onAnimatePrev={animatePrev}
                        onAnimateNext={animateNext}
                        lyrics={lyrics}
                        lyricsLoading={lyricsLoading}
                        lyricsEnabled={settingsLyricsEnabled}
                        isLyricsOpen={isLyricsOpen && settingsLyricsEnabled}
                        onLyricsToggle={(open) => {
                          setIsLyricsOpen(open);
                          localStorage.setItem("fern-notch-lyrics-open", String(open));
                        }}
                        canSeekLyrics={settingsLyricsSeekEnabled}
                        onLayoutChange={(layout) => {
                          setMediaLayout(layout);
                          localStorage.setItem("fern-media-layout", layout);
                          window.dispatchEvent(new CustomEvent("settings-changed", { detail: { key: "media-layout", value: layout } }));
                        }}
                      />
                    ) : (
                    <div className="classic-player-wrap">
                      <div className="compact-premium-layout">
                        <div className="album-art-section">
                          <motion.div
                            className="premium-album-art"
                            whileHover={{ scale: 1.05 }}
                            whileTap={{ scale: 0.95 }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setMediaLayout('compact');
                              localStorage.setItem("fern-media-layout", "compact");
                              window.dispatchEvent(new CustomEvent("settings-changed", { detail: { key: "media-layout", value: "compact" } }));
                            }}
                            style={{ cursor: 'pointer' }}
                          >
                            <AnimatePresence mode="wait" initial={false}>
                              {albumArtUrl ? (
                                <motion.img
                                  key={`art-${albumArtKey}`}
                                  src={albumArtUrl}
                                  alt={t("media.art")}
                                  initial={{ rotateY: 90, opacity: 0 }}
                                  animate={{ rotateY: 0, opacity: 1 }}
                                  exit={{ rotateY: -90, opacity: 0 }}
                                  transition={{ duration: 0.3, ease: "easeInOut" }}
                                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                />
                              ) : (
                                <motion.div
                                  key="placeholder"
                                  className="art-placeholder-mini"
                                  initial={{ rotateY: 90, opacity: 0 }}
                                  animate={{ rotateY: 0, opacity: 1 }}
                                  exit={{ rotateY: -90, opacity: 0 }}
                                  transition={{ duration: 0.3, ease: "easeInOut" }}
                                >
                                  <MusicNoteIcon size={32} className="music-placeholder-svg" />
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </motion.div>
                        </div>

                        <div className="metadata-controls-section-middle">
                          <div className="track-header-row">
                            <div className="track-info-middle">
                              <TitleMarquee title={mediaInfo.title} />
                              <span className="premium-artist">{mediaInfo.artist}</span>
                            </div>
                            <div className="header-visualizer-wrap">
                              {settingsLyricsEnabled && (
                                <button
                                  className={`music-calendar-btn music-lyrics-btn${isLyricsOpen ? ' active' : ''}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const next = !isLyricsOpen;
                                    setIsLyricsOpen(next);
                                    localStorage.setItem("fern-notch-lyrics-open", String(next));
                                  }}
                                  title={t("media.lyrics")}
                                  aria-label={t("media.lyrics")}
                                >
                                  <Mic2 size={15} strokeWidth={1.8} />
                                </button>
                              )}
                              <div className="header-visualizer">
                                <Visualizer isPlaying={isPlaying} bars={5} height={18} />
                              </div>
                            </div>
                          </div>

                          <div className="controls-row-sleek">
                            <motion.button
                              className="sleek-btn previous-btn"
                              onClick={(e) => { e.stopPropagation(); animatePrev(); }}
                              whileHover={{ scale: 1.2 }}
                              whileTap={{ scale: 0.9 }}
                              transition={{ type: "spring", stiffness: 400, damping: 25 }}
                            >
                              <div style={{ position: 'relative', width: 32, height: 16, overflow: 'hidden' }}>
                                <motion.div animate={prevBack} style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <SkipBackIcon size={32} />
                                </motion.div>
                                <motion.div animate={prevFront} style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <SkipBackIcon size={32} />
                                </motion.div>
                              </div>
                            </motion.button>

                            <motion.button
                              className="sleek-btn play-pause-btn-floating"
                              onClick={(e) => { e.stopPropagation(); togglePlayPause(); }}
                              whileHover={{ scale: 1.2 }}
                              whileTap={{ scale: 0.95 }}
                              transition={{ type: "spring", stiffness: 400, damping: 25 }}
                            >
                              <AnimatePresence mode="wait" initial={false}>
                                <motion.div
                                  key={isPlaying ? "pause" : "play"}
                                  initial={{ opacity: 0, scale: 0.8 }}
                                  animate={{ opacity: 1, scale: 1 }}
                                  exit={{ opacity: 0, scale: 0.8 }}
                                  transition={{ duration: 0.15 }}
                                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                                >
                                  {isPlaying ? <PauseIcon size={26} /> : <PlayIcon size={26} />}
                                </motion.div>
                              </AnimatePresence>
                            </motion.button>

                            <motion.button
                              className="sleek-btn next-btn"
                              onClick={(e) => { e.stopPropagation(); animateNext(); }}
                              whileHover={{ scale: 1.2 }}
                              whileTap={{ scale: 0.9 }}
                              transition={{ type: "spring", stiffness: 400, damping: 25 }}
                            >
                              <div style={{ position: 'relative', width: 32, height: 16, overflow: 'hidden' }}>
                                <motion.div animate={nextBack} style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <SkipForwardIcon size={32} />
                                </motion.div>
                                <motion.div animate={nextFront} style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <SkipForwardIcon size={32} />
                                </motion.div>
                              </div>
                            </motion.button>
                          </div>

                          <div className="volume-slider-container" onWheel={handleVolumeWheel}>
                            <button className="volume-end-btn" onClick={(e) => { e.stopPropagation(); handleVolumeChange(0); }} onPointerDown={(e) => e.stopPropagation()} aria-label={t("cc.volume")}><VolumeLowIcon size={14} style={{ opacity: 0.65 }} /></button>
                            <div className="slider-track-premium">
                              <input
                                type="range"
                                min="0"
                                max="1"
                                step="0.01"
                                value={displayVolume}
                                onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => e.stopPropagation()}
                                className="premium-slider"
                              />
                              <div className="slider-progress-fill" style={{ width: `${displayVolume * 100}%` }} />
                            </div>
                            <button className="volume-end-btn" onClick={(e) => { e.stopPropagation(); handleVolumeChange(1); }} onPointerDown={(e) => e.stopPropagation()} aria-label={t("cc.volume")}><VolumeHighIcon size={16} style={{ opacity: 0.65 }} /></button>
                          </div>
                        </div>
                      </div>

                      <div className="cmp-lyrics-slot">
                        <AnimatePresence initial={false}>
                          {isLyricsOpen && settingsLyricsEnabled && (
                            <motion.div
                              className="cmp-lyrics-drawer"
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1, transition: { duration: 0.16, delay: 0.06, ease: "easeOut" } }}
                              exit={{ opacity: 0, transition: { duration: 0.1, ease: "easeIn" } }}
                            >
                              <LiveSyncedLyricsView
                                media={mediaInfo}
                                isPlaying={isPlaying}
                                lyrics={lyrics}
                                loading={lyricsLoading}
                                canSeek={settingsLyricsSeekEnabled}
                              />
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>
                    )}
                  </motion.div>
                ) : (
                  <motion.div
                    key="standard-view-group"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, transition: { duration: 0.1 } }}
                    transition={{ duration: 0.14, ease: "easeOut" }}
                    style={{ width: '100%', flexShrink: 0 }}
                  >
                    <div className="main-row" style={fernMode === "device" || deviceAlertOnScreen ? { visibility: "hidden" } : undefined}>
                      <AnimatePresence mode="wait">
                        {(showPowerPulse || showLowBatteryPulse || showUpdatePulse) && !isHovered ? (
                          showUpdatePulse ? (
                            <motion.div
                              key="update-pulse-view"
                              initial={{ opacity: 0, scale: 0.95, filter: "blur(4px)" }}
                              animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
                              exit={{ opacity: 0, scale: 1.05, filter: "blur(4px)" }}
                              className="power-pulse-content"
                            >
                              <GreenDownArrowIcon />
                              <span className="label" style={{ color: "#32D74B" }}>
                                {t("battery.updateAvailable")}
                              </span>
                            </motion.div>
                          ) : (
                            <motion.div
                              key="pulse-view"
                              initial={{ opacity: 0, scale: 0.95, filter: "blur(4px)" }}
                              animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
                              exit={{ opacity: 0, scale: 1.05, filter: "blur(4px)" }}
                              className="power-pulse-content"
                            >
                              {updateAvailable && <GreenDownArrowIcon />}
                              <BatteryIcon charging={isCharging} level={batteryLevel} threshold={lowBatteryThreshold} />
                              <span className="label" style={{ color: showLowBatteryPulse ? "#FF453A" : "inherit" }}>
                                {showLowBatteryPulse ? t("battery.low") : (isCharging ? t("battery.charging") : t("battery.onBatteryTitle"))} • {batteryLevel}%
                              </span>
                            </motion.div>
                          )
                        ) : (
                          <motion.div
                            key="standard-view"
                            className="main-row-inner"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                          >
                            {/* Left: update activity (takes priority), visualizer (music), or weather (command-center, calendar) */}
                            <div className="side-content left">
                              {agentWings && agentActivity ? (
                                <AgentLeft activity={agentActivity} dot={false} count={agentSessions.length} />
                              ) : updateAvailable && showUpdateIndicator ? (
                                <AnimatePresence>
                                  <motion.div
                                    key="update-activity"
                                    initial={{ scale: 0.8, opacity: 0 }}
                                    animate={{ scale: 1, opacity: 1 }}
                                    exit={{ scale: 0.8, opacity: 0 }}
                                  >
                                    <UpdateActivity />
                                  </motion.div>
                                </AnimatePresence>
                              ) : isMusicMode && settingsVisualizerEnabled ? (
                                <AnimatePresence>
                                  {settingsVisualizerEnabled && (
                                    <motion.div
                                      key="visualizer"
                                      initial={{ scale: 0.8, opacity: 0 }}
                                      animate={{ scale: 1, opacity: 1 }}
                                      exit={{ scale: 0.8, opacity: 0 }}
                                    >
                                      <Visualizer isPlaying={isPlaying} />
                                    </motion.div>
                                  )}
                                </AnimatePresence>
                              ) : (!isMusicMode && isHovered && statusWidgets.left.length > 0) ? (
                                <motion.div
                                  key="left-widgets"
                                  className="passive-features-group"
                                  initial={{ opacity: 0 }}
                                  animate={{ opacity: 1 }}
                                  exit={{ opacity: 0 }}
                                  transition={{ duration: 0.18, delay: 0.08 }}
                                >
                                  {statusWidgets.left.map(renderStatusWidget)}
                                </motion.div>
                              ) : null}
                            </div>

                            {/* Center - Time (always visible) */}
                            <div className="time-center">
                              {showDate && datePosition === "left" && (
                                <span className="time-date left" onClick={toggleCalendarMode}>{dateText}</span>
                              )}
                              <div
                                className={`time-flip-container${showDate && !batteryLow ? ' tight' : ''}`}
                                onClick={toggleCalendarMode}
                                style={
                                  batteryLow
                                    ? { minWidth: Math.max(96, Math.ceil(t("battery.low").length * 10), dualClockSize?.main ?? 0) }
                                    : !showDate && dualClockSize
                                      ? { minWidth: dualClockSize.main }
                                      : undefined
                                }
                              >
                                {showDate && !batteryLow && (
                                  <span className="time-sizer" aria-hidden="true">
                                    {isCompactTimerVisible || isTimerFinished
                                      ? (isTimerRunning || isTimerFinished
                                          ? formatTimerTime(timerSeconds)
                                          : <StopwatchReadout base={stopwatch.base} startedAt={stopwatch.startedAt} precise={false} />)
                                      : <TimeDisplay hour12={!timeFormat24h} />}
                                  </span>
                                )}
                                <AnimatePresence initial={false}>
                                  {isCompactTimerVisible || isTimerFinished ? (
                                    <motion.span
                                      key="timer"
                                      className={`time compact-timer ${isTimerFinished ? 'timer-finished' : ''}`}
                                      initial={{ rotateX: -90, opacity: 0 }}
                                      animate={{ rotateX: 0, opacity: 1 }}
                                      exit={{ rotateX: 90, opacity: 0 }}
                                      transition={{ type: "spring", stiffness: 600, damping: 30 }}
                                    >
                                      {isTimerRunning || isTimerFinished
                                        ? formatTimerTime(timerSeconds)
                                        : <StopwatchReadout base={stopwatch.base} startedAt={stopwatch.startedAt} precise={false} />}
                                    </motion.span>
                                  ) : batteryLow ? (
                                    <motion.span
                                      key="low-battery"
                                      className="time low-battery-text"
                                      initial={{ rotateX: -90, opacity: 0 }}
                                      animate={{ rotateX: 0, opacity: 1 }}
                                      exit={{ rotateX: 90, opacity: 0 }}
                                      transition={{ type: "spring", stiffness: 600, damping: 30 }}
                                    >
                                      {t("battery.low")}
                                    </motion.span>
                                  ) : (
                                    <motion.span
                                      key="clock"
                                      className="time"
                                      initial={{ rotateX: -90, opacity: 0 }}
                                      animate={{ rotateX: 0, opacity: 1 }}
                                      exit={{ rotateX: 90, opacity: 0 }}
                                      transition={{ type: "spring", stiffness: 600, damping: 30 }}
                                    >
                                      <TimeDisplay hour12={!timeFormat24h} />
                                    </motion.span>
                                  )}
                                </AnimatePresence>
                              </div>
                              {showDualClock && (
                                <div className="time-secondary" onClick={toggleCalendarMode} data-tooltip={dualClockTooltip}>
                                  <span className="time-secondary-label">{dualClockLabel}</span>
                                  <span className="time-secondary-value">{dualClock.dual}</span>
                                  {dualClock.shift !== 0 && <span className="time-secondary-shift">{dayShiftLabel(dualClock.shift)}</span>}
                                </div>
                              )}
                              {showDate && datePosition === "right" && (
                                <span className="time-date right" onClick={toggleCalendarMode}>{dateText}</span>
                              )}
                            </div>

                              {/* Right: album art (music) or battery (command-center, calendar) */}
                            <div className="side-content right">
                              {isMusicMode && settingsAlbumArtEnabled ? (
                                <AnimatePresence mode="wait">
                                  <motion.div
                                    key="album-art"
                                    className="album-art-glow-wrapper"
                                    initial={{ opacity: 0, scale: 0.8 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    exit={{ opacity: 0, y: -20, scale: 0.8, filter: "blur(8px)" }}
                                    transition={{ duration: 0.12 }}
                                  >
                                    {albumArtUrl && settingsCompactGlowEnabled && (
                                      <img
                                        src={albumArtUrl}
                                        alt=""
                                        className="album-art-glow-bg"
                                        draggable={false}
                                      />
                                    )}
                                    <button
                                      className={`album-art${isHovered ? ' album-art-large' : ''}${!isPlaying ? ' paused' : ''}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        togglePlayPause();
                                      }}
                                      onDoubleClick={(e) => {
                                        e.stopPropagation();
                                        skipNext();
                                      }}
                                      onContextMenu={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        skipPrevious();
                                      }}
                                    >
                                      <div className="album-art-inner">
                                        <AnimatePresence mode="wait" initial={false}>
                                          {albumArtUrl ? (
                                            <motion.img
                                              key={`compact-art-${albumArtKey}`}
                                              src={albumArtUrl}
                                              alt={t("media.art")}
                                              draggable={false}
                                              initial={{ rotateY: 90, opacity: 0 }}
                                              animate={{ rotateY: 0, opacity: 1 }}
                                              exit={{ rotateY: -90, opacity: 0 }}
                                              transition={{ duration: 0.25, ease: "easeInOut" }}
                                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                            />
                                          ) : (
                                            <motion.div
                                              key="compact-placeholder"
                                              className="album-art-placeholder"
                                              initial={{ rotateY: 90, opacity: 0 }}
                                              animate={{ rotateY: 0, opacity: 1 }}
                                              exit={{ rotateY: -90, opacity: 0 }}
                                              transition={{ duration: 0.25, ease: "easeInOut" }}
                                            >
                                              <MusicNoteIcon className="music-placeholder-svg-small" />
                                          </motion.div>
                                        )}
                                      </AnimatePresence>
                                      <div className="album-art-overlay">
                                        <div className="control-icon-small">
                                          {isPlaying ? <PauseIcon /> : <PlayIcon />}
                                        </div>
                                      </div>
                                    </div>
                                  </button>
                                  </motion.div>
                                </AnimatePresence>
                              ) : (!isMusicMode && isHovered && statusWidgets.right.length > 0) ? (
                                <motion.div
                                  key="right-widgets"
                                  className="passive-features-group"
                                  initial={{ opacity: 0 }}
                                  animate={{ opacity: 1 }}
                                  exit={{ opacity: 0 }}
                                  transition={{ duration: 0.18, delay: 0.08 }}
                                >
                                  {statusWidgets.right.map(renderStatusWidget)}
                                </motion.div>
                              ) : null}

                              {/* Meeting & Privacy Indicators (Privacy Dots & Mute Badge) */}
                              {((privacyAuraEnabled && (micActive || camActive)) || isMicMuted) && (
                                <div className="privacy-indicators-inline">
                                  {isMicMuted && (
                                    <button
                                      className="privacy-mute-badge"
                                      title={t("meeting.micHotkey") + " (Muted - Click to unmute)"}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        invoke("toggle_microphone_mute").catch(() => {});
                                      }}
                                    >
                                      <MicOff size={11} strokeWidth={2.5} color="#ef4444" />
                                    </button>
                                  )}
                                  {privacyAuraEnabled && camActive && (
                                    <div className="privacy-dot cam" title="Camera active" />
                                  )}
                                  {privacyAuraEnabled && micActive && (
                                    <div className="privacy-dot mic" title="Microphone active" />
                                  )}
                                </div>
                              )}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  </motion.div>
                )}

              {/* Command Center Panel */}
              <AnimatePresence>
                {fernMode === 'command-center' && (
                  <motion.div
                    key="command-center"
                    className="command-center-content-minimal"
                    onClick={e => e.stopPropagation()}
                    onWheel={e => {
                      if (showConnections || ccView !== 'main') e.stopPropagation();
                    }}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={PANEL_EXIT}
                    transition={{ type: "spring", stiffness: 400, damping: 30, delay: 0.12 }}
                  >
                    
                    {ccView === 'devices' && (
                      <div className="cv-root" onClick={(e) => e.stopPropagation()}>
                        <div className="cv-header">
                          <button className="cv-back" onClick={() => setCcView('main')} aria-label={t("common.back")}>
                            <ChevronLeft size={16} />
                          </button>
                          <span className="cv-title">{t("devices.title")}</span>
                        </div>
                        <ConnectedDevicesPanel
                          data={connectedDevices}
                          height={280}
                          buds={budsById}
                          lowThreshold={20}
                        />
                      </div>
                    )}

                    {showConnections && (
                      <ConnectionsView
                        kind={ccView as "wifi" | "bluetooth" | "audio"}
                        onBack={() => setCcView('main')}
                        onContentHeight={setConnectionsHeight}
                        tip={tip}
                        onOpenWindowsSettings={() => { invoke(ccView === 'wifi' ? 'open_wifi_settings' : ccView === 'audio' ? 'open_sound_settings' : 'open_bluetooth_settings'); }}
                      />
                    )}

                    <div style={{ display: showConnections ? 'none' : 'contents' }}>
                    {/* Pills Grid */}
                    <div className="cc-pills-grid" style={ccResolved.tiles.length ? undefined : { display: 'none' }}>
                      {/* Wi-Fi Pill */}
                      <div
                        className={`cc-pill-tile ${showLan || wifiEnabled ? 'active' : ''}`}
                        style={ccStyle("tiles", "network")}
                        {...tip(t(showLan ? "cc.tip.ethernet" : "cc.tip.wifi"))}
                        onClick={(e) => { e.stopPropagation(); if (showLan) invoke('open_ethernet_settings'); else toggleWifi(); }}
                        onContextMenu={handleWifiRightClick}
                      >
                        <div className="cc-pill-icon-wrapper">
                          {showLan ? <EthernetIcon /> : <WifiIcon enabled={wifiEnabled} connected={wifiConnected} />}
                        </div>
                        <div className="cc-pill-info">
                          <span className="cc-pill-title">{showLan ? t('cc.ethernet') : t('cc.wifi')}</span>
                          <span className="cc-pill-status">{showLan ? t('connections.connected') : wifiStatus === null ? '…' : !wifiEnabled ? t('common.off') : wifiConnected ? t('connections.connected') : t('cc.notConnected')}</span>
                        </div>
                        {!settingsLegacyMode && !showLan && (
                          <span className="cc-pill-more" {...tip(t("cc.networks"))} onClick={(e) => { e.stopPropagation(); setCcView('wifi'); }}>›</span>
                        )}
                      </div>

                      {/* Dock Mode Pill */}
                      <div
                        className={`cc-pill-tile ${dockMode === 'fixed' ? 'active' : ''}`}
                        style={ccStyle("tiles", "dock-mode")}
                        {...tip(t("cc.tip.dockMode"))}
                        onClick={toggleDockModeSetting}
                      >
                        <div className="cc-pill-icon-wrapper">
                          <DockIcon />
                        </div>
                        <div className="cc-pill-info">
                          <span className="cc-pill-title">{t("cc.dockMode")}</span>
                          <span className="cc-pill-status">{dockMode === 'fixed' ? t('common.fixed') : dockMode === 'smart' ? t('common.smart') : t('common.peek')}</span>
                        </div>
                      </div>

                      {/* Bluetooth Pill */}
                      <div
                        className={`cc-pill-tile ${bluetoothEnabled ? 'active' : ''}`}
                        style={ccStyle("tiles", "bluetooth")}
                        {...tip(t("cc.tip.bluetooth"))}
                        onClick={(e) => { e.stopPropagation(); toggleBluetooth(); }}
                        onContextMenu={handleBluetoothRightClick}
                      >
                        <div className="cc-pill-icon-wrapper">
                          <BluetoothIcon />
                        </div>
                        <div className="cc-pill-info">
                          <span className="cc-pill-title">{t("cc.bluetooth")}</span>
                          <span className="cc-pill-status">{bluetoothEnabled ? t('common.on') : t('common.off')}</span>
                        </div>
                        {!settingsLegacyMode && (
                          <span className="cc-pill-more" {...tip(t("cc.devices"))} onClick={(e) => { e.stopPropagation(); setCcView('bluetooth'); }}>›</span>
                        )}
                      </div>

                      {/* Notch Mode Pill */}
                      <div
                        className={`cc-pill-tile ${notchMode === 'fixed' ? 'active' : ''}`}
                        style={ccStyle("tiles", "notch-mode")}
                        {...tip(t("cc.tip.notchMode"))}
                        onClick={toggleNotchModeSetting}
                      >
                        <div className="cc-pill-icon-wrapper">
                          <NotchIcon />
                        </div>
                        <div className="cc-pill-info">
                          <span className="cc-pill-title">{t("cc.notchMode")}</span>
                          <span className="cc-pill-status">{notchMode === 'fixed' ? t('common.fixed') : notchMode === 'smart' ? t('common.smart') : t('common.peek')}</span>
                        </div>
                      </div>
                    </div>

                    {/* Circular Actions Row */}
                    <div className="cc-circular-actions-row" style={ccResolved.buttons.length ? undefined : { display: 'none' }}>
                      <button
                        className={`cc-circular-btn ${dndActive ? 'active' : ''}`}
                        style={ccStyle("buttons", "dnd")}
                        {...tip(t("cc.dnd"))}
                        onClick={(e) => { e.stopPropagation(); setDndActive(prev => !prev); }}
                      >
                        <MoonIcon />
                      </button>
                      <button
                        className={`cc-circular-btn ${batterySaverEnabled ? 'active' : ''}`}
                        style={ccStyle("buttons", "battery-saver")}
                        {...tip(t("cc.batterySaver"))}
                        onClick={(e) => { e.stopPropagation(); openBatterySaverSettings(); }}
                      >
                        <BatterySaverIcon />
                      </button>
                      <button
                        className="cc-circular-btn"
                        style={ccStyle("buttons", "tray")}
                        {...tip(t("cc.tray"))}
                        onClick={(e) => { e.stopPropagation(); invoke("open_tray_window"); }}
                      >
                        <TrayIcon />
                      </button>
                      <button
                        className="cc-circular-btn"
                        style={ccStyle("buttons", "notifications")}
                        {...tip(t("cc.notifications"))}
                        onClick={(e) => { e.stopPropagation(); invoke("open_notification_center"); }}
                      >
                        <BellIcon />
                      </button>
                      <button
                        className="cc-circular-btn"
                        style={ccStyle("buttons", "settings")}
                        {...tip(t("cc.settings"))}
                        onClick={(e) => { e.stopPropagation(); openSettingsWindow(); }}
                      >
                        <SettingsIcon />
                      </button>
                      <button
                        className="cc-circular-btn"
                        style={ccStyle("buttons", "restart")}
                        {...tip(t("general.restart"))}
                        onClick={(e) => { e.stopPropagation(); invoke("restart_fern"); }}
                      >
                        <ReloadIcon />
                      </button>
                    </div>

                    {/* Classic Sliders Area */}
                    <div className="cc-classic-sliders-area" style={ccResolved.sliders.length ? undefined : { display: 'none' }}>
                      {/* Volume Slider */}
                      <div className="cc-classic-slider-row" style={ccStyle("sliders", "volume")} onWheel={handleVolumeWheel}>
                        <div
                          className={`cc-classic-slider-label${settingsLegacyMode ? '' : ' clickable'}`}
                          {...(settingsLegacyMode ? {} : tip(t('cc.outputDevice')))}
                          onClick={settingsLegacyMode ? undefined : (e) => { e.stopPropagation(); setCcView('audio'); }}
                        >
                          <VolumeLevelIcon level={displayVolume} size={14} style={{ opacity: 0.5 }} />
                          <span>{t("cc.volume")}</span>
                          {!settingsLegacyMode && <span className="cc-label-more">›</span>}
                        </div>
                        <div className="cc-classic-slider-track">
                          <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.01"
                            value={displayVolume}
                            onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                            className="cc-classic-input"
                          />
                          <div className="cc-classic-fill" style={{ width: `${displayVolume * 100}%` }} />
                        </div>
                        <span
                          className="cc-classic-percentage"
                          style={{ cursor: "pointer" }}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleVolumeChange(displayVolume === 0 ? 1 : 0);
                          }}
                          {...tip(displayVolume === 0 ? "100%" : "0%")}
                        >
                          {Math.round(displayVolume * 100)}%
                        </span>
                      </div>

                      {/* Brightness Slider */}
                      <div className="cc-classic-slider-row" style={ccStyle("sliders", "brightness")} onWheel={handleBrightnessWheel}>
                        <div className="cc-classic-slider-label" {...tip(t("cc.tip.brightness"))}>
                          <BrightnessIcon level={currentBrightness} />
                          <span>{t("cc.brightness")}</span>
                        </div>
                        <div className="cc-classic-slider-track">
                          <input
                            type="range"
                            min="0"
                            max="100"
                            step="1"
                            value={currentBrightness}
                            onChange={(e) => handleBrightnessChange(parseInt(e.target.value))}
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                            className="cc-classic-input"
                          />
                          <div className="cc-classic-fill" style={{ width: `${currentBrightness}%` }} />
                        </div>
                        <span className="cc-classic-percentage">{currentBrightness}%</span>
                      </div>
                    </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Device alert: a device connected or disconnected */}
              <AnimatePresence
                onExitComplete={() => setDeviceAlertOnScreen(deviceAlertRef.current !== null)}
              >
                {fernMode === "device" && deviceAlert && (
                  <motion.div
                    key="device-alert"
                    className="device-alert"
                    onClick={(e) => {
                      e.stopPropagation();
                      const usb = deviceAlert.usb;
                      if (deviceAlertTimerRef.current) {
                        clearTimeout(deviceAlertTimerRef.current);
                        deviceAlertTimerRef.current = null;
                      }
                      deviceAlertQueueRef.current = [];
                      setDeviceAlert(null);
                      if (usb) return;
                      setIsHovered(true);
                      setFernMode("command-center");
                      setCcView("devices");
                    }}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, filter: "blur(4px)", transition: { duration: 0.12 } }}
                    transition={{ duration: 0.2 }}
                  >
                    <DeviceArt
                      art={deviceAlert.art}
                      phase={deviceAlert.connected ? "play" : "leave"}
                      runId={deviceAlert.runId}
                      size={60}
                    />
                    <div className="device-alert-text">
                      <span className="device-alert-name">{deviceAlert.name}</span>
                      <span className="device-alert-status">
                        {deviceAlertStatus(deviceAlert.art, deviceAlert.connected, deviceAlert.usb)}
                      </span>
                    </div>
                    {deviceAlert.connected && deviceAlert.buds ? (
                      <DeviceBudsBattery buds={deviceAlert.buds} />
                    ) : (
                      deviceAlert.connected &&
                      deviceAlert.battery !== null && <DeviceBatteryRing level={deviceAlert.battery} />
                    )}
                  </motion.div>
                )}
              </AnimatePresence>

              <AnimatePresence>
                {fernMode === 'shelf' && (
                  <motion.div
                    key="shelf"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={PANEL_EXIT}
                    transition={PANEL_ENTER_TRANSITION}
                  >
                    <NotchShelf
                      items={shelf.items}
                      onReorder={shelf.reorder}
                      onRemove={shelf.remove}
                      onClear={shelf.clear}
                      onDragOutStart={() => {
                        clearTimeout(shelfCollapseTimer.current);
                        shelfDrag.current.active = true;
                      }}
                      onDragOutEnd={() => {
                        shelfDrag.current = { active: false, until: Date.now() + 2500 };
                        deferShelfCollapse();
                      }}
                    />
                  </motion.div>
                )}
              </AnimatePresence>

              <AnimatePresence>
                {fernMode === 'ai' && (
                  <motion.div
                    key="ai-chat"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={PANEL_EXIT}
                    transition={AI_PANEL_ENTER_TRANSITION}
                    style={{
                      position: 'absolute',
                      top: 36,
                      left: 0,
                      width: '100%',
                      height: Math.max(0, pillHeight - 36),
                      zIndex: 2,
                      willChange: 'opacity',
                    }}
                  >
                    <NotchAiChat
                      autoFocusToken={aiFocusToken}
                      onFocusChange={(focused) => {
                        aiInputFocusedRef.current = focused;
                      }}
                      onBusyChange={(busy) => {
                        aiBusyRef.current = busy;
                      }}
                      onSizeModeChange={setAiSizeMode}
                      onTooltip={setWidgetTip}
                      onEscape={() => {
                        aiInputFocusedRef.current = false;
                        setWidgetTip(null);
                        setIsHovered(false);
                        const targetMode = mediaInfo.has_media && isPlaying && settingsMusicCompactNotch ? 'music' : 'status';
                        setFernMode(targetMode);
                      }}
                    />
                  </motion.div>
                )}
              </AnimatePresence>

              <AnimatePresence>
                {tourActive && (
                  <motion.div
                    key="tour"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, transition: { duration: 0.1 } }}
                    transition={{ type: "spring", stiffness: 400, damping: 30 }}
                  >
                    <NotchTour
                      step={tourStep}
                      done={tourDone.has(TOUR_STEPS[tourStep]?.key ?? '')}
                      dockEnabled={dockEnabled}
                      onStep={setTourStep}
                      onClose={closeTour}
                      onAction={(id) => {
                        if (id === "control-center") setFernMode("command-center");
                        else openSettingsWindow();
                      }}
                    />
                  </motion.div>
                )}
              </AnimatePresence>

              <AnimatePresence>
                {fernMode === 'agent' && agentActivity && (
                  <motion.div
                    key="agent-panel"
                    className="agent-panel"
                    onClick={e => e.stopPropagation()}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, transition: { duration: 0.1 } }}
                    transition={{ duration: 0.18, delay: 0.22 }}
                  >
                    <AgentPanel
                      activity={agentActivity}
                      sessions={agentSessions}
                      onSelectSession={(sid) => {
                        setUserPickedAgentSession(true);
                        setSelectedAgentSessionId(sid);
                      }}
                      picks={agentPicks.id === agentActivity.ask?.id ? agentPicks.choices : []}
                      onPick={(choices) => setAgentPicks({ id: agentActivity.ask?.id ?? 0, choices })}
                      onOpen={() => { if (agentActivity.window) invoke('focus_agent_window', { window: agentActivity.window }).catch(() => { }); }}
                      onDismiss={() => {
                        const targetSid = agentActivity.session_id ?? null;
                        invoke('agent_dismiss', { sessionId: targetSid }).catch(() => { });
                        const remaining = targetSid
                          ? agentSessions.filter((s, i) => agentSessionKey(s, i) !== targetSid)
                          : [];
                        setAgentSessions(remaining);
                        if (remaining.length === 0) {
                          setSelectedAgentSessionId(null);
                          setFernMode('status');
                        } else {
                          setSelectedAgentSessionId(agentSessionKey(remaining[0], 0));
                        }
                      }}
                      onAnswer={(allow, choices) => {
                        if (agentActivity.ask) invoke('agent_answer', { id: agentActivity.ask.id, allow, choices }).catch(() => { });
                        const targetSid = agentActivity.session_id;
                        const updated = agentSessions.map((s) =>
                          s.session_id === targetSid ? { ...s, state: 'working' as const, ask: undefined } : s
                        );
                        setAgentSessions(updated);
                        const nextAsk = updated.find((s) => Boolean(s.ask));
                        if (nextAsk?.session_id) {
                          setSelectedAgentSessionId(nextAsk.session_id);
                        } else {
                          setFernMode('status');
                        }
                      }}
                      onContentHeight={setAgentPanelHeight}
                    />
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Calendar & Timer Split View */}
              <AnimatePresence>
                {productivityEnabled && isCalendarMode && (
                  <motion.div
                    key="calendar-timer"
                    className="calendar-timer-content split-view"
                    onClick={e => e.stopPropagation()} /* Block mode switches when clicking inside */
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={PANEL_EXIT}
                    transition={PANEL_ENTER_TRANSITION}
                  >
                    {settingsCalendarEnabled && (
                      <div className="calendar-column">
                        <NotchCalendar
                          caldav={caldav}
                          hour12={!timeFormat24h}
                          onContentHeight={setCalendarHeight}
                          onTooltip={settingsLegacyMode ? undefined : setWidgetTip}
                        />
                      </div>
                    )}

                    {showClockColumn && (
                      <NotchClock
                        timerEnabled={settingsTimerEnabled}
                        stopwatchEnabled={settingsStopwatchEnabled}
                        solo={!settingsCalendarEnabled}
                        timerSeconds={timerSeconds}
                        isTimerRunning={isTimerRunning}
                        formatTimerTime={formatTimerTime}
                        onStartTimer={startTimerSeconds}
                        onToggleTimer={toggleTimer}
                        onResetTimer={resetTimer}
                        stopwatch={stopwatch}
                      />
                    )}
                  </motion.div>
                )}
              </AnimatePresence>

              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <SurfaceShape edge="top" flare={notchFlare} radius={isCalendarMode ? 28 : 18} edgeRadius={18}>
          <AnimatePresence>
            {isMusicMode && settingsAmbienceEnabled && albumArtUrl && isHovered && !isCalendarMode && (
              <motion.div
                key="notch-ambient-glow"
                className="notch-ambient-glow"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
              >
                <AnimatePresence mode="wait">
                  <motion.img
                    key={albumArtUrl}
                    src={albumArtUrl}
                    alt=""
                    draggable={false}
                    initial={{ opacity: 0, scale: 1.1 }}
                    animate={{ opacity: 1, scale: 1.8 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.3 }}
                  />
                </AnimatePresence>
              </motion.div>
            )}
          </AnimatePresence>
        </SurfaceShape>

        {showTimerProgressBar && (
          <NotchProgressBorder
            progress={timerProgressPercent}
            topRadius={notchTopRadius}
            flare={notchFlare}
            bottomRadius={isCalendarMode ? 28 : 18}
            paused={!isTimerRunning}
            finished={isTimerFinished}
            title={`${formatTimerTime(timerSeconds)} (${Math.round(timerProgressRatio * 100)}%)`}
          />
        )}

      </motion.div>
    </div>

    </div>
  );
}

export default App;

