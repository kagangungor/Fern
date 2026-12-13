import type { NotchDateFormat, NotchDatePosition } from "../notchDate";
import type { CcLayout, PanelId } from "../panelOrder";
import type { WidgetConfig, MonitorInfo, MonitorMode, SettingsTab } from "./types";
import { DisabledFeatureCard } from "./DisabledFeatureCard";
import { NotchLayoutSubTab } from "./notch/NotchLayoutSubTab";
import { NotchPanelsSubTab } from "./notch/NotchPanelsSubTab";
import { NotchMusicSubTab } from "./notch/NotchMusicSubTab";
import { NotchCalendarSubTab } from "./notch/NotchCalendarSubTab";
import { NotchWidgetsSubTab } from "./notch/NotchWidgetsSubTab";
import { useT } from "../i18n";

export interface NotchTabProps {
  activeSubTab?: string;
  onNavigate?: (tab: SettingsTab, subTab?: string, sectionId?: string, targetId?: string) => void;
  notchEnabled: boolean;
  toggleNotchEnabled: () => void;
  notchFloatGap: string;
  changeNotchFloatGap: (value: string) => void;
  notchRespectWorkArea: boolean;
  toggleNotchRespectWorkArea: () => void;
  notchMode: string;
  setNotchModeValue: (mode: string) => void;
  monitors: MonitorInfo[];
  notchMonitorMode: MonitorMode;
  setNotchMonitorModeValue: (mode: MonitorMode) => void;
  notchMonitorId: string;
  setNotchMonitorIdValue: (id: string) => void;
  notchModeByMonitor: Record<string, string>;
  setNotchModeForMonitor: (monitorId: string, mode: string | null) => void;
  replaceNotchModes: (next: Record<string, string>) => void;
  calendarEnabled: boolean;
  toggleCalendar: () => void;
  timerEnabled: boolean;
  toggleTimerEnabled: () => void;
  timerSoundEnabled: boolean;
  toggleTimerSound: () => void;
  notchTimerProgress: boolean;
  toggleNotchTimerProgress: () => void;
  stopwatchEnabled: boolean;
  toggleStopwatchEnabled: () => void;
  dualClockEnabled: boolean;
  toggleDualClock: () => void;
  dualClockZone: string;
  selectDualClockZone: (entry: { label: string; zone: string }) => void;
  dualClockLabel: string;
  dateEnabled: boolean;
  toggleDate: () => void;
  dateFormat: NotchDateFormat;
  selectDateFormat: (format: NotchDateFormat) => void;
  datePosition: NotchDatePosition;
  selectDatePosition: (position: NotchDatePosition) => void;
  musicModeEnabled: boolean;
  toggleMusicMode: () => void;
  musicCompactNotch: boolean;
  toggleMusicCompactNotch: () => void;
  mediaLayout: "classic" | "compact";
  toggleMediaLayout: (layout: "classic" | "compact") => void;
  artworkThemeEnabled: boolean;
  toggleArtworkTheme: () => void;
  mediaAmbienceEnabled: boolean;
  toggleAmbience: () => void;
  mediaCompactGlowEnabled: boolean;
  toggleCompactGlow: () => void;
  lyricsEnabled?: boolean;
  toggleLyrics?: () => void;
  lyricsSeekEnabled?: boolean;
  toggleLyricsSeek?: () => void;
  panelControlCenter: boolean;
  togglePanelControlCenter: () => void;
  panelShelf: boolean;
  togglePanelShelf: () => void;
  panelAi: boolean;
  togglePanelAi: () => void;
  shelfPersist: boolean;
  toggleShelfPersist: () => void;
  shelfKeepOpen: boolean;
  toggleShelfKeepOpen: () => void;
  rememberMode: boolean;
  toggleRememberMode: () => void;
  panelOrder: PanelId[] | null;
  reorderPanels: (order: PanelId[]) => void;
  resetPanelOrder: () => void;
  ccLayout: CcLayout;
  changeCcLayout: (next: CcLayout) => void;
  resetCcLayout: () => void;
  notchScrollVolume: boolean;
  toggleNotchScrollVolume: () => void;
  panelStatus: boolean;
  togglePanelStatus: () => void;
  panelScrollDirection: string;
  changePanelScrollDirection: (direction: string) => void;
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
  statusWidgets: WidgetConfig;
  handleWidgetsChange: (widgets: WidgetConfig) => void;
  hasBattery: boolean;
  onOpenCalendarSync: () => void;
  notchEdgeDelay: string;
  handleNotchEdgeDelayChange: (delay: string) => void;
}

