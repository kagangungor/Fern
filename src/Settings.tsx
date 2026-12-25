import { StrictMode, useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { WindowControls } from "./components/WindowControls";
import {
  useSettings,
  GeneralTab,
  AppearanceTab,
  NotchTab,
  CalendarSyncPage,
  DockTab,
  LauncherTab,
  OverlaysTab,
  IntegrationsTab,
  AboutTab,
} from "./settings/index";
import { SettingsSearch } from "./settings/SettingsSearch";
import { SettingsPageHeader } from "./settings/SettingsPageHeader";
import { CategoryBadge } from "./settings/icons";
import {
  SIDEBAR_GROUPS,
  TAB_SUBTABS,
  DEFAULT_SUB_TABS,
  normalizeNavigationTarget,
  resolveDeepLink,
} from "./settings/navigation";
import type { SettingsTab, SidebarTabId } from "./settings/types";
import { initTheme } from "./theme";
import { useT } from "./i18n";
import "./Settings.css";

const ALL_SIDEBAR_TABS = SIDEBAR_GROUPS.flatMap((g) => g.tabs);

function smoothScrollTo(container: HTMLElement, target: HTMLElement, duration = 320) {
  const containerRect = container.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const relativeTop = targetRect.top - containerRect.top;
  const startTop = container.scrollTop;
  const targetTop = Math.max(0, startTop + relativeTop - 12);

  if (Math.abs(targetTop - startTop) < 2) {
    container.scrollTop = targetTop;
    return;
  }

  const startTime = performance.now();
  const step = (now: number) => {
    const elapsed = now - startTime;
    const progress = Math.min(elapsed / duration, 1);
    const ease = 1 - Math.pow(1 - progress, 3);
    container.scrollTop = startTop + (targetTop - startTop) * ease;
    if (progress < 1) {
      requestAnimationFrame(step);
    }
  };
  requestAnimationFrame(step);
}

function SettingsApp() {
  const t = useT();
  const [activeTab, setActiveTab] = useState<SidebarTabId | "calendar-sync">("general");
  const [subTabs, setSubTabs] = useState<Record<string, string>>(() => ({ ...DEFAULT_SUB_TABS }));
  const [aiCliGuideToken, setAiCliGuideToken] = useState(0);
  const settings = useSettings();

  const handleNavigate = (tab: SettingsTab, subTab?: string, sectionId?: string, targetId?: string) => {
    const resolved = normalizeNavigationTarget(tab, subTab, sectionId, targetId);
    setActiveTab(resolved.tab);
    if (resolved.subTab) {
      const subTabOwner = resolved.tab === "calendar-sync" ? "notch" : resolved.tab;
      setSubTabs((prev) => ({ ...prev, [subTabOwner]: resolved.subTab! }));
    }
    if (resolved.sectionId || resolved.targetId) {
      if (resolved.sectionId) {
        window.dispatchEvent(new CustomEvent("fern-expand-section", { detail: resolved.sectionId }));
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent("fern-expand-section", { detail: resolved.sectionId }));
        }, 40);
      }
      setTimeout(() => {
        const el =
          (resolved.targetId ? document.getElementById(resolved.targetId) : null) ??
          (resolved.sectionId ? document.getElementById(resolved.sectionId) : null);
        const container = document.querySelector<HTMLElement>(".settings-content");
        if (el && container) {
          smoothScrollTo(container, el);
          el.classList.remove("section-highlight");
          void el.offsetWidth;
          el.classList.add("section-highlight");
          setTimeout(() => el.classList.remove("section-highlight"), 2000);
        }
      }, 160);
    }
  };

  useEffect(() => {
    return initTheme({ isSettings: true });
  }, []);

  useEffect(() => {
    const navigate = (page: string | null) => {
      const resolved = resolveDeepLink(page);
      if (!resolved) return;
      if (resolved.openAiCliGuide) {
        setAiCliGuideToken((n) => n + 1);
      }
      handleNavigate(resolved.tab, resolved.subTab, resolved.sectionId, resolved.targetId);
    };
    const unlisten = listen<string>("settings-navigate", (e) => navigate(e.payload));
    // This window is created on demand, so the page it was opened for was requested before the listener existed.
    unlisten.then(() => invoke<string | null>("take_settings_page")).then(navigate).catch(() => {});
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    const preventContext = (e: MouseEvent) => e.preventDefault();
    document.addEventListener("contextmenu", preventContext as any);

    requestAnimationFrame(() => requestAnimationFrame(() => invoke("on_demand_window_ready").catch(() => {})));

    return () => {
      document.removeEventListener("contextmenu", preventContext as any);
    };
  }, []);

  const safeScale = settings.scale > 0 ? settings.scale : 1;
  const activeMeta = activeTab !== "calendar-sync" ? ALL_SIDEBAR_TABS.find((item) => item.id === activeTab) : undefined;
  const activeSubTabDefs = activeTab !== "calendar-sync" ? TAB_SUBTABS[activeTab] : undefined;
  const masterToggle =
    activeTab === "notch"
      ? {
          checked: settings.notchEnabled,
          onChange: settings.toggleNotchEnabled,
          labelOn: t("settings.master.on"),
          labelOff: t("settings.master.off"),
        }
      : activeTab === "dock"
        ? {
            checked: settings.dockEnabled,
            onChange: settings.toggleDock,
            labelOn: t("settings.master.on"),
            labelOff: t("settings.master.off"),
          }
        : undefined;

  return (
    <div
      className="settings-container"
      style={
        safeScale !== 1
          ? {
              position: "fixed",
              top: 0,
              left: 0,
              width: `${100 / safeScale}vw`,
              height: `${100 / safeScale}vh`,
              transform: `scale(${safeScale})`,
              transformOrigin: "0 0",
              borderRadius: `${8 / safeScale}px`,
            }
          : {
              position: "fixed",
              top: 0,
              left: 0,
              width: "100vw",
              height: "100vh",
              borderRadius: "8px",
            }
      }
    >
      <div className="title-bar" data-tauri-drag-region>
        <span className="title-text" data-tauri-drag-region>
          {t("settings.title")}
        </span>
        <WindowControls maximizable onClose={() => invoke("close_settings_window").catch(() => {})} />
      </div>

      <div className="settings-body">
        <div className="settings-sidebar">
          <SettingsSearch onNavigate={handleNavigate} />
          <div className="sidebar-groups">
            {SIDEBAR_GROUPS.map((group) => (
              <div key={group.id} className="sidebar-group">
                <div className="sidebar-group-label">{t(group.labelKey)}</div>
                {group.tabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    className={`sidebar-tab ${activeTab === tab.id || (tab.id === "notch" && activeTab === "calendar-sync") ? "active" : ""}`}
                    onClick={() => setActiveTab(tab.id)}
                  >
                    <CategoryBadge tab={tab.id} size="sm" />
                    <span>{t(tab.labelKey)}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>

        <div className="settings-main">
          {activeTab !== "calendar-sync" && activeMeta && (
            <SettingsPageHeader
              tab={activeTab}
              title={t(activeMeta.labelKey)}
              desc={t(activeMeta.descKey)}
              masterToggle={masterToggle}
              subTabs={
                activeSubTabDefs
                  ? {
                      items: activeSubTabDefs,
                      activeId: subTabs[activeTab] ?? DEFAULT_SUB_TABS[activeTab],
                      onSelect: (id) => setSubTabs((prev) => ({ ...prev, [activeTab]: id })),
                    }
                  : undefined
              }
            />
          )}

          <div className="settings-content">
            <div className="settings-content-inner">
          {activeTab === "general" && (
            <GeneralTab
              autostart={settings.autostart}
              weekStart={settings.weekStart}
              changeWeekStart={settings.changeWeekStart}
              toggleAutostart={settings.toggleAutostart}
              timeFormat24h={settings.timeFormat24h}
              toggleTimeFormat24h={settings.toggleTimeFormat24h}
              memorySaver={settings.memorySaver}
              toggleMemorySaver={settings.toggleMemorySaver}
              directFlipProtection={settings.directFlipProtection}
              toggleDirectFlipProtection={settings.toggleDirectFlipProtection}
              directFlipPauseHooks={settings.directFlipPauseHooks}
              toggleDirectFlipPauseHooks={settings.toggleDirectFlipPauseHooks}
              webviewDisableGpu={settings.webviewDisableGpu}
              toggleWebviewDisableGpu={settings.toggleWebviewDisableGpu}
              showUpdateIndicator={settings.showUpdateIndicator}
              toggleUpdateIndicator={settings.toggleUpdateIndicator}
              lowBatteryThreshold={settings.lowBatteryThreshold}
              hasBattery={settings.hasBattery}
              handleThresholdChange={settings.handleThresholdChange}
              restartFern={settings.restartFern}
              quitFern={settings.quitFern}
            />
          )}
          {activeTab === "appearance" && (
            <AppearanceTab
              themeStyle={settings.themeStyle}
              handleThemeStyleChange={settings.handleThemeStyleChange}
              themeMode={settings.themeMode}
              handleThemeModeChange={settings.handleThemeModeChange}
              themeColor={settings.themeColor}
              handleThemeColorChange={settings.handleThemeColorChange}
              themeOpacity={settings.themeOpacity}
              handleOpacityChange={settings.handleOpacityChange}
              themeSaturation={settings.themeSaturation}
              handleSaturationChange={settings.handleSaturationChange}
              themeAccent={settings.themeAccent}
              handleAccentChange={settings.handleAccentChange}
              themeAccentColor={settings.themeAccentColor}
              handleAccentColorChange={settings.handleAccentColorChange}
              applyThemePreset={settings.applyThemePreset}
              cornersEnabled={settings.cornersEnabled}
              toggleCorners={settings.toggleCorners}
              scale={settings.scale}
              handleScaleChange={settings.handleScaleChange}
              glassWallpaperEnabled={settings.glassWallpaperEnabled}
              toggleGlassWallpaper={settings.toggleGlassWallpaper}
            />
          )}
          {activeTab === "calendar-sync" && <CalendarSyncPage onBack={() => handleNavigate("notch", "calendar")} />}
          {activeTab === "notch" && (
            <NotchTab
              activeSubTab={subTabs.notch ?? DEFAULT_SUB_TABS.notch}
              onNavigate={handleNavigate}
              onOpenCalendarSync={() => setActiveTab("calendar-sync")}
              notchEnabled={settings.notchEnabled}
              toggleNotchEnabled={settings.toggleNotchEnabled}
              notchFloatGap={settings.notchFloatGap}
              changeNotchFloatGap={settings.changeNotchFloatGap}
              notchRespectWorkArea={settings.notchRespectWorkArea}
              toggleNotchRespectWorkArea={settings.toggleNotchRespectWorkArea}
              notchMode={settings.notchMode}
              setNotchModeValue={settings.setNotchModeValue}
              monitors={settings.monitors}
              notchMonitorMode={settings.notchMonitorMode}
              setNotchMonitorModeValue={settings.setNotchMonitorModeValue}
              notchMonitorId={settings.notchMonitorId}
              setNotchMonitorIdValue={settings.setNotchMonitorIdValue}
              notchModeByMonitor={settings.notchModeByMonitor}
              setNotchModeForMonitor={settings.setNotchModeForMonitor}
              replaceNotchModes={settings.replaceNotchModesByMonitor}
              calendarEnabled={settings.calendarEnabled}
              toggleCalendar={settings.toggleCalendar}
              timerEnabled={settings.timerEnabled}
              toggleTimerEnabled={settings.toggleTimerEnabled}
              timerSoundEnabled={settings.timerSoundEnabled}
              toggleTimerSound={settings.toggleTimerSound}
              notchTimerProgress={settings.notchTimerProgress}
              toggleNotchTimerProgress={settings.toggleNotchTimerProgress}
              stopwatchEnabled={settings.stopwatchEnabled}
              toggleStopwatchEnabled={settings.toggleStopwatchEnabled}
              dualClockEnabled={settings.dualClockEnabled}
              toggleDualClock={settings.toggleDualClock}
              dualClockZone={settings.dualClockZone}
              dualClockLabel={settings.dualClockLabel}
              selectDualClockZone={settings.selectDualClockZone}
              dateEnabled={settings.dateEnabled}
              toggleDate={settings.toggleDate}
              dateFormat={settings.dateFormat}
              selectDateFormat={settings.selectDateFormat}
              datePosition={settings.datePosition}
              selectDatePosition={settings.selectDatePosition}
              musicModeEnabled={settings.musicModeEnabled}
              toggleMusicMode={settings.toggleMusicMode}
              musicCompactNotch={settings.musicCompactNotch}
              toggleMusicCompactNotch={settings.toggleMusicCompactNotch}
              mediaLayout={settings.mediaLayout}
              toggleMediaLayout={settings.toggleMediaLayout}
              mediaAmbienceEnabled={settings.mediaAmbienceEnabled}
              artworkThemeEnabled={settings.artworkThemeEnabled}
              toggleArtworkTheme={settings.toggleArtworkTheme}
              toggleAmbience={settings.toggleAmbience}
              mediaCompactGlowEnabled={settings.mediaCompactGlowEnabled}
              toggleCompactGlow={settings.toggleCompactGlow}
              lyricsEnabled={settings.lyricsEnabled}
              toggleLyrics={settings.toggleLyrics}
              lyricsSeekEnabled={settings.lyricsSeekEnabled}
              toggleLyricsSeek={settings.toggleLyricsSeek}
              notchScrollVolume={settings.notchScrollVolume}
              toggleNotchScrollVolume={settings.toggleNotchScrollVolume}
              shelfPersist={settings.shelfPersist}
              toggleShelfPersist={settings.toggleShelfPersist}
              shelfKeepOpen={settings.shelfKeepOpen}
              toggleShelfKeepOpen={settings.toggleShelfKeepOpen}
              rememberMode={settings.rememberMode}
              toggleRememberMode={settings.toggleRememberMode}
              panelControlCenter={settings.panelControlCenter}
              togglePanelControlCenter={settings.togglePanelControlCenter}
              panelShelf={settings.panelShelf}
              togglePanelShelf={settings.togglePanelShelf}
              panelAi={settings.panelAi}
              togglePanelAi={settings.togglePanelAi}
              panelStatus={settings.panelStatus}
              togglePanelStatus={settings.togglePanelStatus}
              panelScrollDirection={settings.panelScrollDirection}
              changePanelScrollDirection={settings.changePanelScrollDirection}
              panelOrder={settings.panelOrder}
              reorderPanels={settings.reorderPanels}
              resetPanelOrder={settings.resetPanelOrder}
              ccLayout={settings.ccLayout}
              changeCcLayout={settings.changeCcLayout}
              resetCcLayout={settings.resetCcLayout}
              weatherEnabled={settings.weatherEnabled}
              toggleWeather={settings.toggleWeather}
              tempUnitFahrenheit={settings.tempUnitFahrenheit}
              toggleTempUnit={settings.toggleTempUnit}
              cityName={settings.cityName}
              cityQuery={settings.cityQuery}
              setCityQuery={settings.setCityQuery}
              citySearchResults={settings.citySearchResults}
              showCityDropdown={settings.showCityDropdown}
              setShowCityDropdown={settings.setShowCityDropdown}
              selectCity={settings.selectCity}
              handleCityClear={settings.handleCityClear}
              statusWidgets={settings.statusWidgets}
              handleWidgetsChange={settings.handleWidgetsChange}
              hasBattery={settings.hasBattery}
              notchEdgeDelay={settings.notchEdgeDelay}
              handleNotchEdgeDelayChange={settings.handleNotchEdgeDelayChange}
            />
          )}
          {activeTab === "integrations" && (
            <IntegrationsTab
              activeSubTab={subTabs.integrations ?? DEFAULT_SUB_TABS.integrations}
              agentApiEnabled={settings.agentApiEnabled}
              toggleAgentApi={settings.toggleAgentApi}
              agentSoundsEnabled={settings.agentSoundsEnabled}
              toggleAgentSounds={settings.toggleAgentSounds}
              agentMascotEnabled={settings.agentMascotEnabled}
              toggleAgentMascot={settings.toggleAgentMascot}
              agentKeepVisible={settings.agentKeepVisible}
              toggleAgentKeepVisible={settings.toggleAgentKeepVisible}
              aiCliGuideOpenToken={aiCliGuideToken}
            />
          )}
          {activeTab === "dock" && (
            <DockTab
              activeSubTab={subTabs.dock ?? DEFAULT_SUB_TABS.dock}
              dockEnabled={settings.dockEnabled}
              toggleDock={settings.toggleDock}
              dockMode={settings.dockMode}
              setDockModeValue={settings.setDockModeValue}
              dockPreviewEnabled={settings.dockPreviewEnabled}
              toggleDockPreview={settings.toggleDockPreview}
              dockConsoleWindows={settings.dockConsoleWindows}
              toggleDockConsoleWindows={settings.toggleDockConsoleWindows}
              dockAppVolumeScroll={settings.dockAppVolumeScroll}
              toggleDockAppVolumeScroll={settings.toggleDockAppVolumeScroll}
              dockSearchEnabled={settings.dockSearchEnabled}
              toggleDockSearch={settings.toggleDockSearch}
              dockSearchLauncher={settings.dockSearchLauncher}
              setDockSearchLauncherValue={settings.setDockSearchLauncherValue}
              dockCalendarEnabled={settings.dockCalendarEnabled}
              toggleDockCalendar={settings.toggleDockCalendar}
              dockTray={settings.dockTray}
              toggleDockTray={settings.toggleDockTray}
              dockTaskView={settings.dockTaskView}
              toggleDockTaskView={settings.toggleDockTaskView}
              dockShowDesktop={settings.dockShowDesktop}
              toggleDockShowDesktop={settings.toggleDockShowDesktop}
              dockRecycle={settings.dockRecycle}
              toggleDockRecycle={settings.toggleDockRecycle}
              dockDrives={settings.dockDrives}
              toggleDockDrive={settings.toggleDockDrive}
              dockIconOnly={settings.dockIconOnly}
              toggleDockIconOnly={settings.toggleDockIconOnly}
              dockAdaptive={settings.dockAdaptive}
              toggleDockAdaptive={settings.toggleDockAdaptive}
              dockReserveSpace={settings.dockReserveSpace}
              toggleDockReserveSpace={settings.toggleDockReserveSpace}
              dockFloatGap={settings.dockFloatGap}
              changeDockFloatGap={settings.changeDockFloatGap}
              dockHideOnStart={settings.dockHideOnStart}
              toggleDockHideOnStart={settings.toggleDockHideOnStart}
              startIcon={settings.startIcon}
              handleStartIconChange={settings.handleStartIconChange}
              dockWinNumberEnabled={settings.dockWinNumberEnabled}
              toggleDockWinNumber={settings.toggleDockWinNumber}
              dockMixedReorder={settings.dockMixedReorder}
              toggleDockMixedReorder={settings.toggleDockMixedReorder}
              dockAttentionEnabled={settings.dockAttentionEnabled}
              toggleDockAttention={settings.toggleDockAttention}
              dockHideDelay={settings.dockHideDelay}
              handleDockHideDelayChange={settings.handleDockHideDelayChange}
              monitors={settings.monitors}
              dockMonitorMode={settings.dockMonitorMode}
              setDockMonitorModeValue={settings.setDockMonitorModeValue}
              dockMonitorId={settings.dockMonitorId}
              setDockMonitorIdValue={settings.setDockMonitorIdValue}
              dockModeByMonitor={settings.dockModeByMonitor}
              setDockModeForMonitor={settings.setDockModeForMonitor}
              replaceDockModes={settings.replaceDockModesByMonitor}
              dockIndicator={settings.dockIndicator}
              changeDockIndicator={settings.changeDockIndicator}
              dockMenuTasks={settings.dockMenuTasks}
              toggleDockMenuTasks={settings.toggleDockMenuTasks}
              dockMenuRecent={settings.dockMenuRecent}
              toggleDockMenuRecent={settings.toggleDockMenuRecent}
              dockShowEndTask={settings.dockShowEndTask}
              toggleDockShowEndTask={settings.toggleDockShowEndTask}
              dockNativeMenu={settings.dockNativeMenu}
              toggleDockNativeMenu={settings.toggleDockNativeMenu}
              resetDockMenuDefaults={settings.resetDockMenuDefaults}
              dockStripDarkPlate={settings.dockStripDarkPlate}
              toggleDockStripDarkPlate={settings.toggleDockStripDarkPlate}
              dockMenuItems={settings.dockMenuItems}
              toggleDockMenuItem={settings.toggleDockMenuItem}
              dockStartMenuItems={settings.dockStartMenuItems}
              toggleDockStartMenuItem={settings.toggleDockStartMenuItem}
              fileManager={settings.fileManager}
              changeFileManager={settings.changeFileManager}
              terminalApp={settings.terminalApp}
              changeTerminalApp={settings.changeTerminalApp}
              defaultAppChoices={settings.defaultAppChoices}
            />
          )}
          {activeTab === "launcher" && <LauncherTab />}
          {activeTab === "overlays" && (
            <OverlaysTab
              activeSubTab={subTabs.overlays ?? DEFAULT_SUB_TABS.overlays}
              volumeOverlayEnabled={settings.volumeOverlayEnabled}
              toggleVolumeOverlay={settings.toggleVolumeOverlay}
              volumeEdgeEnabled={settings.volumeEdgeEnabled}
              toggleVolumeEdge={settings.toggleVolumeEdge}
              volumeSide={settings.volumeSide}
              handleVolumeSideChange={settings.handleVolumeSideChange}
              brightnessOverlayEnabled={settings.brightnessOverlayEnabled}
              toggleBrightnessOverlay={settings.toggleBrightnessOverlay}
              brightnessEdgeEnabled={settings.brightnessEdgeEnabled}
              toggleBrightnessEdge={settings.toggleBrightnessEdge}
              brightnessSide={settings.brightnessSide}
              handleBrightnessSideChange={settings.handleBrightnessSideChange}
              edgeDelay={settings.edgeDelay}
              handleEdgeDelayChange={settings.handleEdgeDelayChange}
              mediaToastEnabled={settings.mediaToastEnabled}
              toggleMediaToast={settings.toggleMediaToast}
              mediaToastPosition={settings.mediaToastPosition}
              handleMediaToastPositionChange={settings.handleMediaToastPositionChange}
              mediaToastDuration={settings.mediaToastDuration}
              handleMediaToastDurationChange={settings.handleMediaToastDurationChange}
              mediaToastMonitorMode={settings.mediaToastMonitorMode}
              handleMediaToastMonitorModeChange={settings.handleMediaToastMonitorModeChange}
              mediaToastMonitorId={settings.mediaToastMonitorId}
              handleMediaToastMonitorIdChange={settings.handleMediaToastMonitorIdChange}
              mediaToastOverFullscreen={settings.mediaToastOverFullscreen}
              toggleMediaToastOverFullscreen={settings.toggleMediaToastOverFullscreen}
              mediaPrevHotkey={settings.mediaPrevHotkey}
              handleMediaPrevHotkeyChange={settings.handleMediaPrevHotkeyChange}
              mediaNextHotkey={settings.mediaNextHotkey}
              handleMediaNextHotkeyChange={settings.handleMediaNextHotkeyChange}
              monitors={settings.monitors}
              directFlipProtection={settings.directFlipProtection}
              directFlipPauseHooks={settings.directFlipPauseHooks}
              onNavigate={handleNavigate}
            />
          )}
          {activeTab === "about" && (
            <AboutTab
              activeSubTab={subTabs.about ?? DEFAULT_SUB_TABS.about}
              appVersion={settings.appVersion}
              autoUpdate={settings.autoUpdate}
              toggleAutoUpdate={settings.toggleAutoUpdate}
              prereleaseChannel={settings.prereleaseChannel}
              togglePrereleaseChannel={settings.togglePrereleaseChannel}
              updateStatus={settings.updateStatus}
              updateVersion={settings.updateVersion}
              checkForUpdates={settings.checkForUpdates}
              installUpdate={settings.installUpdate}
              exportStatus={settings.exportStatus}
              importStatus={settings.importStatus}
              handleExportSettings={settings.handleExportSettings}
              handleImportSettings={settings.handleImportSettings}
              resetStatus={settings.resetStatus}
              handleResetSettings={settings.handleResetSettings}
              uninstallStatus={settings.uninstallStatus}
              uninstallError={settings.uninstallError}
              handleUninstallFern={settings.handleUninstallFern}
            />
          )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <SettingsApp />
  </StrictMode>
);
