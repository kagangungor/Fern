import { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  DEFAULT_ACCENT_COLOR,
  hexToHsl,
  STYLE_OPACITY,
  THEME_STYLES,
  type ThemePreset,
} from "../../theme";
import {
  applySetting,
  readBool,
  saveSetting,
  type SettingsGetter,
  type SettingsSyncMap,
} from "./shared";

export function useAppearanceSettings() {
  const [glassWallpaperEnabled, setGlassWallpaperEnabled] = useState(
    () => localStorage.getItem("fern-glass-wallpaper") !== "false"
  );
  const [cornersEnabled, setCornersEnabled] = useState(
    () => localStorage.getItem("fern-corners-enabled") === "true"
  );
  const [scale, setScale] = useState(
    () => parseFloat(localStorage.getItem("fern-scale") || "1.0")
  );
  const [themeStyle, setThemeStyle] = useState(
    () => localStorage.getItem("fern-theme-style") || "solid"
  );
  const [themeMode, setThemeMode] = useState(
    () => localStorage.getItem("fern-theme-mode") || "dark"
  );
  const [themeColor, setThemeColor] = useState(
    () => localStorage.getItem("fern-theme-color") || "#161618"
  );
  const [themeOpacity, setThemeOpacity] = useState(() => {
    const val = localStorage.getItem("fern-theme-opacity");
    return val !== null ? parseFloat(val) : 0.8;
  });
  const [themeSaturation, setThemeSaturation] = useState(() => {
    const val = localStorage.getItem("fern-theme-saturation");
    return val !== null ? parseFloat(val) : 0.5;
  });
  const [themeAccent, setThemeAccent] = useState(
    () => localStorage.getItem("fern-theme-accent") || "mono"
  );
  const [themeAccentColor, setThemeAccentColor] = useState(
    () => localStorage.getItem("fern-theme-accent-color") || DEFAULT_ACCENT_COLOR
  );

  // Listen for system accent changes (adaptive theme)
  useEffect(() => {
    const unlisten = listen<string>("system-accent-changed", (event) => {
      const mode = localStorage.getItem("fern-theme-mode") || "dark";
      if (mode === "adaptive") {
        try {
          const hsl = hexToHsl(event.payload);
          setThemeSaturation(hsl.s / 100);
        } catch (e) {
          console.error("Failed to parse system accent color change HSL:", e);
        }
      }
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  const hydrate = useCallback((getVal: SettingsGetter) => {
    applySetting(getVal("fern-corners-enabled"), setCornersEnabled, readBool);
    applySetting(getVal("fern-glass-wallpaper"), setGlassWallpaperEnabled, (v) => v !== "false");
    applySetting(getVal("fern-scale"), setScale, parseFloat);
    applySetting(getVal("fern-theme-style"), setThemeStyle, (v) => v);
    applySetting(getVal("fern-theme-mode"), setThemeMode, (v) => v);
    const savedColor = getVal("fern-theme-color");
    const normalizedColor =
      getVal("fern-theme-brightness") !== undefined && savedColor?.toLowerCase() === "#8e8e93"
        ? "#161618"
        : savedColor;
    applySetting(normalizedColor, setThemeColor, (v) => v);
    applySetting(getVal("fern-theme-opacity"), setThemeOpacity, parseFloat);
    for (const s of THEME_STYLES) {
      const perStyleKey = `fern-theme-opacity-${s}`;
      const perStyleVal = getVal(perStyleKey);
      if (perStyleVal !== null) {
        localStorage.setItem(perStyleKey, perStyleVal);
      }
    }
    applySetting(getVal("fern-theme-saturation"), setThemeSaturation, parseFloat);
    applySetting(getVal("fern-theme-accent"), setThemeAccent, (v) => v);
    applySetting(getVal("fern-theme-accent-color"), setThemeAccentColor, (v) => v);
  }, []);

  const syncMap: SettingsSyncMap = {
    "fern-corners-enabled": setCornersEnabled,
    "fern-scale": setScale,
    "fern-glass-wallpaper": (v) => setGlassWallpaperEnabled(v !== "false" && v !== false),
    "fern-theme-style": (v) => setThemeStyle(String(v)),
    "fern-theme-mode": setThemeMode,
    "fern-theme-color": setThemeColor,
    "fern-theme-opacity": setThemeOpacity,
    "fern-theme-saturation": setThemeSaturation,
    "fern-theme-accent": (v) => setThemeAccent(String(v)),
    "fern-theme-accent-color": (v) => setThemeAccentColor(String(v)),
  };

  const toggleGlassWallpaper = () => {
    const next = !glassWallpaperEnabled;
    setGlassWallpaperEnabled(next);
    saveSetting("fern-glass-wallpaper", String(next));
  };

  const toggleCorners = () => {
    const next = !cornersEnabled;
    setCornersEnabled(next);
    saveSetting("fern-corners-enabled", String(next));
  };

  const handleScaleChange = (val: number) => {
    setScale(val);
    saveSetting("fern-scale", val.toString());
  };

  const handleThemeModeChange = async (mode: string) => {
    setThemeMode(mode);
    saveSetting("fern-theme-mode", mode);

    if (mode === "adaptive") {
      try {
        const accentHex = await invoke<string>("get_system_accent_color");
        const hsl = hexToHsl(accentHex);
        setThemeSaturation(hsl.s / 100);
        saveSetting("fern-theme-saturation", String(hsl.s / 100));
      } catch (e) {
        console.error("Failed to parse adaptive accent HSL:", e);
      }
    }
  };

  const handleThemeColorChange = (color: string) => {
    setThemeColor(color);
    saveSetting("fern-theme-color", color);

    try {
      const hsl = hexToHsl(color);
      setThemeSaturation(hsl.s / 100);
      saveSetting("fern-theme-saturation", String(hsl.s / 100));
    } catch (e) {
      console.error("Failed to parse custom color HSL:", e);
    }
  };

  const handleOpacityChange = (value: number) => {
    setThemeOpacity(value);
    saveSetting("fern-theme-opacity", String(value));
    saveSetting(`fern-theme-opacity-${themeStyle}`, String(value));
  };

  const handleSaturationChange = (value: number) => {
    setThemeSaturation(value);
    saveSetting("fern-theme-saturation", String(value));
  };

  const handleThemeStyleChange = (style: string) => {
    setThemeStyle(style);
    saveSetting("fern-theme-style", style);
    const saved = localStorage.getItem(`fern-theme-opacity-${style}`);
    const parsed = saved !== null ? parseFloat(saved) : NaN;
    const opacity =
      Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : STYLE_OPACITY[style];
    if (opacity !== undefined) {
      setThemeOpacity(opacity);
      saveSetting("fern-theme-opacity", String(opacity));
    }
  };

  const handleAccentChange = (accent: string) => {
    setThemeAccent(accent);
    saveSetting("fern-theme-accent", accent);
  };

  const handleAccentColorChange = (color: string) => {
    setThemeAccentColor(color);
    saveSetting("fern-theme-accent-color", color);
  };

  const applyThemePreset = (preset: ThemePreset) => {
    setThemeMode("custom");
    setThemeColor(preset.color);
    setThemeSaturation(preset.saturation);
    setThemeAccent("custom");
    setThemeAccentColor(preset.accent);
    saveSetting("fern-theme-mode", "custom");
    saveSetting("fern-theme-color", preset.color);
    saveSetting("fern-theme-saturation", String(preset.saturation));
    saveSetting("fern-theme-accent", "custom");
    saveSetting("fern-theme-accent-color", preset.accent);
  };

  return {
    hydrate,
    syncMap,
    state: {
      scale,
      handleScaleChange,
      cornersEnabled,
      toggleCorners,
      themeStyle,
      handleThemeStyleChange,
      themeMode,
      handleThemeModeChange,
      themeColor,
      handleThemeColorChange,
      themeOpacity,
      handleOpacityChange,
      themeSaturation,
      handleSaturationChange,
      themeAccent,
      handleAccentChange,
      themeAccentColor,
      handleAccentColorChange,
      applyThemePreset,
      glassWallpaperEnabled,
      toggleGlassWallpaper,
    },
  };
}
