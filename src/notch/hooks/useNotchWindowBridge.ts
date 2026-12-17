import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { getInitialAiSizeMode, type AiSizeMode } from '../../ai/useAiChat';
import { restingInterval, type RestState } from '../../restingInterval';
import type { UpdateCheckResult } from '../../updater';
import type { CcView } from '../components/NotchCommandCenter';
import { computeNotchOverlapRect, type FernMode } from '../notchDimensions';
import { NOTCH_RECT_RESIZE_THROTTLE_MS } from '../notchTransition';

interface UseNotchWindowBridgeOptions {
  windowLabel: string;
  isNotchWindow: boolean;
  notchMode: string;
  notchEnabled: boolean;
  isHovered: boolean;
  setIsHovered: React.Dispatch<React.SetStateAction<boolean>>;
  isNotchHovered: boolean;
  setIsNotchHovered: React.Dispatch<React.SetStateAction<boolean>>;
  setFernMode: React.Dispatch<React.SetStateAction<FernMode>>;
  fernModeRef: React.MutableRefObject<FernMode>;
  setPrivacyAuraEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  setAiSizeMode: React.Dispatch<React.SetStateAction<AiSizeMode>>;
  setAiFocusToken: React.Dispatch<React.SetStateAction<number>>;
  panelAiRef: React.MutableRefObject<boolean>;
  tourActiveRef: React.MutableRefObject<boolean>;
  keyboardCloseTimer: React.MutableRefObject<ReturnType<typeof setTimeout> | undefined>;
  cycleNotchRef: React.MutableRefObject<() => void>;
  triggerEventPeek: (duration?: number) => void;
}

