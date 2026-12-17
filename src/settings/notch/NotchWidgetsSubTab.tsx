import { X } from "lucide-react";
import { StatusWidgetConfig } from "../../components/StatusWidgetConfig";
import { NetWidgetMode } from "../NetWidgetMode";
import { NotchHotkey } from "../NotchHotkey";
import { AiHotkey } from "../AiHotkey";
import { MicMuteHotkey } from "../MicMuteHotkey";
import { SettingRow } from "../SettingRow";
import { SettingGroup } from "../SettingGroup";
import type { SettingsTab, WidgetConfig } from "../types";
import { useT } from "../../i18n";

export interface NotchWidgetsSubTabProps {
  statusWidgets: WidgetConfig;
  handleWidgetsChange: (widgets: WidgetConfig) => void;
  hasBattery: boolean;
  weatherEnabled: boolean;
  toggleWeather: () => void;
  tempUnitFahrenheit: boolean;
  toggleTempUnit: () => void;
  cityName: string;
  cityQuery: string;
  setCityQuery: (q: string) => void;
  citySearchResults: { name: string; country: string; latitude: number; longitude: number }[];
  selectCity: (c: { name: string; country: string; latitude: number; longitude: number }) => void;
  handleCityClear: () => void;
  showCityDropdown: boolean;
  setShowCityDropdown: (show: boolean) => void;
  onNavigate?: (tab: SettingsTab, subTab?: string, sectionId?: string, targetId?: string) => void;
}

export function NotchWidgetsSubTab({
  statusWidgets,
  handleWidgetsChange,
  hasBattery,
  weatherEnabled,
  toggleWeather,
  tempUnitFahrenheit,
  toggleTempUnit,
  cityName,
  cityQuery,
  setCityQuery,
  citySearchResults,
  selectCity,
  handleCityClear,
  showCityDropdown,
  setShowCityDropdown,
  onNavigate,
}: NotchWidgetsSubTabProps) {
  const t = useT();

  return (
    <>
      <SettingGroup id="notch-widgets" title={t("notch.widgets.group")}>
        <StatusWidgetConfig value={statusWidgets} onChange={handleWidgetsChange} hasBattery={hasBattery} />
        <div className="setting-divider" />
        <NetWidgetMode />

        <SettingRow label={t("notch.weather")} desc={cityName || t("notch.weather.auto")} divider={false}>
          <div className="weather-controls">
            <div className="unit-toggle-minimal" onClick={toggleTempUnit}>
              <span className={!tempUnitFahrenheit ? "active" : ""}>C</span>
              <span className={tempUnitFahrenheit ? "active" : ""}>F</span>
            </div>
            <label className="toggle-switch">
              <input type="checkbox" checked={weatherEnabled} onChange={toggleWeather} />
              <span className="slider"></span>
            </label>
          </div>
        </SettingRow>

        {weatherEnabled && (
          <div className="manual-city-input">
            <div className="city-input-row">
              <input
                type="text"
                placeholder={t("notch.weather.search")}
                autoComplete="off"
                spellCheck={false}
                value={cityQuery}
                onChange={(e) => setCityQuery(e.target.value)}
                onFocus={() => citySearchResults.length > 0 && setShowCityDropdown(true)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && citySearchResults.length > 0) {
                    e.preventDefault();
                    selectCity(citySearchResults[0]);
                  }
                  if (e.key === "Escape") {
                    setShowCityDropdown(false);
                  }
                }}
                onBlur={() =>
                  setTimeout(() => {
                    setShowCityDropdown(false);
                    if (cityQuery !== cityName && citySearchResults.length > 0) selectCity(citySearchResults[0]);
                  }, 150)
                }
              />
              {(cityName || cityQuery) && (
                <button
                  className="city-clear-btn"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleCityClear();
                  }}
                  title={t("notch.weather.clear")}
                >
                  <X size={10} strokeWidth={2.5} />
                </button>
              )}
            </div>
            {showCityDropdown && citySearchResults.length > 0 && (
              <div className="city-dropdown">
                {citySearchResults.map((city) => (
                  <button
                    key={`${city.name}-${city.latitude}`}
                    className="city-dropdown-item"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectCity(city);
                    }}
                  >
                    <span className="city-dropdown-name">{city.name}</span>
                    <span className="city-dropdown-country">{city.country}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </SettingGroup>

      <SettingGroup id="notch-hotkeys" title={t("notch.hotkey.group")}>
        <NotchHotkey />
        <AiHotkey />
        <MicMuteHotkey divider={false} />
      </SettingGroup>

      <SettingGroup id="notch-related" title={t("settings.group.related")}>
        <SettingRow
          label={t("settings.notch.agentMoved")}
          desc={t("settings.notch.agentMoved.desc")}
          action
          divider={false}
          onClick={() => onNavigate?.("integrations", "agent")}
        >
          <span className="settings-link-cta">{t("settings.notch.agentMoved.cta")} →</span>
        </SettingRow>
      </SettingGroup>
    </>
  );
}