export function NotchTab({
  activeSubTab = "layout",
  onNavigate,
  notchEnabled,
  toggleNotchEnabled,
  notchFloatGap,
  changeNotchFloatGap,
  notchRespectWorkArea,
  toggleNotchRespectWorkArea,
  notchMode,
  setNotchModeValue,
  monitors,
  notchMonitorMode,
  setNotchMonitorModeValue,
  notchMonitorId,
  setNotchMonitorIdValue,
  notchModeByMonitor,
  setNotchModeForMonitor,
  replaceNotchModes,
  calendarEnabled,
  toggleCalendar,
  timerEnabled,
  toggleTimerEnabled,
  timerSoundEnabled,
  toggleTimerSound,
  notchTimerProgress,
  toggleNotchTimerProgress,
  stopwatchEnabled,
  toggleStopwatchEnabled,
  dualClockEnabled,
  toggleDualClock,
  dualClockZone,
  selectDualClockZone,
  dualClockLabel,
  dateEnabled,
  toggleDate,
  dateFormat,
  selectDateFormat,
  datePosition,
  selectDatePosition,
  musicModeEnabled,
  toggleMusicMode,
  musicCompactNotch,
  toggleMusicCompactNotch,
  mediaLayout,
  toggleMediaLayout,
  artworkThemeEnabled,
  toggleArtworkTheme,
  mediaAmbienceEnabled,
  toggleAmbience,
  mediaCompactGlowEnabled,
  toggleCompactGlow,
  lyricsEnabled = true,
  toggleLyrics,
  lyricsSeekEnabled = true,
  toggleLyricsSeek,
  panelControlCenter,
  togglePanelControlCenter,
  panelShelf,
  togglePanelShelf,
  panelAi,
  togglePanelAi,
  shelfPersist,
  toggleShelfPersist,
  shelfKeepOpen,
  toggleShelfKeepOpen,
  rememberMode,
  toggleRememberMode,
  panelOrder,
  reorderPanels,
  resetPanelOrder,
  ccLayout,
  changeCcLayout,
  resetCcLayout,
  notchScrollVolume,
  toggleNotchScrollVolume,
  panelStatus,
  togglePanelStatus,
  panelScrollDirection,
  changePanelScrollDirection,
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
  statusWidgets,
  handleWidgetsChange,
  hasBattery,
  onOpenCalendarSync,
  notchEdgeDelay,
  handleNotchEdgeDelayChange,
}: NotchTabProps) {
  const t = useT();

  if (!notchEnabled) {
    return (
      <DisabledFeatureCard
        title={t("settings.disabled.notch.title")}
        desc={t("settings.disabled.notch.desc")}
        buttonLabel={t("settings.disabled.notch.enable")}
        onEnable={toggleNotchEnabled}
      />
    );
  }

  switch (activeSubTab) {
    case "panels":
      return (
        <NotchPanelsSubTab
          panelScrollDirection={panelScrollDirection}
          changePanelScrollDirection={changePanelScrollDirection}
          rememberMode={rememberMode}
          toggleRememberMode={toggleRememberMode}
          panelShelf={panelShelf}
          togglePanelShelf={togglePanelShelf}
          shelfPersist={shelfPersist}
          toggleShelfPersist={toggleShelfPersist}
          shelfKeepOpen={shelfKeepOpen}
          toggleShelfKeepOpen={toggleShelfKeepOpen}
          panelControlCenter={panelControlCenter}
          togglePanelControlCenter={togglePanelControlCenter}
          panelStatus={panelStatus}
          togglePanelStatus={togglePanelStatus}
          panelAi={panelAi}
          togglePanelAi={togglePanelAi}
          musicModeEnabled={musicModeEnabled}
          toggleMusicMode={toggleMusicMode}
          calendarEnabled={calendarEnabled}
          toggleCalendar={toggleCalendar}
          panelOrder={panelOrder}
          reorderPanels={reorderPanels}
          resetPanelOrder={resetPanelOrder}
          ccLayout={ccLayout}
          changeCcLayout={changeCcLayout}
          resetCcLayout={resetCcLayout}
        />
      );
    case "music":
      return (
        <NotchMusicSubTab
          musicModeEnabled={musicModeEnabled}
          toggleMusicMode={toggleMusicMode}
          musicCompactNotch={musicCompactNotch}
          toggleMusicCompactNotch={toggleMusicCompactNotch}
          mediaLayout={mediaLayout}
          toggleMediaLayout={toggleMediaLayout}
          artworkThemeEnabled={artworkThemeEnabled}
          toggleArtworkTheme={toggleArtworkTheme}
          mediaAmbienceEnabled={mediaAmbienceEnabled}
          toggleAmbience={toggleAmbience}
          mediaCompactGlowEnabled={mediaCompactGlowEnabled}
          toggleCompactGlow={toggleCompactGlow}
          lyricsEnabled={lyricsEnabled}
          toggleLyrics={toggleLyrics}
          lyricsSeekEnabled={lyricsSeekEnabled}
          toggleLyricsSeek={toggleLyricsSeek}
          notchScrollVolume={notchScrollVolume}
          toggleNotchScrollVolume={toggleNotchScrollVolume}
        />
      );
    case "calendar":
      return (
        <NotchCalendarSubTab
          calendarEnabled={calendarEnabled}
          toggleCalendar={toggleCalendar}
          onOpenCalendarSync={onOpenCalendarSync}
          dualClockEnabled={dualClockEnabled}
          toggleDualClock={toggleDualClock}
          dualClockZone={dualClockZone}
          selectDualClockZone={selectDualClockZone}
          dualClockLabel={dualClockLabel}
          dateEnabled={dateEnabled}
          toggleDate={toggleDate}
          dateFormat={dateFormat}
          selectDateFormat={selectDateFormat}
          datePosition={datePosition}
          selectDatePosition={selectDatePosition}
          timerEnabled={timerEnabled}
          toggleTimerEnabled={toggleTimerEnabled}
          timerSoundEnabled={timerSoundEnabled}
          toggleTimerSound={toggleTimerSound}
          notchTimerProgress={notchTimerProgress}
          toggleNotchTimerProgress={toggleNotchTimerProgress}
          stopwatchEnabled={stopwatchEnabled}
          toggleStopwatchEnabled={toggleStopwatchEnabled}
        />
      );
    case "widgets":
      return (
        <NotchWidgetsSubTab
          statusWidgets={statusWidgets}
          handleWidgetsChange={handleWidgetsChange}
          hasBattery={hasBattery}
          weatherEnabled={weatherEnabled}
          toggleWeather={toggleWeather}
          tempUnitFahrenheit={tempUnitFahrenheit}
          toggleTempUnit={toggleTempUnit}
          cityName={cityName}
          cityQuery={cityQuery}
          setCityQuery={setCityQuery}
          citySearchResults={citySearchResults}
          selectCity={selectCity}
          handleCityClear={handleCityClear}
          showCityDropdown={showCityDropdown}
          setShowCityDropdown={setShowCityDropdown}
          onNavigate={onNavigate}
        />
      );
    case "layout":
    default:
      return (
        <NotchLayoutSubTab
          notchFloatGap={notchFloatGap}
          changeNotchFloatGap={changeNotchFloatGap}
          notchRespectWorkArea={notchRespectWorkArea}
          toggleNotchRespectWorkArea={toggleNotchRespectWorkArea}
          notchMode={notchMode}
          setNotchModeValue={setNotchModeValue}
          monitors={monitors}
          notchMonitorMode={notchMonitorMode}
          setNotchMonitorModeValue={setNotchMonitorModeValue}
          notchMonitorId={notchMonitorId}
          setNotchMonitorIdValue={setNotchMonitorIdValue}
          notchModeByMonitor={notchModeByMonitor}
          setNotchModeForMonitor={setNotchModeForMonitor}
          replaceNotchModes={replaceNotchModes}
          notchEdgeDelay={notchEdgeDelay}
          handleNotchEdgeDelayChange={handleNotchEdgeDelayChange}
        />
      );
  }
}