export function useNotchWindowBridge({
  windowLabel,
  isNotchWindow,
  notchMode,
  notchEnabled,
  isHovered,
  setIsHovered,
  isNotchHovered,
  setIsNotchHovered,
  setFernMode,
  fernModeRef,
  setPrivacyAuraEnabled,
  setAiSizeMode,
  setAiFocusToken,
  panelAiRef,
  tourActiveRef,
  keyboardCloseTimer,
  cycleNotchRef,
  triggerEventPeek,
}: UseNotchWindowBridgeOptions) {
  const [isVisible, setIsVisible] = useState(true);
  const [isReady, setIsReady] = useState(false);
  const [isImpacted, setIsImpacted] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [startupAnimating, setStartupAnimating] = useState(false);
  const [isEdgeHovered, setIsEdgeHovered] = useState(false);
  const [isOverlapped, setIsOverlapped] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [interactionState, setInteractionState] = useState<'active' | 'grace' | 'none'>('none');
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [privacyState, setPrivacyState] = useState<{ mic_active: boolean; cam_active: boolean }>({
    mic_active: false,
    cam_active: false,
  });
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [showUpdatePulse, setShowUpdatePulse] = useState(false);
  const updatePulseTimerRef = useRef<any>(null);

  const isAnyInteraction = isHovered || isNotchHovered || isEdgeHovered;

  useEffect(() => {
    if (isAnyInteraction) {
      setInteractionState('active');
    } else if (interactionState !== 'none') {
      setInteractionState('grace');
      const timer = setTimeout(() => setInteractionState('none'), 800);
      return () => clearTimeout(timer);
    }
  }, [isAnyInteraction]);

  useEffect(() => {
    if (!notchEnabled) {
      setIsHovered(false);
      setIsNotchHovered(false);
    }
  }, [notchEnabled, setIsHovered, setIsNotchHovered]);

  useEffect(() => {
    if (isNotchWindow) {
      invoke('set_notch_hovered', { hovered: notchEnabled && isNotchHovered }).catch(() => {});
    }
  }, [isNotchHovered, notchEnabled, isNotchWindow]);

  useEffect(() => {
    if (windowLabel !== 'main') return;

    let unlisten: (() => void) | undefined;
    let disposed = false;

    listen<UpdateCheckResult>('update-available', (event) => {
      setUpdateAvailable(event.payload.available);
      if (!event.payload.available) {
        setShowUpdatePulse(false);
        if (updatePulseTimerRef.current) clearTimeout(updatePulseTimerRef.current);
        return;
      }
      setShowUpdatePulse(true);
      if (notchMode === 'peek') triggerEventPeek(6000);
      if (updatePulseTimerRef.current) clearTimeout(updatePulseTimerRef.current);
      updatePulseTimerRef.current = setTimeout(() => {
        setShowUpdatePulse(false);
      }, 6000);
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });

    invoke<UpdateCheckResult>('get_update_state')
      .then((state) => setUpdateAvailable(state.available))
      .catch((e) => console.error('Failed to read update state:', e));

    return () => {
      disposed = true;
      unlisten?.();
      if (updatePulseTimerRef.current) clearTimeout(updatePulseTimerRef.current);
    };
  }, [windowLabel, notchMode, triggerEventPeek]);

  useEffect(() => {
    if (!windowLabel) return;

    // Only animate the main top-bar
    if (windowLabel !== 'main') {
      setIsReady(true);
      setIsImpacted(true);
      setIsExpanded(true);
      return;
    }

    const proceedWithStartup = () => {
      const checkVisibility = async () => {
        try {
          const win = getCurrentWebviewWindow();
          const visible = await win.isVisible();
          if (visible) {
            setStartupAnimating(true);
            setIsReady(true);
            setTimeout(() => {
              setIsImpacted(true);
              setIsExpanded(true);
            }, 240);
            setTimeout(() => setStartupAnimating(false), 1500);
            return true;
          }
        } catch (e) {}
        return false;
      };

      const interval = setInterval(async () => {
        if (await checkVisibility()) clearInterval(interval);
      }, 100);

      checkVisibility();
      return interval;
    };

    const DOCK_SYNC_DELAY_MS = 400;
    const waitForSplash = () => {
      let started = false;
      let interval: any;
      let syncTimer: any;
      const begin = () => {
        if (started) return;
        started = true;
        syncTimer = setTimeout(() => {
          interval = proceedWithStartup();
        }, DOCK_SYNC_DELAY_MS);
      };
      const unlistenSplash = listen('splash-done', () => {
        begin();
        unlistenSplash.then((fn) => fn());
      });
      const safetyTimer = setTimeout(() => {
        begin();
        unlistenSplash.then((fn) => fn());
      }, 6000);
      return () => {
        clearTimeout(safetyTimer);
        clearTimeout(syncTimer);
        if (interval) clearInterval(interval);
        unlistenSplash.then((fn) => fn());
      };
    };

    return waitForSplash();
  }, [windowLabel]);

  useEffect(() => {
    // Disable context menu globally
    const preventContext = (e: MouseEvent) => e.preventDefault();
    document.addEventListener('contextmenu', preventContext);

    const unlistenHotkey = listen('notch-hotkey-toggle', () => {
      setIsVisible((prev) => !prev);
    });

    const unlistenCycleHotkey = listen('notch-hotkey-cycle', () => {
      if (windowLabel !== 'main') return;
      cycleNotchRef.current();
    });

    const unlistenAiHotkey = listen('ai-hotkey-open', () => {
      if (!isNotchWindow || !panelAiRef.current) return;
      clearTimeout(keyboardCloseTimer.current);
      setIsVisible(true);
      setIsHovered(true);
      setAiSizeMode(getInitialAiSizeMode());
      setFernMode('ai');
      setAiFocusToken((n) => n + 1);
      invoke('set_window_keyboard_focus', { enabled: true }).catch(() => {});
    });

    const unlistenVisibility = listen<boolean>('visibility-change', (event) => {
      setIsVisible(event.payload);
    });

    // Only this notch's events, the other monitor's notch shouldn't react.
    const thisWindow = getCurrentWebviewWindow();

    const unlistenNotchOverlap = thisWindow.listen<boolean>('notch-overlap', (event) => {
      setIsOverlapped(event.payload);
    });

    const unlistenNotchEdgeHover = thisWindow.listen<boolean>('notch-edge-hover', (event) => {
      setIsEdgeHovered(event.payload);
    });

    // A click-through window gets no mouse events, so its mouseleave never comes. The backend says so instead.
    const unlistenNotchCursorLeft = thisWindow.listen('notch-cursor-left', () => {
      setIsNotchHovered(false);
      if (!tourActiveRef.current && fernModeRef.current !== 'ai') {
        setIsHovered(false);
      }
    });

    const unlistenNotchFullscreen = thisWindow.listen<boolean>('notch-fullscreen', (event) => {
      setIsFullscreen(event.payload);
      if (event.payload) {
        setIsEdgeHovered(false);
        setIsNotchHovered(false);
        setIsHovered(false);
      }
    });

    const unlistenSettingsReset = listen('settings-reset', () => {
      localStorage.clear();
      window.location.reload();
    });

    invoke<boolean>('get_microphone_mute').then(setIsMicMuted).catch(() => {});

    invoke<{ mic_active: boolean; cam_active: boolean }>('get_privacy_status')
      .then(setPrivacyState)
      .catch(() => {});

    const unlistenMute = listen<{ is_muted: boolean }>('mic-mute-changed', (event) => {
      setIsMicMuted(event.payload.is_muted);
    });

    const unlistenPrivacy = listen<{ mic_active: boolean; cam_active: boolean }>(
      'privacy-status-changed',
      (event) => {
        setPrivacyState(event.payload);
      },
    );

    const unlistenAuraSetting = listen<{ enabled: boolean }>(
      'privacy-aura-setting-changed',
      (event) => {
        setPrivacyAuraEnabled(event.payload.enabled);
      },
    );

    return () => {
      unlistenVisibility.then((f) => f());
      unlistenHotkey.then((f) => f());
      unlistenCycleHotkey.then((f) => f());
      unlistenAiHotkey.then((f) => f());
      unlistenNotchOverlap.then((f) => f());
      unlistenNotchEdgeHover.then((f) => f());
      unlistenNotchCursorLeft.then((f) => f());
      unlistenNotchFullscreen.then((f) => f());
      unlistenSettingsReset.then((f) => f());
      unlistenMute.then((f) => f());
      unlistenPrivacy.then((f) => f());
      unlistenAuraSetting.then((f) => f());
      document.removeEventListener('contextmenu', preventContext);
    };
  }, [windowLabel]);

  return {
    isVisible,
    setIsVisible,
    isReady,
    isImpacted,
    isExpanded,
    startupAnimating,
    isOverlapped,
    isFullscreen,
    interactionState,
    isMicMuted,
    privacyState,
    updateAvailable,
    showUpdatePulse,
  };
}

