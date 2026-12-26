import { useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getInitialAiSizeMode, type AiSizeMode } from '../../ai/useAiChat';
import type { AgentActivity } from '../../components/AgentStatus';
import { useShelf } from '../../components/NotchShelf';
import { shouldPreserveModeOnHover } from '../../devices/deviceAlertState';
import {
  panelScrollStep,
  readRememberedPanel,
  resolveInitialHoverPanel,
  saveRememberedPanel,
  type PanelId,
  type ScrollDirection,
} from '../../panelOrder';
import type { WidgetConfig } from '../../widgetConfig';
import type { CcView } from '../components/NotchCommandCenter';
import type { FernMode } from '../notchDimensions';
import type { MediaInfo } from '../types';

interface UseNotchNavigationOptions {
  windowLabel: string;
  isNotchWindow: boolean;
  notchEnabled: boolean;
  isHovered: boolean;
  setIsHovered: React.Dispatch<React.SetStateAction<boolean>>;
  setIsNotchHovered: React.Dispatch<React.SetStateAction<boolean>>;
  setIsVisible: React.Dispatch<React.SetStateAction<boolean>>;
  fernMode: FernMode;
  setFernMode: React.Dispatch<React.SetStateAction<FernMode>>;
  fernModeRef: React.MutableRefObject<FernMode>;
  ccView: CcView;
  showConnections: boolean;
  showConnectionsRef: React.MutableRefObject<boolean>;
  settingsLegacyMode: boolean;
  settingsMusicModeEnabled: boolean;
  settingsMusicCompactNotch: boolean;
  settingsScrollDirection: ScrollDirection;
  settingsShelfPersist: boolean;
  settingsShelfKeepOpen: boolean;
  settingsRememberMode: boolean;
  productivityEnabled: boolean;
  panelControlCenter: boolean;
  panelShelf: boolean;
  panelAi: boolean;
  panelStatus: boolean;
  panelOrder: PanelId[] | null;
  statusWidgets: WidgetConfig;
  mediaInfo: MediaInfo;
  isPlaying: boolean;
  manualMusicRef: React.MutableRefObject<boolean>;
  isTimerFinished: boolean;
  resetTimer: () => void;
  agentSessions: AgentActivity[];
  setAgentSessions: React.Dispatch<React.SetStateAction<AgentActivity[]>>;
  setUserPickedAgentSession: React.Dispatch<React.SetStateAction<boolean>>;
  agentNeedsYou: boolean;
  notifyAgentPanelCollapsed: () => void;
  tourActive: boolean;
  tourActiveRef: React.MutableRefObject<boolean>;
  tourSignal: (kind: string) => void;
  tourSignalRef: React.MutableRefObject<(kind: string) => void>;
  setAiSizeMode: React.Dispatch<React.SetStateAction<AiSizeMode>>;
  setAiFocusToken: React.Dispatch<React.SetStateAction<number>>;
  keyboardCloseTimer: React.MutableRefObject<ReturnType<typeof setTimeout> | undefined>;
  cycleNotchRef: React.MutableRefObject<() => void>;
  collapseNotchRef: React.MutableRefObject<() => void>;
  shelfHoldsOpenRef: React.MutableRefObject<() => boolean>;
}

