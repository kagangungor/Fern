import { useEffect, useCallback, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useSettingsSync } from "../hooks/useSettingsSync";
import { DOCK_MENU_IDS, type SettingsGetter } from "./hooks/shared";
import { useAppearanceSettings } from "./hooks/useAppearanceSettings";
import { useDockSettings } from "./hooks/useDockSettings";
import { useNotchSettings } from "./hooks/useNotchSettings";
import { useOverlayAndWeatherSettings } from "./hooks/useOverlayAndWeatherSettings";
import { useSystemSettings } from "./hooks/useSystemSettings";

export { DOCK_MENU_IDS };

export function useSettings() {
  const reloadAllRef = useRef<() => Promise<void>>(async () => {});

  const system = useSystemSettings(reloadAllRef);
  const monitorCount = system.monitors.length;
  const appearance = useAppearanceSettings();
  const notch = useNotchSettings(monitorCount);
  const dock = useDockSettings(monitorCount);
  const overlayWeather = useOverlayAndWeatherSettings();

  const loadAllSettings = useCallback(async () => {
    try {
      const settings: Record<string, string> = await invoke("load_settings");
      const getVal: SettingsGetter = (key) => {
        const val = settings[key];
        if (val !== undefined && val !== null) return String(val);
        return localStorage.getItem(key);
      };

      system.hydrate(getVal);
      appearance.hydrate(getVal);
      notch.hydrate(getVal);
      dock.hydrate(getVal);
      overlayWeather.hydrate(getVal);
    } catch (e) {
      console.error("Failed to load settings:", e);
    }
  }, [
    system.hydrate,
    appearance.hydrate,
    notch.hydrate,
    dock.hydrate,
    overlayWeather.hydrate,
  ]);

  reloadAllRef.current = loadAllSettings;

  useEffect(() => {
    loadAllSettings();
  }, [loadAllSettings]);

  useSettingsSync(
    {
      ...system.syncMap,
      ...appearance.syncMap,
      ...notch.syncMap,
      ...dock.syncMap,
      ...overlayWeather.syncMap,
    },
    undefined,
    { onKeyRemoved: loadAllSettings }
  );

  return {
    ...system.state,
    ...appearance.state,
    ...notch.state,
    ...dock.state,
    ...overlayWeather.state,
    restartFern: () => invoke("restart_fern"),
    quitFern: () => invoke("quit_fern"),
  };
}
