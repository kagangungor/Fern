import { useCallback, useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import type { DeviceArtKey } from '../../devices/art';
import type { BudsBattery } from '../../devices/connectedDevices';
import {
  DEVICE_ALERT_RECOVERY_MS,
  enqueueDeviceAlert,
  shouldClearDeviceAlertOnModeChange,
  shouldScheduleOnScreenRecovery,
} from '../../devices/deviceAlertState';
import { deviceArtFor } from '../../devices/deviceArtFor';
import { deviceLookFor } from '../../devices/deviceLooks';
import { isWiredAudio, usbArtFor, usbDisplayName } from '../../devices/usbArtFor';
import type { CcView } from '../components/NotchCommandCenter';
import type { FernMode } from '../notchDimensions';
import type { BluetoothConnection, DeviceAlert, UsbConnection } from '../types';
import { DEVICE_ALERT_MS, DEVICE_ALERT_QUEUE } from '../utils';

interface UseNotchDeviceAlertsOptions {
  windowLabel: string;
  fernMode: FernMode;
  setFernMode: React.Dispatch<React.SetStateAction<FernMode>>;
  fernModeRef: React.MutableRefObject<FernMode>;
  isHovered: boolean;
  isHoveredRef: React.MutableRefObject<boolean>;
  setIsHovered: React.Dispatch<React.SetStateAction<boolean>>;
  setCcView: React.Dispatch<React.SetStateAction<CcView>>;
  tourActiveRef: React.MutableRefObject<boolean>;
  notchMode: string;
  hasMedia: boolean;
  isPlaying: boolean;
  settingsMusicCompactNotch: boolean;
  triggerEventPeek: (duration?: number) => void;
}

export function useNotchDeviceAlerts({
  windowLabel,
  fernMode,
  setFernMode,
  fernModeRef,
  isHovered,
  isHoveredRef,
  setIsHovered,
  setCcView,
  tourActiveRef,
  notchMode,
  hasMedia,
  isPlaying,
  settingsMusicCompactNotch,
  triggerEventPeek,
}: UseNotchDeviceAlertsOptions) {
  const [deviceAlert, setDeviceAlert] = useState<DeviceAlert | null>(null);
  const [budsById, setBudsById] = useState<Record<string, BudsBattery>>({});
  const [deviceAlertOnScreen, setDeviceAlertOnScreen] = useState(false);
  const deviceAlertRef = useRef<DeviceAlert | null>(null);
  deviceAlertRef.current = deviceAlert;
  const deviceAlertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deviceAlertQueueRef = useRef<Omit<DeviceAlert, 'runId'>[]>([]);
  const presentDeviceAlertRef = useRef<(alert: Omit<DeviceAlert, 'runId'>) => void>(() => {});

  presentDeviceAlertRef.current = (alert) => {
    const duration = alert.connected ? DEVICE_ALERT_MS.connected : DEVICE_ALERT_MS.disconnected;
    setDeviceAlert({ ...alert, runId: Date.now() });
    setDeviceAlertOnScreen(true);
    setFernMode('device');
    if (notchMode === 'peek') triggerEventPeek(duration);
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

  const showDeviceAlert = useCallback(
    (alert: Omit<DeviceAlert, 'runId'>) => {
      if (tourActiveRef.current || fernModeRef.current === 'shelf') return;
      const outcome = enqueueDeviceAlert(
        deviceAlertRef.current,
        deviceAlertQueueRef.current,
        alert,
        DEVICE_ALERT_QUEUE,
      );
      deviceAlertQueueRef.current = outcome.queue;
      if (outcome.action === 'queue') return;
      presentDeviceAlertRef.current(alert);
    },
    [tourActiveRef, fernModeRef],
  );

  useEffect(
    () => () => {
      if (deviceAlertTimerRef.current) clearTimeout(deviceAlertTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (fernMode === 'device' && !deviceAlert) {
      setFernMode(
        isHovered
          ? hasMedia && isPlaying
            ? 'music'
            : 'status'
          : hasMedia && isPlaying && settingsMusicCompactNotch
            ? 'music'
            : 'status',
      );
    }
  }, [fernMode, deviceAlert, isHovered, hasMedia, isPlaying, settingsMusicCompactNotch, setFernMode]);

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
    if (windowLabel !== 'main') return;
    const unlistenConnection = listen<BluetoothConnection>('bluetooth-connection', ({ payload }) => {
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

    const unlistenBattery = listen<{ id: string; battery: number }>(
      'bluetooth-battery',
      ({ payload }) => {
        setDeviceAlert((alert) =>
          alert && alert.id === payload.id && alert.connected
            ? { ...alert, battery: payload.battery }
            : alert,
        );
      },
    );

    const unlistenBuds = listen<BudsBattery & { id: string }>('bluetooth-buds', ({ payload }) => {
      const { id, ...buds } = payload;
      setDeviceAlert((alert) =>
        alert && alert.id === id && alert.connected ? { ...alert, buds } : alert,
      );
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

    const unlistenUsb = listen<UsbConnection>('usb-connection', showWired);
    const unlistenJack = listen<UsbConnection>('wired-audio-connection', showWired);

    const w = window as any;
    w.__fernDeviceAlert = (
      art: DeviceArtKey,
      name: string,
      connected = true,
      battery: number | null = 80,
    ) => {
      showDeviceAlert({ id: 'test-device', art, name, connected, battery });
    };
    w.__fernUsb = (cls: string, name: string, connected = true) => {
      showWired({ payload: { id: 'test-usb', class: cls, name, connected } });
    };
    w.__fernBuds = (
      id: string,
      left: [number, boolean] | null,
      right: [number, boolean] | null,
      c: [number, boolean] | null,
    ) => {
      const part = (p: [number, boolean] | null) =>
        p ? { level: p[0], charging: p[1] } : null;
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

  const handleDeviceAlertExitComplete = useCallback(() => {
    setDeviceAlertOnScreen(deviceAlertRef.current !== null);
  }, []);

  const handleDeviceAlertClick = useCallback(
    (usb?: boolean) => {
      if (deviceAlertTimerRef.current) {
        clearTimeout(deviceAlertTimerRef.current);
        deviceAlertTimerRef.current = null;
      }
      deviceAlertQueueRef.current = [];
      setDeviceAlert(null);
      if (usb) return;
      setIsHovered(true);
      setFernMode('command-center');
      setCcView('devices');
    },
    [setIsHovered, setFernMode, setCcView],
  );

  return {
    deviceAlert,
    budsById,
    deviceAlertOnScreen,
    handleDeviceAlertExitComplete,
    handleDeviceAlertClick,
  };
}
