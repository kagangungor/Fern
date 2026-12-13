import { invoke } from "@tauri-apps/api/core";
import { Play, Info, AlertTriangle, ArrowUpRight } from "lucide-react";
import { SettingRow } from "./SettingRow";
import { SettingGroup } from "./SettingGroup";
import { Dropdown } from "./Dropdown";
import { EdgeArea } from "./EdgeArea";
import { ShortcutRecorder } from "./ShortcutRecorder";
import type { MonitorInfo, MonitorMode, SettingsTab } from "./types";
import type { MediaToastPosition } from "../mediaToastHelpers";
import { useT } from "../i18n";

interface OverlaysTabProps {
  activeSubTab?: string;
  volumeOverlayEnabled: boolean;
  toggleVolumeOverlay: () => void;
  volumeEdgeEnabled: boolean;
  toggleVolumeEdge: () => void;
  volumeSide: "left" | "right";
  handleVolumeSideChange: (side: string) => void;
  brightnessOverlayEnabled: boolean;
  toggleBrightnessOverlay: () => void;
  brightnessEdgeEnabled: boolean;
  toggleBrightnessEdge: () => void;
  brightnessSide: "left" | "right";
  handleBrightnessSideChange: (side: string) => void;
  edgeDelay: string;
  handleEdgeDelayChange: (delay: string) => void;
  mediaToastEnabled: boolean;
  toggleMediaToast: () => void;
  mediaToastPosition: MediaToastPosition;
  handleMediaToastPositionChange: (pos: string) => void;
  mediaToastDuration: string;
  handleMediaToastDurationChange: (duration: string) => void;
  mediaToastMonitorMode: MonitorMode;
  handleMediaToastMonitorModeChange: (mode: MonitorMode) => void;
  mediaToastMonitorId: string;
  handleMediaToastMonitorIdChange: (id: string) => void;
  mediaToastOverFullscreen: boolean;
  toggleMediaToastOverFullscreen: () => void;
  mediaPrevHotkey: string;
  handleMediaPrevHotkeyChange: (shortcut: string) => void;
  mediaNextHotkey: string;
  handleMediaNextHotkeyChange: (shortcut: string) => void;
  monitors: MonitorInfo[];
  directFlipProtection: boolean;
  directFlipPauseHooks: boolean;
  onNavigate: (tab: SettingsTab, subTab?: string, sectionId?: string, targetId?: string) => void;
}

