import { motion, AnimatePresence } from 'framer-motion';
import { useEffect, useState, useCallback, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import './App.css';
import './surfaces.css';
import './devices/devices.css';
import './components/QuickPanel.css';
import { useConnectedDevices } from './hooks/useConnectedDevices';
import { useRestState } from './hooks/useRestState';
import { useLiveGlass } from './hooks/useLiveGlass';
import { initTheme } from './theme';
import { SurfaceShape } from './components/SurfaceShape';
import { PrivacyAura } from './components/PrivacyAura';
import { CompactMediaPlayer } from './CompactMediaPlayer';
import { useWeather } from './hooks/useWeather';
import { useCaldav } from './hooks/useCaldav';
import { useT } from './i18n';
import { prefetchAiStatus, type AiSizeMode } from './ai/useAiChat';
import { NotchProgressBorder } from './components/NotchProgressBorder';
import { Visualizer } from './notch/Visualizer';
import {
  resolveNotchSizeTransition,
  shouldUseSmoothAiSpring,
  shouldUseSmoothMusicSpring,
} from './notch/notchTransition';
import {
  computeNotchHeight,
  computeNotchWidth,
  computeRestingNotchWidth,
  type FernMode,
} from './notch/notchDimensions';
import { NotchClassicMediaPlayer } from './notch/components/NotchClassicMediaPlayer';
import { NotchMainRow } from './notch/components/NotchMainRow';
import { NotchCommandCenter, type CcView } from './notch/components/NotchCommandCenter';
import { NotchContextMenu } from './notch/components/NotchContextMenu';
import { NotchWeatherForecast } from './notch/components/NotchWeatherForecast';
import { NotchDeviceAlert } from './notch/components/NotchDeviceAlert';
import { NotchSecondaryPanels } from './notch/components/NotchSecondaryPanels';
import { useNotchSettings } from './notch/hooks/useNotchSettings';
import { useNotchSystemMetrics } from './notch/hooks/useNotchSystemMetrics';
import { useNotchMedia } from './notch/hooks/useNotchMedia';
import { useNotchDeviceAlerts } from './notch/hooks/useNotchDeviceAlerts';
import { useNotchTimerAndClock } from './notch/hooks/useNotchTimerAndClock';
import { useNotchTourAndAgents } from './notch/hooks/useNotchTourAndAgents';
import { useNotchNavigation } from './notch/hooks/useNotchNavigation';
import { useNotchRectSync, useNotchWindowBridge } from './notch/hooks/useNotchWindowBridge';

export { Visualizer };

const PANEL_ENTER_TRANSITION = { duration: 0.16, ease: 'easeOut' as const, delay: 0.11 };

function App() {
  const t = useT();
  useEffect(() => {
    return initTheme({ backdrop: true });
  }, []);

  const rest = useRestState();
  const [windowLabel, setWindowLabel] = useState<string>('');
  useEffect(() => {
    setWindowLabel(getCurrentWebviewWindow().label);
  }, []);
  const isNotchWindow = windowLabel === 'main' || windowLabel.startsWith('main-');
  const windowLabelRef = useRef('');
  windowLabelRef.current = windowLabel;

  const [isHovered, setIsHovered] = useState(false);
  const isHoveredRef = useRef(isHovered);
  isHoveredRef.current = isHovered;
  const [isNotchHovered, setIsNotchHovered] = useState(false);
  const [fernMode, setFernMode] = useState<FernMode>('status');
  const fernModeRef = useRef(fernMode);
  fernModeRef.current = fernMode;
  const [ccView, setCcView] = useState<CcView>('main');
  const [connectionsHeight, setConnectionsHeight] = useState(220);
  const [calendarHeight, setCalendarHeight] = useState(292);
  const [widgetTip, setWidgetTip] = useState<string | null>(null);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const [aiSizeMode, setAiSizeMode] = useState<AiSizeMode>('compact');
  const [aiFocusToken, setAiFocusToken] = useState(0);
  const aiInputFocusedRef = useRef(false);
  const aiBusyRef = useRef(false);
  const fernRef = useRef<HTMLDivElement>(null);
  const keyboardCloseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cycleNotchRef = useRef<() => void>(() => {});
  const collapseNotchRef = useRef<() => void>(() => {});
  const shelfHoldsOpenRef = useRef<() => boolean>(() => false);
  const tourActiveRef = useRef(false);
  const tourSignalRef = useRef<(kind: string) => void>(() => {});

  const [eventPeek, setEventPeek] = useState(false);
  const eventPeekTimeoutRef = useRef<any>(null);
  const triggerEventPeek = useCallback((duration = 3000) => {
    setEventPeek(true);
    if (eventPeekTimeoutRef.current) clearTimeout(eventPeekTimeoutRef.current);
    eventPeekTimeoutRef.current = setTimeout(() => setEventPeek(false), duration);
  }, []);

  const settings = useNotchSettings({ windowLabel, tourSignalRef });
  const panelAiRef = useRef(settings.panelAi);
  panelAiRef.current = settings.panelAi;
  const showConnections =
    !settings.settingsLegacyMode &&
    (ccView === 'wifi' || ccView === 'bluetooth' || ccView === 'audio');
  const showConnectionsRef = useRef(showConnections);
  showConnectionsRef.current = showConnections;

  const bridge = useNotchWindowBridge({
    windowLabel,
    isNotchWindow,
    notchMode: settings.notchMode,
    notchEnabled: settings.notchEnabled,
    isHovered,
    setIsHovered,
    isNotchHovered,
    setIsNotchHovered,
    setFernMode,
    fernModeRef,
    setPrivacyAuraEnabled: settings.setPrivacyAuraEnabled,
    setAiSizeMode,
    setAiFocusToken,
    panelAiRef,
    tourActiveRef,
    keyboardCloseTimer,
    cycleNotchRef,
    triggerEventPeek,
  });

  const metrics = useNotchSystemMetrics({
    rest,
    isReady: bridge.isReady,
    notchMode: settings.notchMode,
    isFullscreen: bridge.isFullscreen,
    lowBatteryThreshold: settings.lowBatteryThreshold,
    statusWidgets: settings.statusWidgets,
    netWidgetMode: settings.netWidgetMode,
    fernMode,
    settingsLegacyMode: settings.settingsLegacyMode,
    settingsScrollVolume: settings.settingsScrollVolume,
    setCcView,
    triggerEventPeek,
    tourSignalRef,
  });

  const media = useNotchMedia({
    fernMode,
    setFernMode,
    isHovered,
    notchMode: settings.notchMode,
    settingsMusicModeEnabled: settings.settingsMusicModeEnabled,
    settingsMusicCompactNotch: settings.settingsMusicCompactNotch,
    settingsArtworkTheme: settings.settingsArtworkTheme,
    settingsLyricsEnabled: settings.settingsLyricsEnabled,
    isLyricsOpen: settings.isLyricsOpen,
    mediaLayout: settings.mediaLayout,
    triggerEventPeek,
  });

  const compactTargetModeRef = useRef<'music' | 'status'>('status');
  compactTargetModeRef.current =
    media.mediaInfo.has_media && media.isPlaying && settings.settingsMusicCompactNotch
      ? 'music'
      : 'status';

  const alerts = useNotchDeviceAlerts({
    windowLabel,
    fernMode,
    setFernMode,
    fernModeRef,
    isHovered,
    isHoveredRef,
    setIsHovered,
    setCcView,
    tourActiveRef,
    notchMode: settings.notchMode,
    hasMedia: media.mediaInfo.has_media,
    isPlaying: media.isPlaying,
    settingsMusicCompactNotch: settings.settingsMusicCompactNotch,
    triggerEventPeek,
  });

  const tourAgents = useNotchTourAndAgents({
    windowLabel,
    windowLabelRef,
    isNotchWindow,
    isReady: bridge.isReady,
    isExpanded: bridge.isExpanded,
    isHovered,
    setIsHovered,
    fernMode,
    setFernMode,
    fernModeRef,
    compactTargetModeRef,
    ccView,
    setCcView,
    settingsLegacyMode: settings.settingsLegacyMode,
    settingsAgentMascot: settings.settingsAgentMascot,
    settingsAgentKeepVisible: settings.settingsAgentKeepVisible,
    isMusicMode: media.isMusicMode,
    volume: metrics.volume,
    setVolume: metrics.setVolume,
    currentBrightness: metrics.currentBrightness,
    setCurrentBrightness: metrics.setCurrentBrightness,
    wifiEnabled: metrics.wifiEnabled,
    bluetoothEnabled: metrics.bluetoothEnabled,
    setBluetoothEnabled: metrics.setBluetoothEnabled,
    notchMode: settings.notchMode,
    setNotchMode: settings.setNotchMode,
    dockMode: settings.dockMode,
    setDockMode: settings.setDockMode,
    tourActiveRef,
    tourSignalRef,
  });

  const timerClock = useNotchTimerAndClock({
    fernMode,
    notchMode: settings.notchMode,
    timeFormat24h: settings.timeFormat24h,
    settingsLegacyMode: settings.settingsLegacyMode,
    settingsTimerEnabled: settings.settingsTimerEnabled,
    settingsTimerSoundEnabled: settings.settingsTimerSoundEnabled,
    settingsTimerProgressEnabled: settings.settingsTimerProgressEnabled,
    settingsStopwatchEnabled: settings.settingsStopwatchEnabled,
    settingsDualClockEnabled: settings.settingsDualClockEnabled,
    dualClockZone: settings.dualClockZone,
    dualClockLabel: settings.dualClockLabel,
    settingsDateEnabled: settings.settingsDateEnabled,
    dateFormat: settings.dateFormat,
    triggerEventPeek,
  });

  const nav = useNotchNavigation({
    windowLabel,
    isNotchWindow,
    notchEnabled: settings.notchEnabled,
    isHovered,
    setIsHovered,
    setIsNotchHovered,
    setIsVisible: bridge.setIsVisible,
    fernMode,
    setFernMode,
    fernModeRef,
    ccView,
    showConnections,
    showConnectionsRef,
    settingsLegacyMode: settings.settingsLegacyMode,
    settingsMusicModeEnabled: settings.settingsMusicModeEnabled,
    settingsMusicCompactNotch: settings.settingsMusicCompactNotch,
    settingsScrollDirection: settings.settingsScrollDirection,
    settingsShelfPersist: settings.settingsShelfPersist,
    settingsShelfKeepOpen: settings.settingsShelfKeepOpen,
    settingsRememberMode: settings.settingsRememberMode,
    productivityEnabled: settings.productivityEnabled,
    panelControlCenter: settings.panelControlCenter,
    panelShelf: settings.panelShelf,
    panelAi: settings.panelAi,
    panelStatus: settings.panelStatus,
    panelOrder: settings.panelOrder,
    statusWidgets: settings.statusWidgets,
    mediaInfo: media.mediaInfo,
    isPlaying: media.isPlaying,
    manualMusicRef: media.manualMusicRef,
    isTimerFinished: timerClock.isTimerFinished,
    resetTimer: timerClock.resetTimer,
    agentSessions: tourAgents.agentSessions,
    setAgentSessions: tourAgents.setAgentSessions,
    setUserPickedAgentSession: tourAgents.setUserPickedAgentSession,
    agentNeedsYou: tourAgents.anyAgentNeedsYou,
    notifyAgentPanelCollapsed: tourAgents.notifyAgentPanelCollapsed,
    tourActive: tourAgents.tourActive,
    tourActiveRef,
    tourSignal: tourAgents.tourSignal,
    tourSignalRef,
    setAiSizeMode,
    setAiFocusToken,
    keyboardCloseTimer,
    cycleNotchRef,
    collapseNotchRef,
    shelfHoldsOpenRef,
  });

  const connectedDevices = useConnectedDevices(windowLabel === 'main');
  const weather = useWeather(settings.settingsWeatherEnabled);
  const caldav = useCaldav();

  const isHidden =
    !bridge.isVisible ||
    (settings.notchMode !== 'fixed' && bridge.isFullscreen) ||
    (!bridge.startupAnimating &&
      !tourAgents.tourActive &&
      !alerts.deviceAlertOnScreen &&
      !tourAgents.agentHoldsNotchVisible &&
      ((settings.notchMode === 'smart' && bridge.isOverlapped && bridge.interactionState === 'none') ||
        (settings.notchMode === 'peek' && bridge.interactionState === 'none' && !eventPeek)));

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(
    () => () => {
      clearTimeout(keyboardCloseTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!bridge.isReady || !isNotchWindow || !settings.panelAi) return;
    const timer = setTimeout(() => {
      void prefetchAiStatus();
    }, 1500);
    return () => clearTimeout(timer);
  }, [bridge.isReady, isNotchWindow, settings.panelAi]);

  useEffect(() => {
    if (ccView !== 'main' && (!isHovered || fernMode !== 'command-center')) setCcView('main');
  }, [ccView, isHovered, fernMode]);

  useEffect(() => {
    if (!settings.productivityEnabled && fernMode === 'calendar') {
      setFernMode('status');
    }
  }, [settings.productivityEnabled, fernMode]);

  useEffect(() => {
    if (
      (fernMode === 'command-center' && !settings.panelControlCenter) ||
      (fernMode === 'weather' && !settings.settingsWeatherEnabled) ||
      (fernMode === 'shelf' && !settings.panelShelf) ||
      (fernMode === 'ai' && !settings.panelAi)
    ) {
      setFernMode('status');
    }
  }, [fernMode, settings.panelControlCenter, settings.settingsWeatherEnabled, settings.panelShelf, settings.panelAi]);

  useEffect(() => {
    setWidgetTip(null);
  }, [fernMode, isHovered]);

  const tip = (text: string | undefined) =>
    settings.settingsLegacyMode
      ? { 'data-tooltip': text }
      : { onMouseEnter: () => setWidgetTip(text ?? null), onMouseLeave: () => setWidgetTip(null) };

  const micActive = bridge.privacyState.mic_active;
  const camActive = bridge.privacyState.cam_active;
  const isCalendarMode = fernMode === 'calendar';

  const notchWidthInput = {
    fernMode,
    deviceAlert: alerts.deviceAlert,
    statusWidgets: settings.statusWidgets,
    isMicMuted: bridge.isMicMuted,
    privacyAuraEnabled: settings.privacyAuraEnabled,
    micActive,
    camActive,
    isHovered,
    dualClockExtra: timerClock.dualClockExtra,
    shelfItemsCount: nav.shelf.items.length,
    isCalendarMode,
    settingsCalendarEnabled: settings.settingsCalendarEnabled,
    showClockColumn: settings.showClockColumn,
    isMusicMode: media.isMusicMode,
    mediaLayout: settings.mediaLayout,
    isLyricsOpen: settings.isLyricsOpen,
    settingsLyricsEnabled: settings.settingsLyricsEnabled,
    showPowerPulse: metrics.showPowerPulse,
    showLowBatteryPulse: metrics.showLowBatteryPulse,
    showUpdatePulse: bridge.showUpdatePulse,
    agentWings: tourAgents.agentWings,
    settingsVisualizerEnabled: settings.settingsVisualizerEnabled,
    isPlaying: media.isPlaying,
    settingsAlbumArtEnabled: settings.settingsAlbumArtEnabled,
  };
  const getDynamicWidth = () => computeNotchWidth(notchWidthInput);
  const restingWidth = computeRestingNotchWidth(notchWidthInput);

  const getDynamicHeight = () =>
    computeNotchHeight({
      isExpanded: bridge.isExpanded,
      isHidden,
      isImpacted: bridge.isImpacted,
      fernMode,
      agentActivity: tourAgents.agentActivity,
      agentPicks: tourAgents.agentPicks,
      agentPanelHeight: tourAgents.agentPanelHeight,
      dynamicWidth: getDynamicWidth(),
      deviceAlert: alerts.deviceAlert,
      aiSizeMode,
      shelfItemsCount: nav.shelf.items.length,
      settingsCalendarEnabled: settings.settingsCalendarEnabled,
      caldavConnected: caldav.connected,
      showClockColumn: settings.showClockColumn,
      calendarHeight,
      isHovered,
      ccView,
      showConnections,
      connectionsHeight,
      ccResolved: settings.ccResolved,
      isMusicMode: media.isMusicMode,
      mediaInfo: media.mediaInfo,
      mediaLayout: settings.mediaLayout,
      compactVolumeExpanded: media.compactVolumeExpanded,
      isLyricsOpen: settings.isLyricsOpen,
      settingsLyricsEnabled: settings.settingsLyricsEnabled,
    });

  const isExpandedMusic = isHovered && media.isMusicMode && !isCalendarMode;
  const isExpandedAi = isHovered && fernMode === 'ai';
  const prevHoveredRef = useRef(false);
  const useSmoothMusicSpring = shouldUseSmoothMusicSpring(prevHoveredRef.current, isExpandedMusic);
  const useSmoothAiSpring = shouldUseSmoothAiSpring(prevHoveredRef.current, isExpandedAi);
  useEffect(() => {
    prevHoveredRef.current = isHovered;
  }, [isHovered]);
  const notchSizeTransition = resolveNotchSizeTransition(useSmoothMusicSpring, useSmoothAiSpring);

  const pillWidth = !bridge.isReady
    ? 34
    : (bridge.isExpanded || fernMode === 'device') && !isHidden
      ? getDynamicWidth()
      : bridge.isImpacted
        ? 39.1
        : 30.6;
  const pillHeight = !bridge.isReady ? 34 : getDynamicHeight();
  const notchFloating = settings.notchFloatGap > 0;
  const notchFlare = bridge.isImpacted && !notchFloating ? 13 : 0;
  const notchTopRadius = bridge.isImpacted && !notchFloating ? 0 : 18;
  const maxHalfShift = Math.max(0, (viewportWidth / (settings.scale || 1) - pillWidth) / 2 - 8);
  const desiredOffset = settings.notchOffset / (settings.scale || 1);
  const clampedOffset = Math.max(-maxHalfShift, Math.min(maxHalfShift, desiredOffset));

  const notchSurface = {
    edge: 'top' as const,
    flare: notchFlare,
    radius: isCalendarMode ? 28 : 18,
    edgeRadius: 18,
  };
  useLiveGlass({
    hostRef: fernRef,
    surface: notchSurface,
    scale: settings.scale,
    shown: isNotchWindow && settings.notchEnabled && bridge.isReady && bridge.isVisible,
    fullscreen: bridge.isFullscreen,
  });

  useNotchRectSync({
    fernRef,
    isNotchWindow,
    isVisible: bridge.isVisible,
    isExpanded: bridge.isExpanded,
    isHidden,
    notchEnabled: settings.notchEnabled,
    restingWidth,
    notchFloatGap: settings.notchFloatGap,
    notchOffset: settings.notchOffset,
    clampedOffset,
    windowLabel,
    scale: settings.scale,
    tourActive: tourAgents.tourActive,
    tourStep: tourAgents.tourStep,
    fernMode,
    ccView,
    rest,
    isLyricsOpen: settings.isLyricsOpen,
    mediaLayout: settings.mediaLayout,
    compactVolumeExpanded: media.compactVolumeExpanded,
  });

  const openMediaPlayer = useCallback(() => {
    invoke('open_media_source_app').catch(() => {});
  }, []);

  useEffect(() => {
    if (fernMode !== 'menu') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        collapseNotchRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fernMode]);

  return (
    <div className="screen" style={{ overflow: 'hidden' }}>
      {/* Screen Corners (Top) */}
      <AnimatePresence>
        {bridge.isVisible && settings.settingsCornersEnabled && settings.notchEnabled && (
          <>
            <motion.div
              className="screen-corner top-left"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, filter: 'blur(0px)' }}
              exit={{ opacity: 0, filter: 'blur(10px)' }}
            />
            <motion.div
              className="screen-corner top-right"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, filter: 'blur(0px)' }}
              exit={{ opacity: 0, filter: 'blur(10px)' }}
            />
          </>
        )}
      </AnimatePresence>

      <div
        style={{
          zoom: settings.scale,
          width: '100%',
          display: settings.notchEnabled ? 'flex' : 'none',
          justifyContent: 'center',
          position: 'relative',
          left: clampedOffset,
        }}
      >
        <motion.div
          ref={fernRef}
          className={`fern ${isHovered || fernMode === 'agent' ? 'expanded' : ''} ${bridge.isImpacted ? 'is-impacted' : ''} ${notchFloating ? 'notch-floating' : ''} ${isHidden ? 'fern-hidden' : ''}`}
          onMouseEnter={() => setIsNotchHovered(true)}
          onMouseLeave={() => setIsNotchHovered(false)}
          onWheel={nav.handleWheel}
          initial={{
            y: 250,
            width: 30.6,
            height: 44.2,
            borderTopLeftRadius: 18,
            borderTopRightRadius: 18,
            borderBottomLeftRadius: 18,
            borderBottomRightRadius: 18,
            scaleX: 1,
            scaleY: 1,
            opacity: 0,
          }}
          animate={{
            y: !bridge.isReady ? 250 : isHidden ? -(100 + settings.notchFloatGap) : 0,
            width: pillWidth,
            height: pillHeight,
            opacity: bridge.isReady && bridge.isVisible ? 1 : 0,
            scaleX: 1,
            scaleY: 1,
            borderTopLeftRadius: notchTopRadius,
            borderTopRightRadius: notchTopRadius,
            borderBottomLeftRadius: isCalendarMode ? 28 : 18,
            borderBottomRightRadius: isCalendarMode ? 28 : 18,
            pointerEvents: 'auto',
          }}
          onClickCapture={(e) => {
            if (!settings.openOnClick || isHovered || timerClock.isTimerFinished) return;
            if ((e.target as HTMLElement | null)?.closest('button')) return;
            e.stopPropagation();
            nav.expandNotch();
          }}
          onClick={(e) => {
            e.stopPropagation();
          }}
          onContextMenu={(e) => {
            if (e.defaultPrevented || tourAgents.tourActive) return;
            e.preventDefault();
            e.stopPropagation();
            if (fernMode === 'menu') {
              nav.collapseNotch();
              return;
            }
            clearTimeout(nav.shelfCollapseTimer.current);
            clearTimeout(keyboardCloseTimer.current);
            setIsHovered(true);
            setFernMode('menu');
          }}
          onHoverStart={() => {
            clearTimeout(nav.shelfCollapseTimer.current);
            clearTimeout(keyboardCloseTimer.current);
            if (!settings.openOnClick) nav.expandNotch();
          }}
          onHoverEnd={() => {
            if (tourAgents.tourActive) return;
            if (fernMode === 'ai') return;
            if (fernMode === 'shelf' && nav.shelfHoldsOpen()) {
              nav.deferShelfCollapse();
              return;
            }
            if (settings.openOnClick && !isHovered) return;
            nav.collapseNotch();
          }}
          style={{ originY: 0, marginTop: settings.notchFloatGap, ...media.musicTint }}
          transition={{
            width: notchSizeTransition.width,
            height: notchSizeTransition.height,
            y: { type: 'spring', stiffness: 550, damping: 45, mass: 0.8, restDelta: 0.001 },
            opacity: { duration: 0.2 },
            borderTopLeftRadius: { type: 'spring', stiffness: 1000, damping: 40 },
            borderTopRightRadius: { type: 'spring', stiffness: 1000, damping: 40 },
            borderBottomLeftRadius: { type: 'spring', stiffness: 1000, damping: 40 },
            borderBottomRightRadius: { type: 'spring', stiffness: 1000, damping: 40 },
            default: { type: 'spring', stiffness: 500, damping: 30, mass: 1 },
          }}
        >
          {/* Privacy Aura (SVG halo tracing notch flares and bottom perimeter) */}
          {settings.privacyAuraEnabled && (micActive || camActive) && (
            <PrivacyAura
              flare={notchFlare}
              radius={isCalendarMode ? 28 : 18}
              type={camActive && micActive ? 'both' : camActive ? 'cam' : 'mic'}
            />
          )}

          {widgetTip && isHovered && (
            <div key={widgetTip} className="widget-tip">
              {widgetTip}
            </div>
          )}

          <AnimatePresence mode="wait">
            {bridge.isExpanded && (
              <motion.div
                key="fern-content"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.1 }}
                style={{
                  width: '100%',
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  position: 'relative',
                  zIndex: 1,
                  borderRadius: 'inherit',
                  overflow: tourAgents.tourActive ? 'visible' : 'hidden',
                }}
              >
                <div
                  style={{
                    width: 'calc(100% - 24px)',
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    position: 'relative',
                  }}
                >
                  {/* Direct conditional render (no outer AnimatePresence mode="wait") so nested
                  AnimatePresence instances inside CompactMediaPlayer can never deadlock unmount. */}
                  {isHovered && media.isMusicMode && !isCalendarMode ? (
                    <motion.div
                      key="expanded-music"
                      className="expanded-music-container"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={PANEL_ENTER_TRANSITION}
                    >
                      {settings.mediaLayout === 'compact' ? (
                        <CompactMediaPlayer
                          mediaInfo={media.mediaInfo}
                          albumArtUrl={media.albumArtUrl}
                          albumArtKey={media.albumArtKey}
                          isPlaying={media.isPlaying}
                          volume={metrics.displayVolume}
                          volumeExpanded={media.compactVolumeExpanded}
                          onVolumeExpandedChange={media.setCompactVolumeExpanded}
                          onTogglePlayPause={media.togglePlayPause}
                          onVolumeChange={metrics.handleVolumeChange}
                          prevFront={media.prevFront}
                          prevBack={media.prevBack}
                          nextFront={media.nextFront}
                          nextBack={media.nextBack}
                          onAnimatePrev={media.animatePrev}
                          onAnimateNext={media.animateNext}
                          lyrics={media.lyrics}
                          lyricsLoading={media.lyricsLoading}
                          lyricsEnabled={settings.settingsLyricsEnabled}
                          isLyricsOpen={settings.isLyricsOpen && settings.settingsLyricsEnabled}
                          onLyricsToggle={(open) => {
                            settings.setIsLyricsOpen(open);
                            localStorage.setItem('fern-notch-lyrics-open', String(open));
                          }}
                          canSeekLyrics={settings.settingsLyricsSeekEnabled}
                          onOpenSourceApp={openMediaPlayer}
                          onLayoutChange={(layout) => {
                            settings.setMediaLayout(layout);
                            localStorage.setItem('fern-media-layout', layout);
                            window.dispatchEvent(
                              new CustomEvent('settings-changed', {
                                detail: { key: 'media-layout', value: layout },
                              }),
                            );
                          }}
                        />
                      ) : (
                        <NotchClassicMediaPlayer
                          t={t}
                          mediaInfo={media.mediaInfo}
                          albumArtUrl={media.albumArtUrl}
                          albumArtKey={media.albumArtKey}
                          isPlaying={media.isPlaying}
                          displayVolume={metrics.displayVolume}
                          settingsLyricsEnabled={settings.settingsLyricsEnabled}
                          settingsLyricsSeekEnabled={settings.settingsLyricsSeekEnabled}
                          isLyricsOpen={settings.isLyricsOpen}
                          lyrics={media.lyrics}
                          lyricsLoading={media.lyricsLoading}
                          prevFront={media.prevFront}
                          prevBack={media.prevBack}
                          nextFront={media.nextFront}
                          nextBack={media.nextBack}
                          onSwitchToCompact={() => {
                            settings.setMediaLayout('compact');
                            localStorage.setItem('fern-media-layout', 'compact');
                            window.dispatchEvent(
                              new CustomEvent('settings-changed', {
                                detail: { key: 'media-layout', value: 'compact' },
                              }),
                            );
                          }}
                          onOpenSourceApp={openMediaPlayer}
                          onToggleLyrics={() => {
                            const next = !settings.isLyricsOpen;
                            settings.setIsLyricsOpen(next);
                            localStorage.setItem('fern-notch-lyrics-open', String(next));
                          }}
                          onAnimatePrev={media.animatePrev}
                          onTogglePlayPause={media.togglePlayPause}
                          onAnimateNext={media.animateNext}
                          onVolumeChange={metrics.handleVolumeChange}
                          onVolumeWheel={metrics.handleVolumeWheel}
                        />
                      )}
                    </motion.div>
                  ) : (
                    <NotchMainRow
                      t={t}
                      hiddenForDeviceAlert={fernMode === 'device' || fernMode === 'menu' || alerts.deviceAlertOnScreen}
                      showPowerPulse={metrics.showPowerPulse}
                      showLowBatteryPulse={metrics.showLowBatteryPulse}
                      showUpdatePulse={bridge.showUpdatePulse}
                      isHovered={isHovered}
                      updateAvailable={bridge.updateAvailable}
                      showUpdateIndicator={settings.showUpdateIndicator}
                      isCharging={metrics.isCharging}
                      batteryLevel={metrics.batteryLevel}
                      batterySecondsLeft={metrics.batterySecondsLeft}
                      batteryDetails={metrics.batteryDetails}
                      lowBatteryThreshold={settings.lowBatteryThreshold}
                      hasBattery={metrics.hasBattery}
                      batteryLow={metrics.batteryLow}
                      agentWings={tourAgents.agentWings}
                      agentActivity={tourAgents.agentActivity}
                      agentSessionsCount={tourAgents.agentSessions.length}
                      isMusicMode={media.isMusicMode}
                      settingsVisualizerEnabled={settings.settingsVisualizerEnabled}
                      settingsAlbumArtEnabled={settings.settingsAlbumArtEnabled}
                      settingsCompactGlowEnabled={settings.settingsCompactGlowEnabled}
                      isPlaying={media.isPlaying}
                      albumArtUrl={media.albumArtUrl}
                      albumArtKey={media.albumArtKey}
                      statusWidgets={settings.statusWidgets}
                      settingsWeatherEnabled={settings.settingsWeatherEnabled}
                      temperature={weather.temperature}
                      weatherCondition={weather.weatherCondition}
                      WeatherIcon={weather.weatherIcon}
                      cityName={weather.cityName}
                      tempUnit={weather.tempUnit}
                      cpuUsage={metrics.cpuUsage}
                      ramUsage={metrics.ramUsage}
                      diskSpace={metrics.diskSpace}
                      pingMs={metrics.pingMs}
                      keyboardLayout={metrics.keyboardLayout}
                      netWidgetMode={settings.netWidgetMode}
                      netUpSpeed={metrics.netUpSpeed}
                      netDownSpeed={metrics.netDownSpeed}
                      wifiConnected={metrics.wifiConnected}
                      lanConnected={!!metrics.lanStatus?.connected}
                      showLan={metrics.showLan}
                      showDate={timerClock.showDate}
                      datePosition={settings.datePosition}
                      dateText={timerClock.dateText}
                      showDualClock={timerClock.showDualClock}
                      dualClock={timerClock.dualClock}
                      dualClockLabel={settings.dualClockLabel}
                      dualClockTooltip={timerClock.dualClockTooltip}
                      dualClockMainMinWidth={timerClock.dualClockSize?.main}
                      isCompactTimerVisible={timerClock.isCompactTimerVisible}
                      isTimerFinished={timerClock.isTimerFinished}
                      isTimerRunning={timerClock.isTimerRunning}
                      timerSeconds={timerClock.timerSeconds}
                      formatTimerTime={timerClock.formatTimerTime}
                      stopwatchBase={timerClock.stopwatch.base}
                      stopwatchStartedAt={timerClock.stopwatch.startedAt}
                      timeFormat24h={settings.timeFormat24h}
                      privacyAuraEnabled={settings.privacyAuraEnabled}
                      micActive={micActive}
                      camActive={camActive}
                      isMicMuted={bridge.isMicMuted}
                      tip={tip}
                      isWeatherMode={fernMode === 'weather'}
                      onToggleWeatherMode={nav.toggleWeatherMode}
                      onToggleCalendarMode={nav.toggleCalendarMode}
                      onTogglePlayPause={media.togglePlayPause}
                      onSkipNext={media.skipNext}
                      onSkipPrevious={media.skipPrevious}
                    />
                  )}

                  {/* Command Center Panel */}
                  <AnimatePresence>
                    {fernMode === 'command-center' && (
                      <NotchCommandCenter
                        t={t}
                        ccView={ccView}
                        setCcView={setCcView}
                        showConnections={showConnections}
                        setConnectionsHeight={setConnectionsHeight}
                        connectedDevices={connectedDevices}
                        budsById={alerts.budsById}
                        settingsLegacyMode={settings.settingsLegacyMode}
                        ccResolved={settings.ccResolved}
                        ccStyle={settings.ccStyle}
                        tip={tip}
                        showLan={metrics.showLan}
                        wifiStatus={metrics.wifiStatus}
                        wifiEnabled={metrics.wifiEnabled}
                        wifiConnected={metrics.wifiConnected}
                        bluetoothEnabled={metrics.bluetoothEnabled}
                        dockMode={settings.dockMode}
                        notchMode={settings.notchMode}
                        dndActive={metrics.dndActive}
                        nightLightActive={metrics.nightLightActive}
                        batterySaverEnabled={metrics.batterySaverEnabled}
                        keepAwakeActive={metrics.keepAwakeActive}
                        displayVolume={metrics.displayVolume}
                        currentBrightness={metrics.currentBrightness}
                        onToggleWifi={metrics.toggleWifi}
                        onWifiRightClick={metrics.handleWifiRightClick}
                        onToggleDockMode={settings.toggleDockModeSetting}
                        onToggleBluetooth={metrics.toggleBluetooth}
                        onBluetoothRightClick={metrics.handleBluetoothRightClick}
                        onToggleNotchMode={settings.toggleNotchModeSetting}
                        onToggleDnd={() => metrics.setDndActive((prev) => !prev)}
                        onToggleNightLight={metrics.toggleNightLight}
                        onNightLightRightClick={metrics.handleNightLightRightClick}
                        onToggleKeepAwake={metrics.toggleKeepAwake}
                        onOpenBatterySaverSettings={metrics.openBatterySaverSettings}
                        onOpenSettingsWindow={metrics.openSettingsWindow}
                        onVolumeChange={metrics.handleVolumeChange}
                        onVolumeWheel={metrics.handleVolumeWheel}
                        onBrightnessChange={metrics.handleBrightnessChange}
                        onBrightnessWheel={metrics.handleBrightnessWheel}
                      />
                    )}
                  </AnimatePresence>

                  {/* Notch 5-day weather forecast */}
                  <AnimatePresence>
                    {fernMode === 'weather' && isHovered && (
                      <NotchWeatherForecast
                        t={t}
                        forecast={weather.forecast}
                        cityName={weather.cityName}
                        weatherCondition={weather.weatherCondition}
                        tempUnit={weather.tempUnit}
                        tip={tip}
                        onClose={() => nav.toggleWeatherMode()}
                      />
                    )}
                  </AnimatePresence>

                  {/* Notch right-click menu */}
                  <AnimatePresence>
                    {fernMode === 'menu' && (
                      <NotchContextMenu
                        t={t}
                        notchMode={settings.notchMode}
                        onSelectNotchMode={settings.selectNotchMode}
                        onOpenSettings={metrics.openSettingsWindow}
                        onClose={nav.collapseNotch}
                      />
                    )}
                  </AnimatePresence>

                  {/* Device alert: a device connected or disconnected */}
                  <NotchDeviceAlert
                    visible={fernMode === 'device'}
                    deviceAlert={alerts.deviceAlert}
                    onExitComplete={alerts.handleDeviceAlertExitComplete}
                    onClickAlert={alerts.handleDeviceAlertClick}
                  />

                  <NotchSecondaryPanels
                    fernMode={fernMode}
                    setFernMode={setFernMode}
                    setIsHovered={setIsHovered}
                    pillHeight={pillHeight}
                    shelf={nav.shelf}
                    shelfDrag={nav.shelfDrag}
                    shelfCollapseTimer={nav.shelfCollapseTimer}
                    deferShelfCollapse={nav.deferShelfCollapse}
                    aiFocusToken={aiFocusToken}
                    aiInputFocusedRef={aiInputFocusedRef}
                    aiBusyRef={aiBusyRef}
                    setAiSizeMode={setAiSizeMode}
                    setWidgetTip={setWidgetTip}
                    hasMedia={media.mediaInfo.has_media}
                    isPlaying={media.isPlaying}
                    settingsMusicCompactNotch={settings.settingsMusicCompactNotch}
                    tourActive={tourAgents.tourActive}
                    tourStep={tourAgents.tourStep}
                    tourDone={tourAgents.tourDone}
                    dockEnabled={settings.dockEnabled}
                    setTourStep={tourAgents.setTourStep}
                    closeTour={tourAgents.closeTour}
                    openSettingsWindow={metrics.openSettingsWindow}
                    agentActivity={tourAgents.agentActivity}
                    agentSessions={tourAgents.agentSessions}
                    setAgentSessions={tourAgents.setAgentSessions}
                    setSelectedAgentSessionId={tourAgents.setSelectedAgentSessionId}
                    setUserPickedAgentSession={tourAgents.setUserPickedAgentSession}
                    agentPicks={tourAgents.agentPicks}
                    setAgentPicks={tourAgents.setAgentPicks}
                    setAgentPanelHeight={tourAgents.setAgentPanelHeight}
                    productivityEnabled={settings.productivityEnabled}
                    isCalendarMode={isCalendarMode}
                    settingsCalendarEnabled={settings.settingsCalendarEnabled}
                    showClockColumn={settings.showClockColumn}
                    caldav={caldav}
                    timeFormat24h={settings.timeFormat24h}
                    settingsLegacyMode={settings.settingsLegacyMode}
                    setCalendarHeight={setCalendarHeight}
                    settingsTimerEnabled={settings.settingsTimerEnabled}
                    settingsStopwatchEnabled={settings.settingsStopwatchEnabled}
                    timerSeconds={timerClock.timerSeconds}
                    isTimerRunning={timerClock.isTimerRunning}
                    formatTimerTime={timerClock.formatTimerTime}
                    startTimerSeconds={timerClock.startTimerSeconds}
                    toggleTimer={timerClock.toggleTimer}
                    resetTimer={timerClock.resetTimer}
                    stopwatch={timerClock.stopwatch}
                  />
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <SurfaceShape
            edge={notchSurface.edge}
            flare={notchSurface.flare}
            radius={notchSurface.radius}
            edgeRadius={notchSurface.edgeRadius}
          >
            <AnimatePresence>
              {media.isMusicMode &&
                settings.settingsAmbienceEnabled &&
                media.albumArtUrl &&
                isHovered &&
                !isCalendarMode && (
                  <motion.div
                    key="notch-ambient-glow"
                    className="notch-ambient-glow"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.15 }}
                  >
                    <AnimatePresence mode="wait">
                      <motion.img
                        key={media.albumArtUrl}
                        src={media.albumArtUrl}
                        alt=""
                        draggable={false}
                        initial={{ opacity: 0, scale: 1.1 }}
                        animate={{ opacity: 1, scale: 1.8 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.3 }}
                      />
                    </AnimatePresence>
                  </motion.div>
                )}
            </AnimatePresence>
          </SurfaceShape>

          {timerClock.showTimerProgressBar && (
            <NotchProgressBorder
              progress={timerClock.timerProgressPercent}
              topRadius={notchTopRadius}
              flare={notchFlare}
              bottomRadius={isCalendarMode ? 28 : 18}
              paused={!timerClock.isTimerRunning}
              finished={timerClock.isTimerFinished}
              title={`${timerClock.formatTimerTime(timerClock.timerSeconds)} (${Math.round(timerClock.timerProgressRatio * 100)}%)`}
            />
          )}
        </motion.div>
      </div>
    </div>
  );
}

export default App;
