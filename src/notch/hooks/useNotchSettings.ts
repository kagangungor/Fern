import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { DEFAULT_DUAL_CLOCK_ZONE } from '../../dualClock';
import { useSettingsSync } from '../../hooks/useSettingsSync';
import {
  parseNotchDateFormat,
  parseNotchDatePosition,
  type NotchDateFormat,
  type NotchDatePosition,
} from '../../notchDate';
import {
  parseCcLayout,
  parsePanelOrder,
  parseScrollDirection,
  resolveCcLayout,
  type CcKind,
  type ScrollDirection,
} from '../../panelOrder';
import { normalizeWidgetConfig, type WidgetConfig } from '../../widgetConfig';

interface UseNotchSettingsOptions {
  windowLabel: string;
  tourSignalRef: React.MutableRefObject<(kind: string) => void>;
}

export function useNotchSettings({ windowLabel, tourSignalRef }: UseNotchSettingsOptions) {
  const [scale, setScale] = useState(() => parseFloat(localStorage.getItem('fern-scale') || '1.0'));
  const [timeFormat24h, setTimeFormat24h] = useState(
    () => localStorage.getItem('fern-time-format-24h') === 'true',
  );
  const [privacyAuraEnabled, setPrivacyAuraEnabled] = useState(
    () => localStorage.getItem('fern-privacy-aura-enabled') !== 'false',
  );
  const [lowBatteryThreshold, setLowBatteryThreshold] = useState(() =>
    parseInt(localStorage.getItem('fern-low-battery-threshold') || '20'),
  );
  const [notchMode, setNotchMode] = useState(() => {
    const raw = localStorage.getItem('fern-notch-mode') || 'fixed';
    if (raw === 'auto-hide') return 'smart';
    return raw;
  });
  const [settingsLegacyMode, setSettingsLegacyMode] = useState(
    () => localStorage.getItem('fern-legacy-mode') === 'true',
  );
  const [netWidgetMode, setNetWidgetMode] = useState<'speed' | 'status'>(() =>
    localStorage.getItem('fern-net-widget-mode') === 'status' ? 'status' : 'speed',
  );
  const [statusWidgets, setStatusWidgets] = useState<WidgetConfig>({
    left: ['weather'],
    right: ['battery'],
  });
  const [showUpdateIndicator, setShowUpdateIndicator] = useState(
    () => localStorage.getItem('fern-show-update-indicator') !== 'false',
  );
  const [dockMode, setDockMode] = useState(() => {
    const raw = localStorage.getItem('fern-dock-mode') || 'smart';
    if (raw === 'auto-hide') return 'smart';
    return raw;
  });
  const [dockEnabled, setDockEnabled] = useState(
    () => localStorage.getItem('fern-dock-enabled') !== 'false',
  );
  const [notchEnabled, setNotchEnabled] = useState(
    () => localStorage.getItem('fern-notch-enabled') !== 'false',
  );
  const [notchFloatGap, setNotchFloatGap] = useState(
    () => Number(localStorage.getItem('fern-notch-float-gap')) || 0,
  );
  const [openOnClick, setOpenOnClick] = useState(
    () => localStorage.getItem('fern-notch-open') === 'click',
  );
  const [notchOffset, setNotchOffset] = useState(() => {
    const n = Number(localStorage.getItem('fern-notch-offset'));
    return Number.isFinite(n) ? n : 0;
  });
  const [settingsAgentMascot, setSettingsAgentMascot] = useState(
    () => localStorage.getItem('fern-agent-mascot') !== 'false',
  );
  const [settingsAgentKeepVisible, setSettingsAgentKeepVisible] = useState(
    () => localStorage.getItem('fern-agent-keep-visible') === 'true',
  );
  const [settingsWeatherEnabled, setSettingsWeatherEnabled] = useState(
    () => localStorage.getItem('fern-weather-enabled') !== 'false',
  );
  const [settingsCalendarEnabled, setSettingsCalendarEnabled] = useState(
    () => localStorage.getItem('fern-calendar-enabled') !== 'false',
  );
  const [settingsTimerEnabled, setSettingsTimerEnabled] = useState(
    () =>
      (localStorage.getItem('fern-timer-enabled') ?? localStorage.getItem('fern-calendar-enabled')) !==
      'false',
  );
  const [settingsTimerSoundEnabled, setSettingsTimerSoundEnabled] = useState(
    () => localStorage.getItem('fern-timer-sound-enabled') !== 'false',
  );
  const [settingsTimerProgressEnabled, setSettingsTimerProgressEnabled] = useState(
    () => localStorage.getItem('fern-notch-timer-progress') !== 'false',
  );
  const [settingsStopwatchEnabled, setSettingsStopwatchEnabled] = useState(
    () =>
      (localStorage.getItem('fern-stopwatch-enabled') ??
        localStorage.getItem('fern-calendar-enabled')) !== 'false',
  );
  const showClockColumn = settingsTimerEnabled || settingsStopwatchEnabled;
  const [settingsDualClockEnabled, setSettingsDualClockEnabled] = useState(
    () => localStorage.getItem('fern-dual-clock-enabled') === 'true',
  );
  const [dualClockZone, setDualClockZone] = useState(
    () => localStorage.getItem('fern-dual-clock-zone') || DEFAULT_DUAL_CLOCK_ZONE,
  );
  const [dualClockLabel, setDualClockLabel] = useState(
    () => localStorage.getItem('fern-dual-clock-label') || DEFAULT_DUAL_CLOCK_ZONE,
  );
  const [settingsDateEnabled, setSettingsDateEnabled] = useState(
    () => localStorage.getItem('fern-notch-date-enabled') === 'true',
  );
  const [dateFormat, setDateFormat] = useState<NotchDateFormat>(() =>
    parseNotchDateFormat(localStorage.getItem('fern-notch-date-format')),
  );
  const [datePosition, setDatePosition] = useState<NotchDatePosition>(() =>
    parseNotchDatePosition(localStorage.getItem('fern-notch-date-position')),
  );
  const productivityEnabled = settingsCalendarEnabled || showClockColumn;
  const [settingsMusicModeEnabled, setSettingsMusicModeEnabled] = useState(
    () => localStorage.getItem('fern-music-mode-enabled') !== 'false',
  );
  const [settingsMusicCompactNotch, setSettingsMusicCompactNotch] = useState(
    () => localStorage.getItem('fern-music-compact-notch') !== 'false',
  );
  const [settingsScrollVolume, setSettingsScrollVolume] = useState(
    () => localStorage.getItem('fern-notch-scroll-volume') === 'true',
  );
  const [settingsScrollDirection, setSettingsScrollDirection] = useState<ScrollDirection>(() =>
    parseScrollDirection(localStorage.getItem('fern-notch-scroll-direction')),
  );
  const [settingsShelfPersist, setSettingsShelfPersist] = useState(
    () => localStorage.getItem('fern-shelf-persist') === 'true',
  );
  const [settingsShelfKeepOpen, setSettingsShelfKeepOpen] = useState(
    () => localStorage.getItem('fern-shelf-keep-open') === 'true',
  );
  const [settingsRememberMode, setSettingsRememberMode] = useState(
    () => localStorage.getItem('fern-notch-remember-mode') === 'true',
  );
  const [panelControlCenter, setPanelControlCenter] = useState(
    () => localStorage.getItem('fern-panel-control-center-enabled') !== 'false',
  );
  const [panelShelf, setPanelShelf] = useState(
    () => localStorage.getItem('fern-panel-shelf-enabled') !== 'false',
  );
  const [panelAi, setPanelAi] = useState(
    () => localStorage.getItem('fern-panel-ai-enabled') !== 'false',
  );
  const [panelStatus, setPanelStatus] = useState(
    () => localStorage.getItem('fern-panel-status-enabled') !== 'false',
  );
  const [panelOrder, setPanelOrder] = useState(() =>
    parsePanelOrder(localStorage.getItem('fern-panel-order')),
  );
  const [ccLayout, setCcLayout] = useState(() =>
    parseCcLayout(localStorage.getItem('fern-cc-layout')),
  );
  const ccResolved = resolveCcLayout(ccLayout);
  const ccStyle = (kind: CcKind, id: string) => {
    const index = ccResolved[kind].indexOf(id);
    return index < 0 ? ({ display: 'none' as const }) : { order: index };
  };
  const [settingsVisualizerEnabled, setSettingsVisualizerEnabled] = useState(
    () => localStorage.getItem('fern-visualizer-enabled') !== 'false',
  );
  const [settingsAlbumArtEnabled, setSettingsAlbumArtEnabled] = useState(
    () => localStorage.getItem('fern-media-album-art-enabled') !== 'false',
  );
  const [settingsAmbienceEnabled, setSettingsAmbienceEnabled] = useState(
    () => localStorage.getItem('fern-media-ambience-enabled') !== 'false',
  );
  const [settingsArtworkTheme, setSettingsArtworkTheme] = useState(
    () => localStorage.getItem('fern-media-artwork-theme') !== 'false',
  );
  const [settingsCompactGlowEnabled, setSettingsCompactGlowEnabled] = useState(
    () => localStorage.getItem('fern-media-compact-glow-enabled') !== 'false',
  );
  const [settingsCornersEnabled, setSettingsCornersEnabled] = useState(
    () => localStorage.getItem('fern-corners-enabled') === 'true',
  );
  const [mediaLayout, setMediaLayout] = useState<'classic' | 'compact'>(
    () => (localStorage.getItem('fern-media-layout') as 'classic' | 'compact') || 'compact',
  );
  const [settingsLyricsEnabled, setSettingsLyricsEnabled] = useState(
    () => localStorage.getItem('fern-lyrics-enabled') !== 'false',
  );
  const [settingsLyricsSeekEnabled, setSettingsLyricsSeekEnabled] = useState(
    () => localStorage.getItem('fern-lyrics-seek-enabled') !== 'false',
  );
  const [isLyricsOpen, setIsLyricsOpen] = useState(
    () => localStorage.getItem('fern-notch-lyrics-open') === 'true',
  );

  const dockEnabledInitial = useRef(true);
  const dockModeInitial = useRef(true);
  const notchModeInitial = useRef(true);

  const refreshNotchMode = useCallback(() => {
    invoke<string>('get_notch_mode_for_window').then(setNotchMode).catch(() => {});
  }, []);

  const refreshDockMode = useCallback(() => {
    invoke<string>('get_dock_mode_for_window').then(setDockMode).catch(() => {});
  }, []);

  useEffect(() => {
    const unlisten = listen('monitors-changed', () => {
      refreshNotchMode();
      refreshDockMode();
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, [refreshNotchMode, refreshDockMode]);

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

    invoke('load_settings')
      .then((settings: any) => {
        if (disposed) return;
        const getVal = (key: string, fallback: string | null = null) => {
          const val = settings[key];
          if (val !== undefined && val !== null) return String(val);
          const local = localStorage.getItem(key);
          if (local !== null) return local;
          return fallback;
        };

        setSettingsWeatherEnabled(getVal('fern-weather-enabled', 'true') !== 'false');
        setSettingsCalendarEnabled(getVal('fern-calendar-enabled', 'true') !== 'false');
        setSettingsTimerEnabled(
          (getVal('fern-timer-enabled') ?? getVal('fern-calendar-enabled', 'true')) !== 'false',
        );
        setSettingsTimerSoundEnabled(getVal('fern-timer-sound-enabled', 'true') !== 'false');
        setSettingsStopwatchEnabled(
          (getVal('fern-stopwatch-enabled') ?? getVal('fern-calendar-enabled', 'true')) !== 'false',
        );
        setSettingsDualClockEnabled(getVal('fern-dual-clock-enabled', 'false') === 'true');
        setDualClockZone(getVal('fern-dual-clock-zone') || DEFAULT_DUAL_CLOCK_ZONE);
        setDualClockLabel(getVal('fern-dual-clock-label') || DEFAULT_DUAL_CLOCK_ZONE);
        setSettingsDateEnabled(getVal('fern-notch-date-enabled', 'false') === 'true');
        setDateFormat(parseNotchDateFormat(getVal('fern-notch-date-format')));
        setDatePosition(parseNotchDatePosition(getVal('fern-notch-date-position')));
        setSettingsMusicModeEnabled(getVal('fern-music-mode-enabled', 'true') !== 'false');
        setSettingsMusicCompactNotch(getVal('fern-music-compact-notch', 'true') !== 'false');
        const viz =
          getVal('fern-media-visualizer-enabled') ?? getVal('fern-visualizer-enabled', 'true');
        setSettingsVisualizerEnabled(viz !== 'false');
        setSettingsAlbumArtEnabled(getVal('fern-media-album-art-enabled', 'true') !== 'false');
        setSettingsAmbienceEnabled(getVal('fern-media-ambience-enabled', 'true') !== 'false');
        setSettingsArtworkTheme(getVal('fern-media-artwork-theme', 'true') !== 'false');
        setSettingsCompactGlowEnabled(
          getVal('fern-media-compact-glow-enabled', 'true') !== 'false',
        );
        setSettingsCornersEnabled(getVal('fern-corners-enabled', 'false') === 'true');
        setNotchEnabled(getVal('fern-notch-enabled', 'true') !== 'false');
        setNotchFloatGap(Number(getVal('fern-notch-float-gap', '0')) || 0);
        const notchOpen = getVal('fern-notch-open', 'hover') || 'hover';
        localStorage.setItem('fern-notch-open', notchOpen);
        setOpenOnClick(notchOpen === 'click');
        const rawOffset = Number(getVal('fern-notch-offset', '0'));
        const nextOffset = Number.isFinite(rawOffset) ? rawOffset : 0;
        localStorage.setItem('fern-notch-offset', String(nextOffset));
        setNotchOffset(nextOffset);
        setTimeFormat24h(getVal('fern-time-format-24h') === 'true');
        setSettingsLegacyMode(getVal('fern-legacy-mode') === 'true');
        setSettingsAgentMascot(getVal('fern-agent-mascot', 'true') !== 'false');
        setSettingsAgentKeepVisible(getVal('fern-agent-keep-visible', 'false') === 'true');
        const scrollVolume = getVal('fern-notch-scroll-volume') === 'true';
        localStorage.setItem('fern-notch-scroll-volume', String(scrollVolume));
        setSettingsScrollVolume(scrollVolume);
        const scrollDir = parseScrollDirection(getVal('fern-notch-scroll-direction'));
        localStorage.setItem('fern-notch-scroll-direction', scrollDir);
        setSettingsScrollDirection(scrollDir);

        const thresholdStr = getVal('fern-low-battery-threshold', '20');
        if (thresholdStr) setLowBatteryThreshold(parseInt(thresholdStr as string));

        refreshNotchMode();
        refreshDockMode();

        if (windowLabel === 'main') {
          const firstRun = localStorage.getItem('fern-first-run') === null;
          if (firstRun) {
            invoke<boolean>('get_autostart')
              .then((enabled) => {
                if (!enabled) invoke('set_autostart', { enabled: true }).catch(() => {});
              })
              .catch(() => {});
            localStorage.setItem('fern-first-run', 'done');
          }
          const rawDockMode = getVal('fern-dock-mode', 'smart') as string;
          const resolvedDockMode = rawDockMode === 'auto-hide' ? 'smart' : rawDockMode;
          const syncWindows = async () => {
            const isDockEnabled = getVal('fern-dock-enabled', 'true') === 'true';
            const resolvedNotchMode = await invoke<string>('get_notch_mode_for_window').catch(
              () => 'fixed',
            );
            await Promise.all([
              isDockEnabled ? invoke('init_dock', { mode: resolvedDockMode }) : Promise.resolve(),
              invoke('change_notch_mode', { mode: resolvedNotchMode }),
            ]);
            await invoke('sync_appbar');
          };

          const isDockEnabled = getVal('fern-dock-enabled', 'true') === 'true';
          const runDockInit = () => {
            // 1. Snappy initial sync
            schedule(syncWindows, 400);
            // 2. Safety-net dock retry
            if (isDockEnabled) {
              schedule(
                () => invoke('init_dock', { mode: resolvedDockMode }).catch(() => {}),
                1500,
              );
            }
            // 3. Layout corrections
            schedule(() => invoke('sync_appbar'), 1000);
            schedule(() => invoke('sync_appbar'), 2500);
            schedule(() => invoke('sync_appbar'), 5000);
          };

          const runDockInitAfterSplash = () => {
            let dockStarted = false;
            unlistenDock = listen('splash-done', () => {
              if (dockStarted || disposed) return;
              dockStarted = true;
              runDockInit();
              unlistenDock?.then((fn) => fn());
              unlistenDock = null;
            });
            schedule(() => {
              if (dockStarted || disposed) return;
              dockStarted = true;
              runDockInit();
              unlistenDock?.then((fn) => fn());
              unlistenDock = null;
            }, 6000);
          };

          runDockInitAfterSplash();
        }

        const scaleVal = getVal('fern-scale');
        if (scaleVal !== null) setScale(parseFloat(scaleVal));

        const widgetsVal = getVal('fern-status-widgets');
        if (widgetsVal) {
          try {
            const parsed = JSON.parse(widgetsVal);
            if (parsed && Array.isArray(parsed.left) && Array.isArray(parsed.right)) {
              setStatusWidgets(normalizeWidgetConfig(parsed));
            }
          } catch {}
        }
      })
      .catch(console.error);

    return () => {
      disposed = true;
      timers.forEach(clearTimeout);
      unlistenDock?.then((fn) => fn());
    };
  }, [windowLabel]); // eslint-disable-line react-hooks/exhaustive-deps

  // Settings sync — consolidated dispatch for all settings events
  useSettingsSync(
    {
      'fern-net-widget-mode': (value) =>
        setNetWidgetMode(value === 'status' ? 'status' : 'speed'),
      'fern-weather-enabled': setSettingsWeatherEnabled,
      'fern-calendar-enabled': setSettingsCalendarEnabled,
      'fern-timer-enabled': setSettingsTimerEnabled,
      'fern-timer-sound-enabled': setSettingsTimerSoundEnabled,
      'fern-notch-timer-progress': setSettingsTimerProgressEnabled,
      'fern-stopwatch-enabled': setSettingsStopwatchEnabled,
      'fern-dual-clock-enabled': setSettingsDualClockEnabled,
      'fern-dual-clock-zone': (value) => setDualClockZone(String(value)),
      'fern-dual-clock-label': (value) => setDualClockLabel(String(value)),
      'fern-notch-date-enabled': (value) =>
        setSettingsDateEnabled(value === true || value === 'true'),
      'fern-notch-date-format': (value) => setDateFormat(parseNotchDateFormat(value)),
      'fern-notch-date-position': (value) => setDatePosition(parseNotchDatePosition(value)),
      'fern-music-mode-enabled': setSettingsMusicModeEnabled,
      'fern-music-compact-notch': setSettingsMusicCompactNotch,
      'fern-notch-scroll-volume': setSettingsScrollVolume,
      'fern-notch-scroll-direction': (v) =>
        setSettingsScrollDirection(parseScrollDirection(v === null ? null : String(v))),
      'fern-shelf-persist': setSettingsShelfPersist,
      'fern-shelf-keep-open': setSettingsShelfKeepOpen,
      'fern-notch-remember-mode': setSettingsRememberMode,
      'fern-panel-control-center-enabled': (v) =>
        setPanelControlCenter(v !== false && v !== 'false'),
      'fern-panel-shelf-enabled': (v) => setPanelShelf(v !== false && v !== 'false'),
      'fern-panel-ai-enabled': (v) => setPanelAi(v !== false && v !== 'false'),
      'fern-panel-status-enabled': (v) => setPanelStatus(v !== false && v !== 'false'),
      'fern-panel-order': (v) => setPanelOrder(parsePanelOrder(v === null ? null : String(v))),
      'fern-cc-layout': (v) => setCcLayout(parseCcLayout(v === null ? null : String(v))),
      'fern-media-visualizer-enabled': setSettingsVisualizerEnabled,
      'fern-visualizer-enabled': setSettingsVisualizerEnabled,
      'fern-media-album-art-enabled': setSettingsAlbumArtEnabled,
      'fern-media-ambience-enabled': setSettingsAmbienceEnabled,
      'fern-media-artwork-theme': setSettingsArtworkTheme,
      'fern-media-compact-glow-enabled': setSettingsCompactGlowEnabled,
      'fern-lyrics-enabled': setSettingsLyricsEnabled,
      'fern-lyrics-seek-enabled': setSettingsLyricsSeekEnabled,
      'fern-media-layout': setMediaLayout,
      'fern-corners-enabled': setSettingsCornersEnabled,
      'fern-scale': setScale,
      'fern-low-battery-threshold': setLowBatteryThreshold,
      'fern-dock-enabled': setDockEnabled,
      'fern-notch-enabled': (v) => setNotchEnabled(String(v) !== 'false'),
      'fern-notch-float-gap': (v) => setNotchFloatGap(Number(v) || 0),
      'fern-notch-open': (v) => {
        const next = String(v);
        localStorage.setItem('fern-notch-open', next);
        setOpenOnClick(next === 'click');
      },
      'fern-notch-offset': (v) => {
        const n = Number(v);
        const next = Number.isFinite(n) ? n : 0;
        localStorage.setItem('fern-notch-offset', String(next));
        setNotchOffset(next);
      },
      'fern-dock-mode': refreshDockMode,
      'fern-dock-mode-by-monitor': refreshDockMode,
      'fern-dock-monitor-mode': refreshDockMode,
      'fern-dock-monitor-id': refreshDockMode,
      'fern-notch-mode': refreshNotchMode,
      'fern-notch-mode-by-monitor': refreshNotchMode,
      'fern-notch-monitor-mode': refreshNotchMode,
      'fern-notch-monitor-id': refreshNotchMode,
      'fern-status-widgets': (value) => {
        try {
          const parsed = JSON.parse(value);
          if (parsed && Array.isArray(parsed.left) && Array.isArray(parsed.right)) {
            setStatusWidgets(normalizeWidgetConfig(parsed));
          }
        } catch {}
      },
      'fern-show-update-indicator': (value) => setShowUpdateIndicator(String(value) === 'true'),
      'fern-agent-mascot': (value) => setSettingsAgentMascot(value !== false && value !== 'false'),
      'fern-agent-keep-visible': (value) =>
        setSettingsAgentKeepVisible(value === true || value === 'true'),
      'fern-time-format-24h': setTimeFormat24h,
      'fern-legacy-mode': setSettingsLegacyMode,
    },
    [windowLabel],
  );

  // Side effects: dock-enabled (skip first render — startup code handles initial state)
  useEffect(() => {
    if (windowLabel !== 'main') return;
    if (dockEnabledInitial.current) {
      dockEnabledInitial.current = false;
      return;
    }
    if (dockEnabled) {
      invoke('init_dock', { mode: localStorage.getItem('fern-dock-mode') || 'smart' });
    } else {
      invoke('toggle_dock', { enable: false });
    }
    setTimeout(() => invoke('sync_appbar'), 200);
  }, [dockEnabled, windowLabel]);

  // Side effects: dock-mode (skip first render)
  useEffect(() => {
    if (windowLabel !== 'main') return;
    if (dockModeInitial.current) {
      dockModeInitial.current = false;
      return;
    }
    invoke('change_dock_mode', { mode: dockMode });
    setTimeout(() => invoke('sync_appbar'), 200);
  }, [dockMode, windowLabel]);

  // Side effects: notch-mode (skip first render)
  useEffect(() => {
    if (windowLabel !== 'main') return;
    if (notchModeInitial.current) {
      notchModeInitial.current = false;
      return;
    }
    invoke('change_notch_mode', { mode: notchMode });
  }, [notchMode, windowLabel]);

  const toggleDockModeSetting = useCallback(
    async (e: React.MouseEvent) => {
      e.stopPropagation();
      const nextMode = dockMode === 'fixed' ? 'smart' : dockMode === 'smart' ? 'peek' : 'fixed';
      setDockMode(nextMode);
      tourSignalRef.current('mode');
      localStorage.setItem('fern-dock-mode', nextMode);

      invoke('save_setting', { key: 'fern-dock-mode', value: nextMode }).catch(console.error);
      try {
        await invoke('change_dock_mode', { mode: nextMode });
      } catch (err) {
        console.error('Failed to change dock mode:', err);
      }
    },
    [dockMode, tourSignalRef],
  );

  const selectNotchMode = useCallback(
    async (nextMode: 'fixed' | 'smart' | 'peek') => {
      setNotchMode(nextMode);
      tourSignalRef.current('mode');
      localStorage.setItem('fern-notch-mode', nextMode);
      invoke('save_setting', { key: 'fern-notch-mode', value: nextMode }).catch(console.error);
      try {
        await invoke('set_notch_mode_for_window', { mode: nextMode });
        await invoke('change_notch_mode', { mode: nextMode });
      } catch (err) {
        console.error('Failed to change notch mode:', err);
      }
    },
    [tourSignalRef],
  );

  const toggleNotchModeSetting = useCallback(
    async (e: React.MouseEvent) => {
      e.stopPropagation();
      const nextMode = notchMode === 'fixed' ? 'smart' : notchMode === 'smart' ? 'peek' : 'fixed';
      await selectNotchMode(nextMode);
    },
    [notchMode, selectNotchMode],
  );

  return {
    scale,
    timeFormat24h,
    privacyAuraEnabled,
    setPrivacyAuraEnabled,
    lowBatteryThreshold,
    notchMode,
    setNotchMode,
    settingsLegacyMode,
    netWidgetMode,
    statusWidgets,
    showUpdateIndicator,
    dockMode,
    setDockMode,
    dockEnabled,
    notchEnabled,
    notchFloatGap,
    openOnClick,
    notchOffset,
    settingsAgentMascot,
    settingsAgentKeepVisible,
    settingsWeatherEnabled,
    settingsCalendarEnabled,
    settingsTimerEnabled,
    settingsTimerSoundEnabled,
    settingsTimerProgressEnabled,
    settingsStopwatchEnabled,
    showClockColumn,
    settingsDualClockEnabled,
    dualClockZone,
    dualClockLabel,
    settingsDateEnabled,
    dateFormat,
    datePosition,
    productivityEnabled,
    settingsMusicModeEnabled,
    settingsMusicCompactNotch,
    settingsScrollVolume,
    settingsScrollDirection,
    settingsShelfPersist,
    settingsShelfKeepOpen,
    settingsRememberMode,
    panelControlCenter,
    panelShelf,
    panelAi,
    panelStatus,
    panelOrder,
    ccResolved,
    ccStyle,
    settingsVisualizerEnabled,
    settingsAlbumArtEnabled,
    settingsAmbienceEnabled,
    settingsArtworkTheme,
    settingsCompactGlowEnabled,
    settingsCornersEnabled,
    mediaLayout,
    setMediaLayout,
    settingsLyricsEnabled,
    settingsLyricsSeekEnabled,
    isLyricsOpen,
    setIsLyricsOpen,
    toggleDockModeSetting,
    selectNotchMode,
    toggleNotchModeSetting,
  };
}
