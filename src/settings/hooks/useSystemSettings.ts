import { useState, useEffect, useCallback, type MutableRefObject } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getVersion } from "@tauri-apps/api/app";
import type { UpdateCheckResult } from "../../updater";
import type { MonitorInfo } from "../types";
import {
  applySetting,
  readBool,
  saveSetting,
  type SettingsGetter,
  type SettingsSyncMap,
} from "./shared";

export function useSystemSettings(reloadAllRef: MutableRefObject<() => Promise<void>>) {
  const [autostart, setAutostart] = useState(false);
  const [showUpdateIndicator, setShowUpdateIndicator] = useState(
    () => localStorage.getItem("fern-show-update-indicator") !== "false"
  );
  const [weekStart, setWeekStart] = useState<"auto" | "sunday" | "monday">(
    () => (localStorage.getItem("fern-week-start") as "auto" | "sunday" | "monday") || "auto"
  );
  const [timeFormat24h, setTimeFormat24h] = useState(
    () => localStorage.getItem("fern-time-format-24h") === "true"
  );
  const [memorySaver, setMemorySaver] = useState(
    () => localStorage.getItem("fern-memory-saver") === "true"
  );
  const [directFlipProtection, setDirectFlipProtection] = useState(
    () => localStorage.getItem("fern-direct-flip-protection") !== "false"
  );
  const [directFlipPauseHooks, setDirectFlipPauseHooks] = useState(
    () => localStorage.getItem("fern-direct-flip-pause-hooks") === "true"
  );
  const [webviewDisableGpu, setWebviewDisableGpu] = useState(
    () => localStorage.getItem("fern-webview-disable-gpu") === "true"
  );
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [lowBatteryThreshold, setLowBatteryThreshold] = useState(20);
  const [hasBattery, setHasBattery] = useState(
    () => localStorage.getItem("fern-has-battery") !== "false"
  );
  const [updateStatus, setUpdateStatus] = useState<
    "idle" | "checking" | "available" | "uptodate" | "error" | "downloading" | "installing"
  >("idle");
  const [updateVersion, setUpdateVersion] = useState("");
  const [appVersion, setAppVersion] = useState("");
  const [autoUpdate, setAutoUpdate] = useState(
    () => localStorage.getItem("fern-auto-update") === "true"
  );
  const [prereleaseChannel, setPrereleaseChannel] = useState(
    () => localStorage.getItem("fern-update-channel") === "prerelease"
  );
  const [exportStatus, setExportStatus] = useState<"idle" | "exporting" | "success" | "error">(
    "idle"
  );
  const [importStatus, setImportStatus] = useState<"idle" | "importing" | "success" | "error">(
    "idle"
  );
  const [resetStatus, setResetStatus] = useState<"idle" | "confirm" | "resetting">("idle");
  const [uninstallStatus, setUninstallStatus] = useState<
    "idle" | "confirm" | "uninstalling" | "error"
  >("idle");
  const [uninstallError, setUninstallError] = useState("");

  // Update checker
  const checkForUpdates = async (manual = true) => {
    setUpdateStatus("checking");
    try {
      const result = await invoke<UpdateCheckResult>("check_for_updates", { force: manual });
      if (result.available) {
        setUpdateStatus("available");
        setUpdateVersion(result.version ?? "");
      } else {
        setUpdateStatus("uptodate");
      }
    } catch (e) {
      console.error("Updater error:", e);
      setUpdateStatus("error");
    }
  };

  const installUpdate = async () => {
    try {
      setUpdateStatus("downloading");
      await invoke("install_update");
      setUpdateStatus("idle");
    } catch (e) {
      console.error(e);
      setUpdateStatus("error");
    }
  };

  // Initialize system probes on mount
  useEffect(() => {
    invoke<boolean>("get_autostart")
      .then(setAutostart)
      .catch(() => {});

    getVersion()
      .then((ver) => setAppVersion(ver))
      .catch(() => setAppVersion(""));

    invoke<boolean>("has_battery")
      .then((present) => {
        setHasBattery(present);
        localStorage.setItem("fern-has-battery", String(present));
      })
      .catch(() => {});

    checkForUpdates(false);
  }, []);

  // Monitors list + live refresh
  useEffect(() => {
    const refreshMonitors = () => {
      invoke<MonitorInfo[]>("get_monitors").then(setMonitors).catch(() => {});
    };
    refreshMonitors();
    const unlisten = listen("monitors-changed", refreshMonitors);
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  // Reflect install progress triggered from any window (including auto-update).
  useEffect(() => {
    const unlisten = listen<{ status: string; progress?: number }>(
      "auto-update-status",
      (event) => {
        switch (event.payload.status) {
          case "downloading":
            setUpdateStatus("downloading");
            break;
          case "installing":
            setUpdateStatus("installing");
            break;
          case "done":
            setUpdateStatus((prev) =>
              prev === "downloading" || prev === "installing" ? "idle" : prev
            );
            break;
        }
      }
    );
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  const hydrate = useCallback((getVal: SettingsGetter) => {
    applySetting(getVal("fern-time-format-24h"), setTimeFormat24h, readBool);
    applySetting(getVal("fern-memory-saver"), setMemorySaver, readBool);
    applySetting(getVal("fern-direct-flip-protection"), setDirectFlipProtection, readBool);
    applySetting(getVal("fern-direct-flip-pause-hooks"), setDirectFlipPauseHooks, readBool);
    applySetting(getVal("fern-webview-disable-gpu"), setWebviewDisableGpu, readBool);
    applySetting(getVal("fern-show-update-indicator"), setShowUpdateIndicator, readBool);
    applySetting(getVal("fern-auto-update"), setAutoUpdate, readBool);
    applySetting(
      getVal("fern-update-channel"),
      setPrereleaseChannel,
      (v) => v === "prerelease"
    );
    applySetting(
      getVal("fern-week-start"),
      setWeekStart,
      (v) => (v as "auto" | "sunday" | "monday") || "auto"
    );
    applySetting(getVal("fern-low-battery-threshold"), setLowBatteryThreshold, parseInt);
  }, []);

  const syncMap: SettingsSyncMap = {
    "fern-show-update-indicator": setShowUpdateIndicator,
    "fern-time-format-24h": setTimeFormat24h,
    "fern-week-start": (v: string) =>
      setWeekStart((v as "auto" | "sunday" | "monday") || "auto"),
    "fern-memory-saver": setMemorySaver,
    "fern-direct-flip-protection": (v) =>
      setDirectFlipProtection(v !== false && v !== "false"),
    "fern-direct-flip-pause-hooks": (v) =>
      setDirectFlipPauseHooks(v === true || v === "true"),
    "fern-webview-disable-gpu": (v) => setWebviewDisableGpu(v === true || v === "true"),
    "fern-low-battery-threshold": setLowBatteryThreshold,
    "fern-auto-update": setAutoUpdate,
    "fern-update-channel": (v) => setPrereleaseChannel(v === "prerelease"),
  };

  const toggleAutostart = async () => {
    try {
      const currentlyEnabled = await invoke<boolean>("get_autostart");
      if (currentlyEnabled) {
        await invoke("set_autostart", { enabled: false });
        setAutostart(false);
      } else {
        await invoke("set_autostart", { enabled: true });
        setAutostart(true);
      }
    } catch (err) {}
  };

  const toggleUpdateIndicator = () => {
    const next = !showUpdateIndicator;
    setShowUpdateIndicator(next);
    saveSetting("fern-show-update-indicator", String(next));
  };

  const changeWeekStart = (val: "auto" | "sunday" | "monday") => {
    setWeekStart(val);
    saveSetting("fern-week-start", val);
  };

  const toggleTimeFormat24h = () => {
    const next = !timeFormat24h;
    setTimeFormat24h(next);
    saveSetting("fern-time-format-24h", String(next));
  };

  const toggleMemorySaver = () => {
    const next = !memorySaver;
    setMemorySaver(next);
    saveSetting("fern-memory-saver", String(next));
  };

  const toggleDirectFlipProtection = () => {
    const next = !directFlipProtection;
    setDirectFlipProtection(next);
    saveSetting("fern-direct-flip-protection", String(next));
  };

  const toggleDirectFlipPauseHooks = () => {
    const next = !directFlipPauseHooks;
    setDirectFlipPauseHooks(next);
    saveSetting("fern-direct-flip-pause-hooks", String(next));
  };

  const toggleWebviewDisableGpu = () => {
    const next = !webviewDisableGpu;
    setWebviewDisableGpu(next);
    saveSetting("fern-webview-disable-gpu", String(next));
  };

  const toggleAutoUpdate = () => {
    const next = !autoUpdate;
    setAutoUpdate(next);
    saveSetting("fern-auto-update", String(next));
  };

  const togglePrereleaseChannel = async () => {
    const next = !prereleaseChannel;
    const value = next ? "prerelease" : "stable";
    setPrereleaseChannel(next);
    localStorage.setItem("fern-update-channel", value);
    await invoke("save_setting", { key: "fern-update-channel", value }).catch(console.error);
    checkForUpdates();
  };

  const handleThresholdChange = (val: number) => {
    setLowBatteryThreshold(val);
    saveSetting("fern-low-battery-threshold", val.toString());
  };

  const handleExportSettings = async () => {
    setExportStatus("exporting");
    try {
      const saved = await invoke<boolean>("export_settings_dialog");
      if (saved) {
        setExportStatus("success");
        setTimeout(() => setExportStatus("idle"), 2000);
      } else {
        setExportStatus("idle");
      }
    } catch (e) {
      console.error("Export failed:", e);
      setExportStatus("error");
      setTimeout(() => setExportStatus("idle"), 3000);
    }
  };

  const handleImportSettings = async () => {
    setImportStatus("importing");
    try {
      const imported = await invoke<boolean>("import_settings_dialog");
      if (imported) {
        await reloadAllRef.current();
        setImportStatus("success");
        setTimeout(() => setImportStatus("idle"), 2000);
      } else {
        setImportStatus("idle");
      }
    } catch (e) {
      console.error("Import failed:", e);
      setImportStatus("error");
      setTimeout(() => setImportStatus("idle"), 3000);
    }
  };

  const handleResetSettings = async () => {
    if (resetStatus === "idle") {
      setResetStatus("confirm");
      setTimeout(() => setResetStatus((s) => (s === "confirm" ? "idle" : s)), 4000);
      return;
    }
    if (resetStatus !== "confirm") return;

    setResetStatus("resetting");
    try {
      await invoke("reset_settings");
      localStorage.clear();
      await invoke("restart_fern");
    } catch (e) {
      console.error("Reset failed:", e);
      setResetStatus("idle");
    }
  };

  const handleUninstallFern = async () => {
    if (uninstallStatus === "idle" || uninstallStatus === "error") {
      setUninstallStatus("confirm");
      setTimeout(() => setUninstallStatus((s) => (s === "confirm" ? "idle" : s)), 4000);
      return;
    }
    if (uninstallStatus !== "confirm") return;

    setUninstallStatus("uninstalling");
    try {
      await invoke("uninstall_fern");
    } catch (e) {
      console.error("Uninstall failed:", e);
      setUninstallError(typeof e === "string" ? e : String((e as Error)?.message ?? e));
      setUninstallStatus("error");
      setTimeout(() => setUninstallStatus((s) => (s === "error" ? "idle" : s)), 12000);
    }
  };

  return {
    hydrate,
    syncMap,
    monitors,
    state: {
      autostart,
      toggleAutostart,
      autoUpdate,
      toggleAutoUpdate,
      prereleaseChannel,
      togglePrereleaseChannel,
      lowBatteryThreshold,
      handleThresholdChange,
      timeFormat24h,
      toggleTimeFormat24h,
      weekStart,
      changeWeekStart,
      memorySaver,
      toggleMemorySaver,
      directFlipProtection,
      toggleDirectFlipProtection,
      directFlipPauseHooks,
      toggleDirectFlipPauseHooks,
      webviewDisableGpu,
      toggleWebviewDisableGpu,
      showUpdateIndicator,
      toggleUpdateIndicator,
      hasBattery,
      monitors,
      updateStatus,
      updateVersion,
      appVersion,
      checkForUpdates,
      installUpdate,
      exportStatus,
      importStatus,
      handleExportSettings,
      handleImportSettings,
      resetStatus,
      handleResetSettings,
      uninstallStatus,
      uninstallError,
      handleUninstallFern,
    },
  };
}