export function useNotchNavigation({
  windowLabel,
  isNotchWindow,
  notchEnabled,
  isHovered,
  setIsHovered,
  setIsNotchHovered,
  setIsVisible,
  fernMode,
  setFernMode,
  fernModeRef,
  ccView,
  showConnections,
  showConnectionsRef,
  settingsLegacyMode,
  settingsMusicModeEnabled,
  settingsMusicCompactNotch,
  settingsScrollDirection,
  settingsShelfPersist,
  settingsShelfKeepOpen,
  settingsRememberMode,
  productivityEnabled,
  panelControlCenter,
  panelShelf,
  panelAi,
  panelStatus,
  panelOrder,
  statusWidgets,
  mediaInfo,
  isPlaying,
  manualMusicRef,
  isTimerFinished,
  resetTimer,
  agentSessions,
  setAgentSessions,
  setUserPickedAgentSession,
  agentNeedsYou,
  notifyAgentPanelCollapsed,
  tourActive,
  tourActiveRef,
  tourSignal,
  tourSignalRef,
  setAiSizeMode,
  setAiFocusToken,
  keyboardCloseTimer,
  cycleNotchRef,
  collapseNotchRef,
  shelfHoldsOpenRef,
}: UseNotchNavigationOptions) {
  const rememberedModeRef = useRef<PanelId | null>(null);
  const wheelAccumRef = useRef(0);
  const wheelIdleTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wheelGestureLockRef = useRef(false);
  const WHEEL_STEP_THRESHOLD = 60;
  const WHEEL_IDLE_RESET_MS = 180;

  useEffect(
    () => () => {
      if (wheelIdleTimeoutRef.current) clearTimeout(wheelIdleTimeoutRef.current);
    },
    [],
  );

  // Music shifts position based on playing state:
  // Playing: command-center → music → status → calendar (active, near command-center)
  // Paused:  command-center → status → music → calendar (secondary, after status)
  const availableNotchModes = (keepCurrentStatus = true) => {
    const musicBeforeStatus = isPlaying && mediaInfo.has_media && settingsMusicModeEnabled;
    const modes: PanelId[] = panelOrder
      ? [...panelOrder]
      : musicBeforeStatus
        ? ['command-center', 'music', 'status', 'calendar', 'shelf', 'ai']
        : ['command-center', 'status', 'music', 'calendar', 'shelf', 'ai'];
    const noStatusWidgets =
      !panelStatus || statusWidgets.left.length + statusWidgets.right.length === 0;
    return modes.filter((m) => {
      if (m === 'status' && noStatusWidgets && (!keepCurrentStatus || fernMode !== 'status')) {
        return false;
      }
      if (m === 'music' && (!settingsMusicModeEnabled || !mediaInfo.has_media)) return false;
      if (m === 'calendar' && !productivityEnabled) return false;
      if (m === 'shelf' && (!isNotchWindow || settingsLegacyMode || !panelShelf)) return false;
      if (m === 'ai' && (!isNotchWindow || settingsLegacyMode || !panelAi)) return false;
      if (m === 'command-center' && !panelControlCenter) return false;
      return true;
    });
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (fernMode === 'command-center' && (showConnections || ccView !== 'main')) return;
    if (fernMode === 'devices' || fernMode === 'menu') return;
    const target = e.target as HTMLElement;
    if (
      target.closest(
        '.cv-root, .cv-list, .cal-scroll, .timer-column, .shelf-row, .connected-devices-panel, .ai-messages, .ai-composer, .ai-setup, .agent-sessions-bar',
      )
    ) {
      return;
    }
    const scroller = target.closest('.cal-scroll') as HTMLElement | null;
    if (scroller && scroller.scrollHeight > scroller.clientHeight + 1) return;

    if (!isHovered) return;

    // Use absolute values to detect horizontal swipe gestures on trackpad
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (wheelIdleTimeoutRef.current) clearTimeout(wheelIdleTimeoutRef.current);
    wheelIdleTimeoutRef.current = setTimeout(() => {
      wheelAccumRef.current = 0;
      wheelGestureLockRef.current = false;
    }, WHEEL_IDLE_RESET_MS);
    if (wheelGestureLockRef.current) return;
    if (Math.abs(delta) < 2) return; // Ignore near-zero noise

    wheelAccumRef.current += delta;

    if (Math.abs(wheelAccumRef.current) < WHEEL_STEP_THRESHOLD) return;
    const direction = panelScrollStep(wheelAccumRef.current, settingsScrollDirection);
    wheelAccumRef.current = 0;
    const native = e.nativeEvent as WheelEvent & { wheelDeltaX?: number; wheelDeltaY?: number };
    const notch = Math.abs(native.wheelDeltaY || native.wheelDeltaX || 0);
    if (notch < 120 || notch % 120 !== 0) wheelGestureLockRef.current = true;

    const availableModes = availableNotchModes();
    const wheelModes: Array<PanelId | 'agent'> =
      isNotchWindow && agentSessions.length > 0 ? ['agent', ...availableModes] : availableModes;

    const currentIndex = (wheelModes as readonly string[]).indexOf(fernMode);
    if (currentIndex === -1) {
      if ((fernMode === 'agent' || fernMode === 'weather') && availableModes[0]) {
        if (fernMode === 'agent') notifyAgentPanelCollapsed();
        setFernMode(availableModes[0]);
      }
      return;
    }

    const nextIndex = (currentIndex + direction + wheelModes.length) % wheelModes.length;
    const nextMode = wheelModes[nextIndex];
    if (fernMode === 'agent' && nextMode !== 'agent') {
      notifyAgentPanelCollapsed();
    }
    manualMusicRef.current = nextMode === 'music';
    if (nextMode === 'ai') setAiSizeMode(getInitialAiSizeMode());
    setFernMode(nextMode);
    tourSignal('panel');
  };

  const toggleCalendarMode = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isTimerFinished) {
      resetTimer();
      return;
    }
    if (!productivityEnabled) return;

    if (fernModeRef.current === 'agent') notifyAgentPanelCollapsed();

    setFernMode((prev) => {
      if (prev === 'calendar') {
        // Return to music mode if media is present and playing and music mode is enabled, otherwise status
        return settingsMusicModeEnabled && mediaInfo.has_media && isPlaying ? 'music' : 'status';
      }
      return 'calendar';
    });
  };

  const toggleWeatherMode = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (fernModeRef.current === 'agent') notifyAgentPanelCollapsed();
    setFernMode((prev) => {
      if (prev === 'weather') {
        return settingsMusicModeEnabled && mediaInfo.has_media && isPlaying ? 'music' : 'status';
      }
      return 'weather';
    });
  };

  const collapseAfterShelfDrag = () => {
    if (settingsShelfKeepOpen) return;
    setIsHovered(false);
    setIsNotchHovered(false);
    setFernMode(mediaInfo.has_media && isPlaying && settingsMusicCompactNotch ? 'music' : 'status');
  };
  const shelfDrag = useRef({ active: false, until: 0 });
  const shelfCollapseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const shelfHoldsOpen = () => shelfDrag.current.active || Date.now() < shelfDrag.current.until;
  const deferShelfCollapse = () => {
    clearTimeout(shelfCollapseTimer.current);
    const wait = Math.max(0, shelfDrag.current.until - Date.now());
    shelfCollapseTimer.current = setTimeout(async () => {
      if (shelfHoldsOpen()) return;
      const over = await invoke<boolean>('pointer_over_notch').catch(() => false);
      if (!over) collapseAfterShelfDrag();
    }, wait);
  };
  const shelf = useShelf(
    windowLabel,
    isNotchWindow && !settingsLegacyMode && panelShelf,
    settingsShelfPersist,
    {
      onDragEnter: () => {
        clearTimeout(keyboardCloseTimer.current);
        setIsHovered(true);
        setIsNotchHovered(true);
        setFernMode('shelf');
        tourSignalRef.current('shelf');
      },
      onDragLeave: collapseAfterShelfDrag,
      onDrop: () => {
        setFernMode('shelf');
        tourSignalRef.current('shelf');
      },
    },
  );

  const expandNotch = () => {
    clearTimeout(shelfCollapseTimer.current);
    clearTimeout(keyboardCloseTimer.current);
    setIsHovered(true);
    invoke<AgentActivity[]>('get_agent_sessions')
      .then((list) => {
        if (Array.isArray(list)) setAgentSessions(list);
      })
      .catch(() => {});
    if (!tourActive && fernMode !== 'ai' && fernMode !== 'menu' && !shouldPreserveModeOnHover(fernMode)) {
      const available = availableNotchModes(false);
      const remembered = settingsRememberMode
        ? (rememberedModeRef.current ?? readRememberedPanel(available))
        : null;
      if (agentNeedsYou) {
        setFernMode('agent');
        return 'agent' as const;
      }
      const next = resolveInitialHoverPanel(available, remembered);
      if (next === 'ai') setAiSizeMode(getInitialAiSizeMode());
      setFernMode(next);
      return next;
    }
    return fernMode;
  };

  const collapseNotch = () => {
    if (tourActive) return;
    if (fernMode === 'ai') return;
    if (fernMode === 'shelf' && shelfHoldsOpen()) {
      deferShelfCollapse();
      return;
    }
    setIsHovered(false);
    if (
      fernMode === 'command-center' ||
      fernMode === 'status' ||
      fernMode === 'music' ||
      fernMode === 'calendar' ||
      fernMode === 'shelf'
    ) {
      rememberedModeRef.current = fernMode;
      if (settingsRememberMode) saveRememberedPanel(fernMode);
    }
    const targetMode =
      mediaInfo.has_media && isPlaying && settingsMusicCompactNotch ? 'music' : 'status';
    if (fernMode === 'music') {
      setFernMode(targetMode);
    } else if (
      fernMode === 'command-center' ||
      fernMode === 'calendar' ||
      fernMode === 'status' ||
      fernMode === 'weather' ||
      fernMode === 'shelf' ||
      fernMode === 'agent' ||
      fernMode === 'menu'
    ) {
      if (fernMode === 'agent') notifyAgentPanelCollapsed();
      setUserPickedAgentSession(false);
      setFernMode(targetMode);
    }
  };

  collapseNotchRef.current = collapseNotch;
  shelfHoldsOpenRef.current = shelfHoldsOpen;
  cycleNotchRef.current = () => {
    if (!notchEnabled || tourActive) return;
    clearTimeout(keyboardCloseTimer.current);
    setIsVisible(true);

    let targetMode: string = fernMode;
    if (!isHovered) {
      targetMode = expandNotch();
      if (targetMode === 'ai') {
        setAiFocusToken((n) => n + 1);
        invoke('set_window_keyboard_focus', { enabled: true }).catch(() => {});
      }
    } else {
      const modes = availableNotchModes();
      if (modes.length > 0) {
        const idx = (modes as readonly string[]).indexOf(fernMode);
        const next = modes[(idx + 1) % modes.length];
        targetMode = next;
        manualMusicRef.current = next === 'music';
        if (next === 'ai') setAiSizeMode(getInitialAiSizeMode());
        if (fernMode === 'agent') notifyAgentPanelCollapsed();
        setFernMode(next);
        if (next === 'ai') {
          setAiFocusToken((n) => n + 1);
          invoke('set_window_keyboard_focus', { enabled: true }).catch(() => {});
        }
      }
    }

    if (targetMode !== 'ai') {
      keyboardCloseTimer.current = setTimeout(async () => {
        const shouldKeepOpen = () =>
          fernModeRef.current === 'ai' ||
          tourActiveRef.current ||
          showConnectionsRef.current ||
          (fernModeRef.current === 'shelf' && shelfHoldsOpenRef.current());
        if (shouldKeepOpen()) return;
        const over = await invoke<boolean>('pointer_over_notch').catch(() => false);
        if (over || shouldKeepOpen()) return;
        collapseNotchRef.current();
      }, 5000);
    }
  };

  return {
    shelf,
    shelfDrag,
    shelfCollapseTimer,
    shelfHoldsOpen,
    deferShelfCollapse,
    handleWheel,
    toggleCalendarMode,
    toggleWeatherMode,
    expandNotch,
    collapseNotch,
  };
}