interface UseNotchRectSyncOptions {
  fernRef: React.RefObject<HTMLDivElement | null>;
  isNotchWindow: boolean;
  isVisible: boolean;
  isExpanded: boolean;
  isHidden: boolean;
  notchEnabled: boolean;
  restingWidth: number;
  notchFloatGap: number;
  notchOffset: number;
  clampedOffset: number;
  windowLabel: string;
  scale: number;
  tourActive: boolean;
  tourStep: number;
  fernMode: FernMode;
  ccView: CcView;
  rest: RestState;
  isLyricsOpen: boolean;
  mediaLayout: 'classic' | 'compact';
  compactVolumeExpanded: boolean;
}

export function useNotchRectSync({
  fernRef,
  isNotchWindow,
  isVisible,
  isExpanded,
  isHidden,
  notchEnabled,
  restingWidth,
  notchFloatGap,
  notchOffset,
  clampedOffset,
  windowLabel,
  scale,
  tourActive,
  tourStep,
  fernMode,
  ccView,
  rest,
  isLyricsOpen,
  mediaLayout,
  compactVolumeExpanded,
}: UseNotchRectSyncOptions) {
  // Tell the backend when the notch is hidden (smart/peek) or disabled so it stays click-through.
  useEffect(() => {
    if (isNotchWindow) {
      invoke('set_notch_hidden', { hidden: !isVisible || isHidden || !notchEnabled }).catch(
        () => {},
      );
    }
  }, [isVisible, isHidden, notchEnabled, isNotchWindow]);

  useEffect(() => {
    let lastSent = '';
    const updateRect = () => {
      if (!isNotchWindow) return;
      if (!notchEnabled) {
        const zero = { x: 0, y: 0, width: 0, height: 0 };
        const key = '0,0,0,0|0,0,0,0';
        if (key === lastSent) return;
        lastSent = key;
        invoke('update_notch_rect', { rect: zero, overlapRect: zero }).catch(() => {
          lastSent = '';
        });
        return;
      }
      if (fernRef.current) {
        const rect = fernRef.current.getBoundingClientRect();
        const card = tourActive
          ? document.querySelector('.tour-bar')?.getBoundingClientRect()
          : undefined;
        const left = card ? Math.min(rect.left, card.left) : rect.left;
        const right = card ? Math.max(rect.right, card.right) : rect.right;
        const bottom = card ? Math.max(rect.bottom, card.bottom) : rect.bottom;
        const next = {
          x: Math.round(left),
          y: Math.round(rect.y),
          width: Math.round(right - left),
          height: Math.round(bottom - rect.y),
        };
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const dpr = window.devicePixelRatio;
        const overlapRect = computeNotchOverlapRect({
          viewportWidth: vw,
          restingWidth,
          scale,
          notchOffset,
          notchFloatGap,
          notchEnabled,
        });
        const key = `${next.x},${next.y},${next.width},${next.height}|${overlapRect.x},${overlapRect.y},${overlapRect.width},${overlapRect.height}|${vw}x${vh}@${dpr}`;
        if (key === lastSent) return;
        lastSent = key;
        invoke('update_notch_rect', {
          rect: next,
          overlapRect,
          viewportWidth: vw,
          viewportHeight: vh,
          dpr,
        }).catch(() => {
          lastSent = '';
        });
      }
    };

    let lastResizeCall = 0;
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const throttledUpdateRect = () => {
      const now = performance.now();
      const elapsed = now - lastResizeCall;
      if (elapsed >= NOTCH_RECT_RESIZE_THROTTLE_MS) {
        lastResizeCall = now;
        if (resizeTimer) {
          clearTimeout(resizeTimer);
          resizeTimer = null;
        }
        updateRect();
        return;
      }
      if (resizeTimer) return;
      resizeTimer = setTimeout(() => {
        resizeTimer = null;
        lastResizeCall = performance.now();
        updateRect();
      }, NOTCH_RECT_RESIZE_THROTTLE_MS - elapsed);
    };

    updateRect();
    window.addEventListener('resize', throttledUpdateRect);
    const observer = new ResizeObserver(throttledUpdateRect);
    if (fernRef.current) observer.observe(fernRef.current);

    let rafId: number;
    const chaseStart = performance.now();
    const chase = () => {
      throttledUpdateRect();
      if (performance.now() - chaseStart < 700) {
        rafId = requestAnimationFrame(chase);
      }
    };
    rafId = requestAnimationFrame(chase);

    const pollMs = restingInterval(tourActive ? 500 : 3000, rest);
    const poll = pollMs === null ? undefined : setInterval(updateRect, pollMs);

    return () => {
      window.removeEventListener('resize', throttledUpdateRect);
      observer.disconnect();
      if (resizeTimer) clearTimeout(resizeTimer);
      if (poll !== undefined) clearInterval(poll);
      cancelAnimationFrame(rafId);
    };
  }, [
    fernRef,
    isNotchWindow,
    isExpanded,
    isHidden,
    notchEnabled,
    restingWidth,
    notchFloatGap,
    notchOffset,
    clampedOffset,
    windowLabel,
    scale,
    tourActive,
    tourStep,
    fernMode,
    ccView,
    rest,
    isLyricsOpen,
    mediaLayout,
    compactVolumeExpanded,
  ]);
}
