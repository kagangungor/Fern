import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useTrailingThrottle } from '../../hooks/useTrailingThrottle';
import { restingInterval, type RestState } from '../../restingInterval';
import type { WidgetConfig } from '../../widgetConfig';
import type { CcView } from '../components/NotchCommandCenter';
import type { FernMode } from '../notchDimensions';
import type { BatteryDetails, WifiStatus } from '../types';

interface KeyboardLayoutInfo {
  code: string;
  name: string;
}

interface UseNotchSystemMetricsOptions {
  rest: RestState;
  isReady: boolean;
  notchMode: string;
  isFullscreen: boolean;
  lowBatteryThreshold: number;
  statusWidgets: WidgetConfig;
  netWidgetMode: 'speed' | 'status';
  fernMode: FernMode;
  settingsLegacyMode: boolean;
  settingsScrollVolume: boolean;
  setCcView: React.Dispatch<React.SetStateAction<CcView>>;
  triggerEventPeek: (duration?: number) => void;
  tourSignalRef: React.MutableRefObject<(kind: string) => void>;
}

export function useNotchSystemMetrics({
  rest,
  isReady,
  notchMode,
  isFullscreen,
  lowBatteryThreshold,
  statusWidgets,
  netWidgetMode,
  fernMode,
  settingsLegacyMode,
  settingsScrollVolume,
  setCcView,
  triggerEventPeek,
  tourSignalRef,
}: UseNotchSystemMetricsOptions) {
  const [batteryLevel, setBatteryLevel] = useState(100);
  const [isCharging, setIsCharging] = useState(false);
  const [batterySecondsLeft, setBatterySecondsLeft] = useState<number | null>(null);
  const [batteryDetails, setBatteryDetails] = useState<BatteryDetails | null>(null);
  const [hasBattery, setHasBattery] = useState(
    () => localStorage.getItem('fern-has-battery') !== 'false',
  );
  const [showPowerPulse, setShowPowerPulse] = useState(false);
  const [showLowBatteryPulse, setShowLowBatteryPulse] = useState(false);
  const prevChargingRef = useRef<boolean | null>(null);
  const powerPulseTimeoutRef = useRef<any>(null);
  const lowBatteryPulseShownRef = useRef<boolean>(false);
  const batteryLow = hasBattery && !isCharging && batteryLevel <= lowBatteryThreshold;

  const [volume, setVolume] = useState(0.5);
  const [isMuted, setIsMuted] = useState(false);
  // Sliders show 0 while muted, like the overlay.
  const displayVolume = isMuted ? 0 : volume;
  // null until the first fetch so the pill doesn't flash a wrong default.
  const [wifiStatus, setWifiStatus] = useState<WifiStatus | null>(null);
  const wifiEnabled = wifiStatus?.enabled ?? false;
  const wifiConnected = wifiStatus?.connected ?? false;
  const [bluetoothEnabled, setBluetoothEnabled] = useState(true);
  const [lanStatus, setLanStatus] = useState<{
    present: boolean;
    connected: boolean;
    name: string;
  } | null>(null);
  const showLan =
    !settingsLegacyMode && !!lanStatus?.connected && !(wifiStatus?.enabled && wifiStatus.connected);
  const [batterySaverEnabled, setBatterySaverEnabled] = useState(false);
  const [keepAwakeActive, setKeepAwakeActive] = useState(false);
  const [nightLightActive, setNightLightActive] = useState(false);
  const [currentBrightness, setCurrentBrightness] = useState(50);
  const [dndActive, setDndActive] = useState(false);

  // System metrics for status widgets
  const [cpuUsage, setCpuUsage] = useState(0);
  const [ramUsage, setRamUsage] = useState(0);
  const [diskSpace, setDiskSpace] = useState(0);
  const [netUpSpeed, setNetUpSpeed] = useState(0);
  const [netDownSpeed, setNetDownSpeed] = useState(0);
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [keyboardLayout, setKeyboardLayout] = useState<KeyboardLayoutInfo | null>(null);

  useEffect(() => {
    if (
      hasBattery &&
      isReady &&
      prevChargingRef.current !== null &&
      prevChargingRef.current !== isCharging
    ) {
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
    if (
      hasBattery &&
      isReady &&
      batteryLevel <= lowBatteryThreshold &&
      !isCharging &&
      !lowBatteryPulseShownRef.current
    ) {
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

  // Battery API
  useEffect(() => {
    let battery: any = null;

    const initBattery = async () => {
      try {
        const fake = localStorage.getItem('fern-debug-battery');
        if (fake) {
          const [level, charging] = fake.split(',');
          (window as any).__fernFakeBattery = true;
          setBatteryLevel(Number(level) || 0);
          setIsCharging(charging === 'true');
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

        battery.addEventListener('levelchange', updateBattery);
        battery.addEventListener('chargingchange', updateBattery);
        battery.addEventListener('chargingtimechange', updateBattery);
        battery.addEventListener('dischargingtimechange', updateBattery);

        return () => {
          battery.removeEventListener('levelchange', updateBattery);
          battery.removeEventListener('chargingchange', updateBattery);
          battery.removeEventListener('chargingtimechange', updateBattery);
          battery.removeEventListener('dischargingtimechange', updateBattery);
        };
      } catch (e) {
        // Battery API not supported
      }
    };

    initBattery();
  }, []);

  // Listen for Volume Changes
  useEffect(() => {
    const unlisten = listen<{ volume: number; is_muted: boolean }>('volume-change', (event) => {
      setVolume(event.payload.volume);
      setIsMuted(event.payload.is_muted);
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  // Wi-Fi has three states (off, on, connected) and the radio state can't tell them apart.
  // Returns false so startup can retry.
  const refreshWifiStatus = useCallback(async (): Promise<boolean> => {
    invoke<{ present: boolean; connected: boolean; name: string }>('get_lan_status')
      .then(setLanStatus)
      .catch(() => {});
    try {
      setWifiStatus(await invoke<WifiStatus>('get_wifi_status'));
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
        retryTimer = setTimeout(
          () => void initializeWifiStatus(attempt + 1),
          (attempt + 1) * 1000,
        );
      }
    };
    void initializeWifiStatus(0);
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [refreshWifiStatus]);

  // Keep Wi-Fi, brightness, and Night Light fresh while the command center is open (keyboard toggle, Windows quick settings).
  useEffect(() => {
    if (fernMode !== 'command-center') return;
    void refreshWifiStatus();
    invoke<number>('get_brightness').then(setCurrentBrightness).catch(() => {});
    invoke<boolean>('get_night_light_state').then(setNightLightActive).catch(() => {});
    const interval = setInterval(() => void refreshWifiStatus(), 5000);
    return () => clearInterval(interval);
  }, [fernMode, refreshWifiStatus]);

  // Load bluetooth/volume/brightness state on mount
  useEffect(() => {
    invoke<boolean>('get_bluetooth_state').then(setBluetoothEnabled).catch(() => {});
    invoke<boolean>('get_battery_saver_state').then(setBatterySaverEnabled).catch(() => {});
    invoke<boolean>('get_keep_awake_state').then(setKeepAwakeActive).catch(() => {});
    invoke<boolean>('get_night_light_state').then(setNightLightActive).catch(() => {});
    invoke<boolean>('has_battery')
      .then((present) => {
        if ((window as any).__fernFakeBattery) return;
        setHasBattery(present);
        localStorage.setItem('fern-has-battery', String(present));
        if (present) {
          invoke<BatteryDetails>('get_battery_details').then(setBatteryDetails).catch(() => {});
        }
      })
      .catch(() => {});
    invoke<{ volume: number; is_muted: boolean }>('get_volume_state')
      .then((state) => {
        setVolume(state.volume);
        setIsMuted(state.is_muted);
      })
      .catch(() => {});
    invoke<number>('get_brightness').then(setCurrentBrightness).catch(() => {});
  }, []);

  // Poll battery saver state every 5s only when a battery is present
  useEffect(() => {
    if (!hasBattery) return;
    const ms = restingInterval(5000, rest);
    if (ms === null) return;
    const interval = setInterval(() => {
      if (document.hidden) return;
      invoke<boolean>('get_battery_saver_state').then(setBatterySaverEnabled).catch(() => {});
    }, ms);
    return () => clearInterval(interval);
  }, [hasBattery, rest]);

  useEffect(() => {
    if (!hasBattery) return;
    invoke<BatteryDetails>('get_battery_details').then(setBatteryDetails).catch(() => {});
  }, [hasBattery, batteryLevel, isCharging, batterySaverEnabled]);

  // Poll only the system metrics whose status widgets are actually enabled
  const cpuActive = statusWidgets.left.includes('cpu') || statusWidgets.right.includes('cpu');
  const ramActive = statusWidgets.left.includes('ram') || statusWidgets.right.includes('ram');
  const diskActive = statusWidgets.left.includes('disk') || statusWidgets.right.includes('disk');
  const netSpeedActive =
    (statusWidgets.left.includes('net') || statusWidgets.right.includes('net')) &&
    netWidgetMode !== 'status';

  useEffect(() => {
    if (!cpuActive && !ramActive && !diskActive && !netSpeedActive) return;
    const ms = restingInterval(3000, rest);
    if (ms === null) return;
    const fetchMetrics = () => {
      if (document.hidden) return;
      if (cpuActive) invoke<number>('get_cpu_usage').then(setCpuUsage).catch((e) => console.warn('CPU:', e));
      if (ramActive) invoke<number>('get_ram_usage').then(setRamUsage).catch((e) => console.warn('RAM:', e));
      if (diskActive) invoke<number>('get_disk_space').then(setDiskSpace).catch((e) => console.warn('Disk:', e));
      if (netSpeedActive) {
        invoke<[number, number]>('get_network_speed')
          .then(([up, down]) => {
            setNetUpSpeed(up);
            setNetDownSpeed(down);
          })
          .catch(() => {});
      }
    };
    fetchMetrics();
    const interval = setInterval(fetchMetrics, ms);
    const onVis = () => {
      if (!document.hidden) fetchMetrics();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [cpuActive, ramActive, diskActive, netSpeedActive, rest]);

  const pingActive = statusWidgets.left.includes('ping') || statusWidgets.right.includes('ping');
  useEffect(() => {
    if (!pingActive) {
      setPingMs(null);
      return;
    }
    const ms = restingInterval(5000, rest);
    if (ms === null) return;
    const measure = () => {
      if (document.hidden) return;
      invoke<number | null>('get_ping_ms').then(setPingMs).catch(() => setPingMs(null));
    };
    measure();
    const interval = setInterval(measure, ms);
    const onVis = () => {
      if (!document.hidden) measure();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [pingActive, rest]);

  const keyboardActive =
    statusWidgets.left.includes('keyboard') || statusWidgets.right.includes('keyboard');
  // A fixed notch stays on screen over fullscreen apps, the others are out of sight there.
  const keyboardPaused = isFullscreen && notchMode !== 'fixed';
  useEffect(() => {
    if (!keyboardActive) {
      setKeyboardLayout(null);
      return;
    }
    if (keyboardPaused) return;
    const ms = restingInterval(1000, rest);
    if (ms === null) return;
    const readLayout = () => {
      if (document.hidden) return;
      invoke<KeyboardLayoutInfo | null>('get_keyboard_layout')
        .then((next) =>
          setKeyboardLayout((prev) =>
            prev?.code === next?.code && prev?.name === next?.name ? prev : next,
          ),
        )
        .catch(() => {});
    };
    readLayout();
    const interval = setInterval(readLayout, ms);
    const onVis = () => {
      if (!document.hidden) readLayout();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [keyboardActive, keyboardPaused, rest]);

  // Listen for brightness changes and silent initial sync
  useEffect(() => {
    const unlistenChange = listen<{ brightness: number }>('brightness-change', (event) => {
      setCurrentBrightness(event.payload.brightness);
    });
    const unlistenSync = listen<{ brightness: number }>('brightness-sync', (event) => {
      setCurrentBrightness(event.payload.brightness);
    });
    return () => {
      unlistenChange.then((fn) => fn());
      unlistenSync.then((fn) => fn());
    };
  }, []);

  const sendVolume = useTrailingThrottle((newVol: number) => {
    invoke('set_volume', { volume: newVol }).catch(() => {});
  }, 50);

  const handleVolumeChange = useCallback(
    (newVol: number) => {
      setVolume(newVol);
      // set_volume unmutes for any non-zero level.
      setIsMuted(newVol === 0);
      sendVolume(newVol);
      tourSignalRef.current('slider');
    },
    [sendVolume, tourSignalRef],
  );

  const openWifiSettings = useCallback(async () => {
    try {
      await invoke('open_wifi_settings');
    } catch (e) {
      console.error('Failed to open WiFi settings:', e);
    }
  }, []);

  const toggleWifi = useCallback(async () => {
    const previous = wifiStatus;
    const newState = !(previous?.enabled ?? false);
    setWifiStatus({
      enabled: newState,
      connected: newState ? (previous?.connected ?? false) : false,
    });
    try {
      await invoke('set_wifi_state', { enabled: newState });
      // The radio and association take a moment to settle.
      setTimeout(() => void refreshWifiStatus(), 800);
    } catch (e) {
      setWifiStatus(previous);
      console.error('Failed to toggle WiFi:', e);
    }
  }, [wifiStatus, refreshWifiStatus]);

  const toggleBluetooth = useCallback(async () => {
    const newState = !bluetoothEnabled;
    setBluetoothEnabled(newState);
    try {
      await invoke('set_bluetooth_state', { enabled: newState });
    } catch (e) {
      setBluetoothEnabled(!newState);
      console.error('Failed to toggle Bluetooth:', e);
    }
  }, [bluetoothEnabled]);

  // Battery Saver - opens settings (no public API to toggle without admin)
  const openBatterySaverSettings = useCallback(async () => {
    try {
      await invoke('open_battery_saver_settings');
    } catch (e) {
      console.error('Failed to open Battery Saver settings:', e);
    }
  }, []);

  const sendBrightness = useTrailingThrottle((newVal: number) => {
    invoke('set_brightness', { brightness: newVal }).catch(() => {});
  }, 50);

  const handleBrightnessChange = useCallback(
    (newVal: number) => {
      setCurrentBrightness(newVal);
      sendBrightness(newVal);
      tourSignalRef.current('slider');
    },
    [sendBrightness, tourSignalRef],
  );

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listen<boolean>('keep-awake-changed', (event) => {
      setKeepAwakeActive(Boolean(event.payload));
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const toggleKeepAwake = useCallback(() => {
    const next = !keepAwakeActive;
    setKeepAwakeActive(next);
    invoke('set_keep_awake', { enabled: next }).catch(() => {});
  }, [keepAwakeActive]);

  const toggleNightLight = useCallback(async () => {
    const next = !nightLightActive;
    setNightLightActive(next);
    try {
      const actual = await invoke<boolean>('set_night_light_state', { enabled: next });
      setNightLightActive(actual);
    } catch {
      setNightLightActive(!next);
    }
  }, [nightLightActive]);

  const handleNightLightRightClick = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    invoke('open_night_light_settings').catch(() => {});
  }, []);

  const openSettingsWindow = useCallback(async () => {
    try {
      await invoke('open_settings_window');
    } catch (e) {
      console.error('Failed to open settings window:', e);
    }
  }, []);

  const handleWifiRightClick = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (settingsLegacyMode) openWifiSettings();
      else setCcView('wifi');
    },
    [openWifiSettings, settingsLegacyMode, setCcView],
  );

  const handleBluetoothRightClick = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (settingsLegacyMode) invoke('open_bluetooth_settings');
      else setCcView('bluetooth');
    },
    [settingsLegacyMode, setCcView],
  );

  const handleVolumeWheel = (e: React.WheelEvent) => {
    if (!settingsScrollVolume) return;
    e.stopPropagation();
    const change = e.deltaY < 0 ? 0.02 : -0.02;
    handleVolumeChange(Math.min(1, Math.max(0, Math.round((displayVolume + change) * 100) / 100)));
  };

  const handleBrightnessWheel = (e: React.WheelEvent) => {
    if (!settingsScrollVolume) return;
    e.stopPropagation();
    handleBrightnessChange(
      Math.min(100, Math.max(0, Math.round(currentBrightness + (e.deltaY < 0 ? 2 : -2)))),
    );
  };

  return {
    batteryLevel,
    isCharging,
    batterySecondsLeft,
    batteryDetails,
    hasBattery,
    batteryLow,
    showPowerPulse,
    showLowBatteryPulse,
    volume,
    setVolume,
    displayVolume,
    wifiStatus,
    wifiEnabled,
    wifiConnected,
    lanStatus,
    showLan,
    bluetoothEnabled,
    setBluetoothEnabled,
    batterySaverEnabled,
    keepAwakeActive,
    toggleKeepAwake,
    nightLightActive,
    toggleNightLight,
    handleNightLightRightClick,
    currentBrightness,
    setCurrentBrightness,
    dndActive,
    setDndActive,
    cpuUsage,
    ramUsage,
    diskSpace,
    netUpSpeed,
    netDownSpeed,
    pingMs,
    keyboardLayout,
    handleVolumeChange,
    handleBrightnessChange,
    toggleWifi,
    toggleBluetooth,
    openBatterySaverSettings,
    openSettingsWindow,
    handleWifiRightClick,
    handleBluetoothRightClick,
    handleVolumeWheel,
    handleBrightnessWheel,
  };
}