export function OverlaysTab({
  activeSubTab = "hud",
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
  monitors,
  directFlipProtection,
  directFlipPauseHooks,
  onNavigate,
}: OverlaysTabProps) {
  const t = useT();
  const hasAnyEdge = (volumeOverlayEnabled && volumeEdgeEnabled) || (brightnessOverlayEnabled && brightnessEdgeEnabled);

  if (activeSubTab === "toast") {
    return (
      <>
        <SettingGroup id="overlays-media-toast" title={t("overlays.mediaToast.group")}>
          <SettingRow
            label={t("overlays.mediaToast.enabled")}
            desc={t("overlays.mediaToast.enabled.desc")}
            divider={mediaToastEnabled}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {mediaToastEnabled && (
                <button
                  type="button"
                  className="settings-btn"
                  onClick={() => invoke("preview_media_toast").catch(() => {})}
                >
                  <Play size={12} strokeWidth={1.75} />
                  {t("overlays.mediaToast.preview")}
                </button>
              )}
              <label className="toggle-switch">
                <input type="checkbox" checked={mediaToastEnabled} onChange={toggleMediaToast} />
                <span className="slider"></span>
              </label>
            </div>
          </SettingRow>

          {mediaToastEnabled && (
            <>
              <SettingRow
                label={t("overlays.mediaToast.position")}
                desc={t("overlays.mediaToast.position.desc")}
              >
                <Dropdown
                  value={mediaToastPosition}
                  onChange={handleMediaToastPositionChange}
                  options={[
                    { value: "top-left", label: t("overlays.mediaToast.pos.topLeft") },
                    { value: "top-right", label: t("overlays.mediaToast.pos.topRight") },
                    { value: "bottom-left", label: t("overlays.mediaToast.pos.bottomLeft") },
                    { value: "bottom-right", label: t("overlays.mediaToast.pos.bottomRight") },
                  ]}
                />
              </SettingRow>

              <SettingRow
                label={t("overlays.mediaToast.duration")}
                desc={t("overlays.mediaToast.duration.desc")}
              >
                <Dropdown
                  value={mediaToastDuration}
                  onChange={handleMediaToastDurationChange}
                  options={[
                    { value: "2000", label: t("overlays.mediaToast.duration.2s") },
                    { value: "3000", label: t("overlays.mediaToast.duration.3s") },
                    { value: "4000", label: t("overlays.mediaToast.duration.4s") },
                  ]}
                />
              </SettingRow>

              <SettingRow
                label={t("overlays.mediaToast.monitor")}
                desc={t("overlays.mediaToast.monitor.desc")}
              >
                <Dropdown
                  value={mediaToastMonitorMode}
                  onChange={(v) => handleMediaToastMonitorModeChange(v as MonitorMode)}
                  options={[
                    { value: "primary", label: t("common.monitors.primary") },
                    { value: "all", label: t("common.monitors.all") },
                    { value: "specific", label: t("common.monitors.specific") },
                  ]}
                />
              </SettingRow>

              {mediaToastMonitorMode === "specific" && (
                <SettingRow
                  label={t("common.monitor")}
                  desc={t("overlays.mediaToast.monitor.desc")}
                  nested
                >
                  <Dropdown
                    value={mediaToastMonitorId}
                    onChange={handleMediaToastMonitorIdChange}
                    placeholder={monitors.length === 0 ? t("common.loading") : undefined}
                    options={monitors.map((m) => ({
                      value: m.id,
                      label: `${m.label}${m.is_primary ? ` (${t("common.primary")})` : ""}`,
                    }))}
                  />
                </SettingRow>
              )}

              <SettingRow
                label={t("overlays.mediaToast.overFullscreen")}
                desc={t("overlays.mediaToast.overFullscreen.desc")}
                divider={false}
              >
                <label className="toggle-switch">
                  <input
                    type="checkbox"
                    checked={mediaToastOverFullscreen}
                    onChange={toggleMediaToastOverFullscreen}
                  />
                  <span className="slider"></span>
                </label>
              </SettingRow>

              <div className="setting-info-note">
                <Info size={13} strokeWidth={1.75} style={{ flexShrink: 0, marginTop: 1, opacity: 0.75 }} />
                <span>{t("overlays.mediaToast.fullscreenNote")}</span>
              </div>

              {directFlipProtection && directFlipPauseHooks && (
                <div className="announcement-card warn setting-inline-warning">
                  <AlertTriangle
                    size={14}
                    strokeWidth={1.75}
                    style={{ flexShrink: 0, marginTop: 1, color: "#fbbf24" }}
                  />
                  <div className="announcement-copy" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <span style={{ opacity: 0.92 }}>{t("overlays.mediaToast.pauseHooksWarning")}</span>
                    <div>
                      <button
                        type="button"
                        className="settings-btn"
                        onClick={() => onNavigate("general", undefined, "general-advanced", "setting-direct-flip-pause-hooks")}
                      >
                        {t("overlays.mediaToast.goToPauseHooks")}
                        <ArrowUpRight size={12} strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </SettingGroup>

        {mediaToastEnabled && (
          <SettingGroup id="overlays-media-hotkeys" title={t("settings.group.hotkeys")}>
            <SettingRow
              label={t("overlays.mediaToast.prevHotkey")}
              desc={t("overlays.mediaToast.prevHotkey.desc")}
            >
              <ShortcutRecorder value={mediaPrevHotkey} onCommit={handleMediaPrevHotkeyChange} />
            </SettingRow>

            <SettingRow
              label={t("overlays.mediaToast.nextHotkey")}
              desc={t("overlays.mediaToast.nextHotkey.desc")}
              divider={false}
            >
              <ShortcutRecorder value={mediaNextHotkey} onCommit={handleMediaNextHotkeyChange} />
            </SettingRow>
          </SettingGroup>
        )}
      </>
    );
  }

  return (
    <>
      <SettingGroup id="overlays-main" title={t("overlays.group")}>
        <SettingRow label={t("overlays.volume")} desc={t("overlays.volume.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={volumeOverlayEnabled} onChange={toggleVolumeOverlay} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        {volumeOverlayEnabled && (
          <>
            <SettingRow label={t("overlays.volumeSide")} desc={t("overlays.volumeSide.desc")} nested>
              <Dropdown
                value={volumeSide}
                onChange={handleVolumeSideChange}
                options={[
                  { value: "left", label: t("common.side.left") },
                  { value: "right", label: t("common.side.right") },
                ]}
              />
            </SettingRow>

            <SettingRow label={t("overlays.edgeHover")} desc={t("overlays.edgeHover.left")} nested>
              <label className="toggle-switch">
                <input type="checkbox" checked={volumeEdgeEnabled} onChange={toggleVolumeEdge} />
                <span className="slider"></span>
              </label>
            </SettingRow>
          </>
        )}

        <SettingRow
          label={t("overlays.brightness")}
          desc={t("overlays.brightness.desc")}
          divider={brightnessOverlayEnabled}
        >
          <label className="toggle-switch">
            <input type="checkbox" checked={brightnessOverlayEnabled} onChange={toggleBrightnessOverlay} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        {brightnessOverlayEnabled && (
          <>
            <SettingRow label={t("overlays.brightnessSide")} desc={t("overlays.brightnessSide.desc")} nested>
              <Dropdown
                value={brightnessSide}
                onChange={handleBrightnessSideChange}
                options={[
                  { value: "left", label: t("common.side.left") },
                  { value: "right", label: t("common.side.right") },
                ]}
              />
            </SettingRow>

            <SettingRow label={t("overlays.edgeHover")} desc={t("overlays.edgeHover.right")} nested divider={false}>
              <label className="toggle-switch">
                <input type="checkbox" checked={brightnessEdgeEnabled} onChange={toggleBrightnessEdge} />
                <span className="slider"></span>
              </label>
            </SettingRow>
          </>
        )}
      </SettingGroup>

      {hasAnyEdge && (
        <SettingGroup id="overlays-edge" title={t("settings.group.edgeTriggers")}>
          <EdgeArea settingKey="fern-overlay-edge-area" />
          <SettingRow label={t("overlays.edgeDelay")} desc={t("overlays.edgeDelay.desc")} divider={false}>
            <Dropdown
              value={edgeDelay}
              onChange={handleEdgeDelayChange}
              options={[
                { value: "0", label: "0 ms" },
                { value: "150", label: "150 ms" },
                { value: "300", label: "300 ms" },
                { value: "500", label: "500 ms" },
              ]}
            />
          </SettingRow>
        </SettingGroup>
      )}
    </>
  );
}
