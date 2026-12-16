import { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import {
  normalizeToastDuration,
  normalizeToastPosition,
  type MediaToastPosition,
} from "../../mediaToastHelpers";
import { normalizeMonitorMode } from "../schema";
import type { MonitorMode } from "../types";
import {
  applySetting,
  readBool,
  saveSetting,
  type SettingsGetter,
  type SettingsSyncMap,
} from "./shared";

export function useOverlayAndWeatherSettings() {
  // Overlays & Media Toast
  const [volumeOverlayEnabled, setVolumeOverlayEnabled] = useState(true);
  const [volumeEdgeEnabled, setVolumeEdgeEnabled] = useState(
    () => localStorage.getItem("fern-volume-edge-enabled") !== "false"
  );
  const [brightnessOverlayEnabled, setBrightnessOverlayEnabled] = useState(
    () => localStorage.getItem("fern-brightness-overlay-enabled") !== "false"
  );
  const [brightnessEdgeEnabled, setBrightnessEdgeEnabled] = useState(
    () => localStorage.getItem("fern-brightness-edge-enabled") !== "false"
  );
  const [volumeSide, setVolumeSide] = useState<"left" | "right">(
    () => (localStorage.getItem("fern-volume-side") as "left" | "right") || "left"
  );
  const [brightnessSide, setBrightnessSide] = useState<"left" | "right">(
    () => (localStorage.getItem("fern-brightness-side") as "left" | "right") || "right"
  );
  const [edgeDelay, setEdgeDelay] = useState(
    () => localStorage.getItem("fern-edge-delay") || "0"
  );
  const [mediaToastEnabled, setMediaToastEnabled] = useState(
    () => localStorage.getItem("fern-media-toast-enabled") === "true"
  );
  const [mediaToastPosition, setMediaToastPosition] = useState<MediaToastPosition>(
    () => normalizeToastPosition(localStorage.getItem("fern-media-toast-position"))
  );
  const [mediaToastDuration, setMediaToastDuration] = useState(
    () => String(normalizeToastDuration(localStorage.getItem("fern-media-toast-duration")))
  );
  const [mediaToastMonitorMode, setMediaToastMonitorMode] = useState<MonitorMode>(
    () => normalizeMonitorMode(localStorage.getItem("fern-media-toast-monitor-mode"))
  );
  const [mediaToastMonitorId, setMediaToastMonitorId] = useState(
    () => localStorage.getItem("fern-media-toast-monitor-id") || ""
  );
  const [mediaToastOverFullscreen, setMediaToastOverFullscreen] = useState(
    () => localStorage.getItem("fern-media-toast-over-fullscreen") === "true"
  );
  const [mediaPrevHotkey, setMediaPrevHotkey] = useState(
    () => localStorage.getItem("fern-media-prev-hotkey") || ""
  );
  const [mediaNextHotkey, setMediaNextHotkey] = useState(
    () => localStorage.getItem("fern-media-next-hotkey") || ""
  );

  // Weather
  const [weatherEnabled, setWeatherEnabled] = useState(true);
  const [tempUnitFahrenheit, setTempUnitFahrenheit] = useState(false);
  const [cityName, setCityName] = useState("");
  const [cityQuery, setCityQuery] = useState("");
  const [citySearchResults, setCitySearchResults] = useState<
    Array<{ name: string; country: string; latitude: number; longitude: number }>
  >([]);
  const [showCityDropdown, setShowCityDropdown] = useState(false);

  // City search debounce
  useEffect(() => {
    if (cityQuery.trim().length < 2 || cityQuery === cityName) {
      setCitySearchResults([]);
      setShowCityDropdown(false);
      return;
    }

    const timeout = setTimeout(async () => {
      try {
        const res = await fetch(
          `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cityQuery)}&count=5&language=en&format=json`
        );
        const data = await res.json();
        if (data.results && data.results.length > 0) {
          setCitySearchResults(
            data.results.map((r: any) => ({
              name: r.name,
              country: r.country || "",
              latitude: r.latitude,
              longitude: r.longitude,
            }))
          );
          setShowCityDropdown(true);
        } else {
          setCitySearchResults([]);
        }
      } catch {
        setCitySearchResults([]);
      }
    }, 300);

    return () => clearTimeout(timeout);
  }, [cityQuery, cityName]);

  const hydrate = useCallback((getVal: SettingsGetter) => {
    applySetting(getVal("fern-weather-enabled"), setWeatherEnabled, readBool);
    applySetting(getVal("fern-temp-unit"), setTempUnitFahrenheit, (v) => v === "fahrenheit");
    const savedCity = getVal("fern-weather-city");
    if (savedCity) {
      setCityName(savedCity);
      setCityQuery(savedCity);
    }

    applySetting(getVal("fern-volume-overlay-enabled"), setVolumeOverlayEnabled, readBool);
    applySetting(getVal("fern-brightness-overlay-enabled"), setBrightnessOverlayEnabled, readBool);
    applySetting(getVal("fern-volume-edge-enabled"), setVolumeEdgeEnabled, readBool);
    applySetting(getVal("fern-brightness-edge-enabled"), setBrightnessEdgeEnabled, readBool);
    applySetting(getVal("fern-volume-side"), setVolumeSide, (v) =>
      v === "right" ? "right" : "left"
    );
    applySetting(getVal("fern-brightness-side"), setBrightnessSide, (v) =>
      v === "left" ? "left" : "right"
    );
    applySetting(getVal("fern-edge-delay"), setEdgeDelay, (v) => v);
    applySetting(getVal("fern-media-toast-enabled"), setMediaToastEnabled, readBool);
    applySetting(getVal("fern-media-toast-position"), setMediaToastPosition, normalizeToastPosition);
    applySetting(getVal("fern-media-toast-duration"), setMediaToastDuration, (v) =>
      String(normalizeToastDuration(v))
    );
    applySetting(
      getVal("fern-media-toast-monitor-mode"),
      setMediaToastMonitorMode,
      normalizeMonitorMode
    );
    applySetting(getVal("fern-media-toast-monitor-id"), setMediaToastMonitorId, (v) => v);
    applySetting(
      getVal("fern-media-toast-over-fullscreen"),
      setMediaToastOverFullscreen,
      readBool
    );
    applySetting(getVal("fern-media-prev-hotkey"), setMediaPrevHotkey, (v) => v);
    applySetting(getVal("fern-media-next-hotkey"), setMediaNextHotkey, (v) => v);
  }, []);

  const syncMap: SettingsSyncMap = {
    "fern-weather-enabled": setWeatherEnabled,
    "fern-temp-unit": (v) => setTempUnitFahrenheit(v === "fahrenheit"),
    "fern-weather-city": (v) => {
      setCityName(v || "");
      setCityQuery(v || "");
    },
    "fern-volume-overlay-enabled": setVolumeOverlayEnabled,
    "fern-volume-edge-enabled": setVolumeEdgeEnabled,
    "fern-brightness-overlay-enabled": setBrightnessOverlayEnabled,
    "fern-brightness-edge-enabled": setBrightnessEdgeEnabled,
    "fern-volume-side": (v) => setVolumeSide(v === "right" ? "right" : "left"),
    "fern-brightness-side": (v) => setBrightnessSide(v === "left" ? "left" : "right"),
    "fern-edge-delay": setEdgeDelay,
    "fern-media-toast-enabled": (v) => setMediaToastEnabled(v === true || v === "true"),
    "fern-media-toast-position": (v) => setMediaToastPosition(normalizeToastPosition(String(v))),
    "fern-media-toast-duration": (v) =>
      setMediaToastDuration(String(normalizeToastDuration(v))),
    "fern-media-toast-monitor-mode": (v) => setMediaToastMonitorMode(normalizeMonitorMode(v)),
    "fern-media-toast-monitor-id": (v) => setMediaToastMonitorId(String(v ?? "")),
    "fern-media-toast-over-fullscreen": (v) =>
      setMediaToastOverFullscreen(v === true || v === "true"),
    "fern-media-prev-hotkey": (v) => setMediaPrevHotkey(String(v ?? "")),
    "fern-media-next-hotkey": (v) => setMediaNextHotkey(String(v ?? "")),
  };

  const toggleWeather = () => {
    const next = !weatherEnabled;
    setWeatherEnabled(next);
    saveSetting("fern-weather-enabled", String(next));
  };

  const toggleTempUnit = () => {
    const next = !tempUnitFahrenheit;
    setTempUnitFahrenheit(next);
    saveSetting("fern-temp-unit", next ? "fahrenheit" : "celsius");
  };

  const selectCity = async (city: {
    name: string;
    country: string;
    latitude: number;
    longitude: number;
  }) => {
    setCityName(city.name);
    setCityQuery(city.name);
    setShowCityDropdown(false);
    setCitySearchResults([]);
    localStorage.setItem("fern-weather-city", city.name);
    localStorage.setItem("fern-weather-lat", city.latitude.toString());
    localStorage.setItem("fern-weather-lon", city.longitude.toString());
    await invoke("save_setting", {
      key: "fern-weather-lat",
      value: city.latitude.toString(),
    }).catch(() => {});
    await invoke("save_setting", {
      key: "fern-weather-lon",
      value: city.longitude.toString(),
    }).catch(() => {});
    await invoke("save_setting", { key: "fern-weather-city", value: city.name }).catch(() => {});
    emit("weather-refresh", { lat: city.latitude, lon: city.longitude, city: city.name });
  };

  const handleCityClear = async () => {
    setCityName("");
    setCityQuery("");
    setShowCityDropdown(false);
    setCitySearchResults([]);
    localStorage.removeItem("fern-weather-city");
    localStorage.removeItem("fern-weather-lat");
    localStorage.removeItem("fern-weather-lon");
    await invoke("save_setting", { key: "fern-weather-lat", value: null }).catch(() => {});
    await invoke("save_setting", { key: "fern-weather-lon", value: null }).catch(() => {});
    await invoke("save_setting", { key: "fern-weather-city", value: null }).catch(() => {});
    emit("weather-refresh", true);
  };

  const toggleVolumeOverlay = () => {
    const next = !volumeOverlayEnabled;
    setVolumeOverlayEnabled(next);
    saveSetting("fern-volume-overlay-enabled", String(next));
  };

  const toggleVolumeEdge = () => {
    const next = !volumeEdgeEnabled;
    setVolumeEdgeEnabled(next);
    saveSetting("fern-volume-edge-enabled", String(next));
  };

  const toggleBrightnessOverlay = () => {
    const next = !brightnessOverlayEnabled;
    setBrightnessOverlayEnabled(next);
    saveSetting("fern-brightness-overlay-enabled", String(next));
  };

  const toggleBrightnessEdge = () => {
    const next = !brightnessEdgeEnabled;
    setBrightnessEdgeEnabled(next);
    saveSetting("fern-brightness-edge-enabled", String(next));
  };

  const handleVolumeSideChange = (val: string) => {
    const side = val === "right" ? "right" : "left";
    setVolumeSide(side);
    saveSetting("fern-volume-side", side);
  };

  const handleBrightnessSideChange = (val: string) => {
    const side = val === "left" ? "left" : "right";
    setBrightnessSide(side);
    saveSetting("fern-brightness-side", side);
  };

  const handleEdgeDelayChange = (val: string) => {
    setEdgeDelay(val);
    saveSetting("fern-edge-delay", val);
  };

  const toggleMediaToast = () => {
    const next = !mediaToastEnabled;
    setMediaToastEnabled(next);
    saveSetting("fern-media-toast-enabled", String(next));
  };

  const handleMediaToastPositionChange = (val: string) => {
    const normalized = normalizeToastPosition(val);
    setMediaToastPosition(normalized);
    saveSetting("fern-media-toast-position", normalized);
  };

  const handleMediaToastDurationChange = (val: string) => {
    const normalized = String(normalizeToastDuration(val));
    setMediaToastDuration(normalized);
    saveSetting("fern-media-toast-duration", normalized);
  };

  const handleMediaToastMonitorModeChange = (mode: MonitorMode) => {
    const normalized = normalizeMonitorMode(mode);
    setMediaToastMonitorMode(normalized);
    saveSetting("fern-media-toast-monitor-mode", normalized);
  };

  const handleMediaToastMonitorIdChange = (id: string) => {
    setMediaToastMonitorId(id);
    saveSetting("fern-media-toast-monitor-id", id);
  };

  const toggleMediaToastOverFullscreen = () => {
    const next = !mediaToastOverFullscreen;
    setMediaToastOverFullscreen(next);
    saveSetting("fern-media-toast-over-fullscreen", String(next));
  };

  const handleMediaPrevHotkeyChange = (val: string) => {
    setMediaPrevHotkey(val);
    saveSetting("fern-media-prev-hotkey", val).finally(() => {
      invoke("reload_hotkeys").catch(() => {});
    });
  };

  const handleMediaNextHotkeyChange = (val: string) => {
    setMediaNextHotkey(val);
    saveSetting("fern-media-next-hotkey", val).finally(() => {
      invoke("reload_hotkeys").catch(() => {});
    });
  };

  return {
    hydrate,
    syncMap,
    state: {
      weatherEnabled,
      toggleWeather,
      tempUnitFahrenheit,
      toggleTempUnit,
      cityName,
      cityQuery,
      setCityQuery,
      citySearchResults,
      showCityDropdown,
      setShowCityDropdown,
      selectCity,
      handleCityClear,
      volumeOverlayEnabled,
      toggleVolumeOverlay,
      volumeEdgeEnabled,
      toggleVolumeEdge,
      volumeSide,
      handleVolumeSideChange,
      brightnessOverlayEnabled,
      toggleBrightnessOverlay,
      brightnessEdgeEnabled,
      toggleBrightnessEdge,
      brightnessSide,
      handleBrightnessSideChange,
      edgeDelay,
      handleEdgeDelayChange,
      mediaToastEnabled,
      toggleMediaToast,
      mediaToastPosition,
      handleMediaToastPositionChange,
      mediaToastDuration,
      handleMediaToastDurationChange,
      mediaToastMonitorMode,
      handleMediaToastMonitorModeChange,
      mediaToastMonitorId,
      handleMediaToastMonitorIdChange,
      mediaToastOverFullscreen,
      toggleMediaToastOverFullscreen,
      mediaPrevHotkey,
      handleMediaPrevHotkeyChange,
      mediaNextHotkey,
      handleMediaNextHotkeyChange,
    },
  };
}
