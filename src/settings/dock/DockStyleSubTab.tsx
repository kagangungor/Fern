import type { ChangeEvent, CSSProperties } from "react";
import { RotateCcw } from "lucide-react";
import { SettingGroup } from "../SettingGroup";
import { SettingRow } from "../SettingRow";
import { Dropdown } from "../Dropdown";
import { useT } from "../../i18n";

const START_ICON_PRESETS = [
  { key: "default", src: "/fern.png", label: "Fern" },
  { key: "windows", src: "/windows.png", label: "Windows" },
];

const startIconTileStyle = (active: boolean): CSSProperties => ({
  width: "48px",
  height: "48px",
  borderRadius: "12px",
  border: active
    ? "2px solid var(--fern-accent, #007aff)"
    : "2px solid var(--fern-border, rgba(255,255,255,0.1))",
  background: active
    ? "color-mix(in srgb, var(--fern-accent, #007aff) 15%, transparent)"
    : "var(--fern-group-bg, rgba(255,255,255,0.05))",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  transition: "all 0.15s ease",
  padding: "6px",
  color: "var(--text-muted, rgba(255,255,255,0.5))",
});

export interface DockStyleSubTabProps {
  dockMode: string;
  dockIndicator: string;
  changeDockIndicator: (indicator: string) => void;
  dockIconOnly: boolean;
  toggleDockIconOnly: () => void;
  dockStripDarkPlate: boolean;
  toggleDockStripDarkPlate: () => void;
  dockAdaptive: boolean;
  toggleDockAdaptive: () => void;
  dockFloatGap: string;
  changeDockFloatGap: (value: string) => void;
  startIcon: string;
  handleStartIconChange: (icon: string) => void;
  handleStartIconUpload: (e: ChangeEvent<HTMLInputElement>) => void;
}

export function DockStyleSubTab({
  dockMode,
  dockIndicator,
  changeDockIndicator,
  dockIconOnly,
  toggleDockIconOnly,
  dockStripDarkPlate,
  toggleDockStripDarkPlate,
  dockAdaptive,
  toggleDockAdaptive,
  dockFloatGap,
  changeDockFloatGap,
  startIcon,
  handleStartIconChange,
  handleStartIconUpload,
}: DockStyleSubTabProps) {
  const t = useT();

  return (
    <>
      <SettingGroup id="dock-style" title={t("dock.section.style")}>
        <SettingRow label={t("dock.indicator")} desc={t("dock.indicator.desc")}>
          <Dropdown
            value={dockIndicator}
            onChange={changeDockIndicator}
            options={[
              { value: "dot", label: t("dock.indicator.dot") },
              { value: "dots", label: t("dock.indicator.dots") },
              { value: "bar", label: t("dock.indicator.bar") },
            ]}
          />
        </SettingRow>

        <SettingRow label={t("dock.iconOnly")} desc={t("dock.iconOnly.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={dockIconOnly} onChange={toggleDockIconOnly} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow label={t("dock.stripDarkPlate")} desc={t("dock.stripDarkPlate.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={dockStripDarkPlate} onChange={toggleDockStripDarkPlate} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        {dockMode === "fixed" && (
          <SettingRow label={t("dock.adaptive")} desc={t("dock.adaptive.desc")}>
            <label className="toggle-switch">
              <input type="checkbox" checked={dockAdaptive} onChange={toggleDockAdaptive} />
              <span className="slider"></span>
            </label>
          </SettingRow>
        )}

        <SettingRow label={t("dock.float")} desc={t("dock.float.desc")} divider={false}>
          <Dropdown
            value={dockFloatGap}
            options={[
              { value: "0", label: t("dock.float.off") },
              { value: "8", label: t("dock.float.small") },
              { value: "16", label: t("dock.float.medium") },
              { value: "28", label: t("dock.float.large") },
            ]}
            onChange={changeDockFloatGap}
          />
        </SettingRow>
      </SettingGroup>

      <SettingGroup id="dock-start-icon" title={t("settings.group.startIcon")}>
        <div
          className="setting-item no-icon"
          style={{ flexDirection: "column", alignItems: "flex-start", gap: "12px" }}
        >
          <div className="setting-info" style={{ marginRight: 0 }}>
            <span className="setting-label">{t("dock.startIcon")}</span>
            <span className="setting-desc">{t("dock.startIcon.desc")}</span>
          </div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {START_ICON_PRESETS.map((icon) => (
              <div
                key={icon.key}
                onClick={() => handleStartIconChange(icon.key)}
                style={startIconTileStyle(startIcon === icon.key)}
                title={icon.label}
              >
                <img
                  src={icon.src}
                  alt={icon.label}
                  style={{ width: "100%", height: "100%", objectFit: "contain" }}
                  draggable={false}
                />
              </div>
            ))}
            <div
              onClick={() => document.getElementById("start-icon-file-input")?.click()}
              style={startIconTileStyle(startIcon.startsWith("custom:"))}
              title={t("dock.startIcon.custom")}
            >
              {startIcon.startsWith("custom:") ? (
                <img
                  src={startIcon.replace("custom:", "")}
                  alt={t("dock.startIcon.customAlt")}
                  style={{ width: "100%", height: "100%", objectFit: "contain", borderRadius: "8px" }}
                  draggable={false}
                />
              ) : (
                <span style={{ fontSize: "20px" }}>+</span>
              )}
            </div>
            {startIcon !== "default" && (
              <div
                onClick={() => handleStartIconChange("default")}
                style={startIconTileStyle(false)}
                title={t("dock.startIcon.reset")}
              >
                <RotateCcw size={18} strokeWidth={1.5} />
              </div>
            )}
          </div>
          <input
            id="start-icon-file-input"
            type="file"
            accept=".png,.ico,.jpg,.jpeg,.svg,.bmp"
            style={{ display: "none" }}
            onChange={handleStartIconUpload}
          />
        </div>
      </SettingGroup>
    </>
  );
}
