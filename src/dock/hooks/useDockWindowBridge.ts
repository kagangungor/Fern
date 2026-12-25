import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { useLiveGlass } from '../../hooks/useLiveGlass';
import { createRegionSender, dockBand, fullWindow } from '../../windowRegion';
import { appIdentity, isBrowserHost } from '../identity';
import { sameJson } from '../dockItems';
import type { PreviewData } from './useDockPreviewAndMedia';
import type { AppInfo } from '../types';

// Room around the widest bar for its width animation, and above the tallest for the icons' lift.
const DOCK_REGION_WIDTH_PAD = 120;
const DOCK_REGION_LIFT = 96;

interface UseDockWindowBridgeOptions {
  dockRef: React.RefObject<HTMLDivElement | null>;
  pinnedApps: AppInfo[];
  setPinnedApps: React.Dispatch<React.SetStateAction<AppInfo[]>>;
  setActiveApps: React.Dispatch<React.SetStateAction<AppInfo[]>>;
  activeOrder: string[];
  setActiveOrder: React.Dispatch<React.SetStateAction<string[]>>;
  setTrayAppNames: React.Dispatch<React.SetStateAction<string[]>>;
  setAttentionHwnds: React.Dispatch<React.SetStateAction<number[]>>;
  setCustomIcons: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setIsDockHovered: React.Dispatch<React.SetStateAction<boolean>>;
  setHoveredApp: React.Dispatch<React.SetStateAction<string | null>>;
  setPressedApp: React.Dispatch<React.SetStateAction<string | null>>;
  setClickedShortcut: React.Dispatch<React.SetStateAction<string | null>>;
  isDockHovered: boolean;
  isDragging: boolean;
  hasContextMenu: boolean;
  popupOpen: boolean;
  toast: string | null;
  previewData: PreviewData | null;
  isPreviewHoveredRef: React.MutableRefObject<boolean>;
  scale: number;
  floatGap: number;
  dockMode: string;
  dockAdaptive: boolean;
  dockHideDelay: number;
  dockSearchEnabled: boolean;
  dockCalendarEnabled: boolean;
  dockTray: boolean;
  dockTaskView: boolean;
  dockRecycle: boolean;
  dockDrives: string[];
  dockShowDesktop: boolean;
  dockIconOnly: boolean;
  dockMixedReorder: boolean;
  nativeMenuOpen: boolean;
  rectPollMs: number | null;
  windowsPollMs: number | null;
  refreshDockMode: () => void;
  loadInitialSettings: () => Promise<void>;
  fetchIcon: (path: string, name?: string, hwnd?: number, args?: string) => Promise<void>;
  pruneWindowIcons: (running: AppInfo[]) => void;
  pollWindowsRef: React.MutableRefObject<() => void>;
  pinnedItemsRef: React.MutableRefObject<AppInfo[]>;
  handleAppClickRef: React.MutableRefObject<(app: AppInfo) => void>;
}

export function useDockWindowBridge({
  dockRef,
  pinnedApps,
  setPinnedApps,
  setActiveApps,
  activeOrder,
  setActiveOrder,
  setTrayAppNames,
  setAttentionHwnds,
  setCustomIcons,
  setIsDockHovered,
  setHoveredApp,
  setPressedApp,
  setClickedShortcut,
  isDockHovered,
  isDragging,
  hasContextMenu,
  popupOpen,
  toast,
  previewData,
  isPreviewHoveredRef,
  scale,
  floatGap,
  dockMode,
  dockAdaptive,
  dockHideDelay,
  dockSearchEnabled,
  dockCalendarEnabled,
  dockTray,
  dockTaskView,
  dockRecycle,
  dockDrives,
  dockShowDesktop,
  dockIconOnly,
  dockMixedReorder,
  nativeMenuOpen,
  rectPollMs,
  windowsPollMs,
  refreshDockMode,
  loadInitialSettings,
  fetchIcon,
  pruneWindowIcons,
  pollWindowsRef,
  pinnedItemsRef,
  handleAppClickRef,
}: UseDockWindowBridgeOptions) {
  const [isMaximized, setIsMaximized] = useState(false);
  const [isEdgeHovered, setIsEdgeHovered] = useState(false);
  const [isOverlapped, setIsOverlapped] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isShellSurfaceFocused, setIsShellSurfaceFocused] = useState(false);
  const [trayOpen, setTrayOpen] = useState(false);
  const [dockTrayHold, setDockTrayHold] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [isImpacted, setIsImpacted] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [startupAnimating, setStartupAnimating] = useState(false);

  const isCurrentlyHovered = isDockHovered || isEdgeHovered;
  const [interactionState, setInteractionState] = useState<'active' | 'grace' | 'none'>('none');
  const isAnyInteraction =
    isCurrentlyHovered || hasContextMenu || nativeMenuOpen || popupOpen || dockTrayHold;

  useEffect(() => {
    if (isAnyInteraction) {
      setInteractionState('active');
    } else if (interactionState !== 'none') {
      setInteractionState('grace');
      const timer = setTimeout(() => setInteractionState('none'), dockHideDelay);
      return () => clearTimeout(timer);
    }
  }, [isAnyInteraction, dockHideDelay]);

  const isHidden =
    !isShellSurfaceFocused &&
    (isFullscreen ||
      (!startupAnimating &&
        ((dockMode === 'smart' && isOverlapped && interactionState === 'none') ||
          (dockMode === 'peek' && interactionState === 'none'))));

  // Adaptive mode (fixed dock): stretch to a full-width taskbar while a window is maximized.
  const isAdaptive = dockAdaptive && dockMode === 'fixed' && isMaximized && isExpanded && !isHidden;
  const gap = isAdaptive ? 0 : floatGap;
  const surface = {
    edge: 'bottom' as const,
    flare: isExpanded && !isHidden && gap <= 0 ? 13 : 0,
    radius: isImpacted || isExpanded ? 18 : 17,
    edgeRadius: (isImpacted || isExpanded) && !isHidden ? (gap > 0 ? 18 : 0) : 17,
  };

  useEffect(() => {
    let cleared = false;

    const checkVisibility = async (): Promise<boolean> => {
      try {
        const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
        const visible = await getCurrentWebviewWindow().isVisible();
        if (visible) {
          setStartupAnimating(true);
          setIsReady(true);
          setTimeout(() => setIsImpacted(true), 280);
          setTimeout(() => setIsExpanded(true), 350);
          setTimeout(() => setStartupAnimating(false), 1500);
          return true;
        }
      } catch (_) {}
      return false;
    };

    // Keep polling until visible — no time cap, since the dock can be
    // enabled at runtime from settings after any delay.
    const interval = setInterval(async () => {
      if (cleared) return;
      if (await checkVisibility()) {
        clearInterval(interval);
        cleared = true;
      }
    }, 200);

    // Also attempt immediately
    checkVisibility().then((ok) => {
      if (ok) {
        clearInterval(interval);
        cleared = true;
      }
    });

    return () => {
      clearInterval(interval);
      cleared = true;
    };
  }, []);

  // The widest and tallest the expanded bar has been, set by the region code further down.
  const dockBarExtentRef = useRef({ width: 0, height: 0 });
  const updateDockRegionRef = useRef<() => void>(() => {});
  const updateRectRef = useRef<() => void>(() => {});

  useEffect(() => {
    dockBarExtentRef.current = { width: 0, height: 0 };
  }, [scale, isAdaptive]);

  useEffect(() => {
    let lastSent = '';
    const updateRect = () => {
      if (dockRef.current) {
        const rect = dockRef.current.getBoundingClientRect();
        const hasPreview = !!previewData;
        const tip = hasPreview
          ? document.querySelector('.preview-tooltip')?.getBoundingClientRect()
          : null;
        const left = Math.floor(Math.min(rect.left - (hasPreview ? 500 : 0), tip?.left ?? rect.left));
        const right = Math.ceil(
          Math.max(rect.right + (hasPreview ? 500 : 0), tip?.right ?? rect.right),
        );
        const top = Math.floor(Math.min(rect.top - (hasPreview ? 320 : 0), tip?.top ?? rect.top));
        const bottom = Math.ceil(rect.bottom);
        const next = {
          x: left,
          y: top,
          width: right - left,
          height: bottom - top,
        };
        // Only the shown, expanded dock (no preview padding) defines the overlap footprint. The hidden
        // pill is much narrower, and testing overlap against it made the dock flicker in and out.
        const expanded = isExpanded && !isHidden && !hasPreview;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const dpr = window.devicePixelRatio;
        const key = `${next.x},${next.y},${next.width},${next.height},${expanded},${vw}x${vh}@${dpr}`;
        if (key === lastSent) return;
        lastSent = key;
        invoke('update_dock_rect', {
          rect: next,
          expanded,
          viewportWidth: vw,
          viewportHeight: vh,
          dpr,
        }).catch(() => {
          lastSent = '';
        });
      }
      // The bar's size animates without re-rendering, this is what sees it grow.
      updateDockRegionRef.current();
    };
    updateRectRef.current = updateRect;

    updateRect();
    window.addEventListener('resize', updateRect);
    const observer = new ResizeObserver(updateRect);
    if (dockRef.current) observer.observe(dockRef.current);

    let rafId: number;
    const chaseStart = performance.now();
    const chase = () => {
      updateRect();
      if (performance.now() - chaseStart < 700) {
        rafId = requestAnimationFrame(chase);
      }
    };
    rafId = requestAnimationFrame(chase);

    const poll = rectPollMs === null ? undefined : setInterval(updateRect, rectPollMs);

    return () => {
      window.removeEventListener('resize', updateRect);
      observer.disconnect();
      clearInterval(poll);
      cancelAnimationFrame(rafId);
    };
  }, [
    pinnedApps,
    isHidden,
    isExpanded,
    previewData,
    scale,
    rectPollMs,
    gap,
    dockSearchEnabled,
    dockCalendarEnabled,
    dockTray,
    dockTaskView,
    dockRecycle,
    dockDrives,
    dockShowDesktop,
    isAdaptive,
    dockIconOnly,
    dockMixedReorder,
    activeOrder,
  ]);

  useEffect(() => {
    const init = async () => {
      await loadInitialSettings();

      const pinned = await invoke<AppInfo[]>('load_pinned_apps');
      setPinnedApps(pinned.map((a) => ({ ...a, is_pinned: true })));
      pinned.forEach((app) =>
        fetchIcon(app.path, isBrowserHost(app.path) ? app.name : undefined, undefined, app.args),
      );

      // Warm the installed apps cache so the add-app popup opens with data.
      invoke<AppInfo[]>('get_installed_apps').catch(() => {});

      // Load custom icons
      try {
        const icons = await invoke<Record<string, string>>('get_custom_icons');
        setCustomIcons(icons);
      } catch (_) {}
    };
    init();

    // Sent to one dock by label, a global listen() would get them for every dock.
    const thisWindow = getCurrentWebviewWindow();

    const unlistenOverlap = thisWindow.listen<boolean>('dock-overlap', (event) => {
      setIsOverlapped(event.payload);
    });

    const unlistenEdgeHover = thisWindow.listen<boolean>('dock-edge-hover', (event) => {
      setIsEdgeHovered(event.payload);
    });

    // A click-through window gets no mouse events, so its mouseleave never comes. The backend says so instead.
    const unlistenCursorLeft = thisWindow.listen('dock-cursor-left', () => {
      isPreviewHoveredRef.current = false;
      setIsDockHovered(false);
      setHoveredApp(null);
      setPressedApp(null);
    });

    const unlistenFullscreen = thisWindow.listen<boolean>('dock-fullscreen', (event) => {
      setIsFullscreen(event.payload);
      if (event.payload) {
        setIsEdgeHovered(false);
        setIsDockHovered(false);
      }
    });

    const unlistenShellSurface = thisWindow.listen<boolean>('dock-shell-surface', (event) => {
      setIsShellSurfaceFocused(event.payload);
    });

    const unlistenMonitors = listen('monitors-changed', refreshDockMode);
    const unlistenTray = listen<boolean>('tray-flyout-state', (event) => {
      setTrayOpen(event.payload);
      if (!event.payload) {
        setClickedShortcut(null);
      }
    });

    const unlistenDockTrayHold = thisWindow.listen<boolean>('dock-tray-hold', (event) => {
      setDockTrayHold(event.payload);
    });

    const unlistenMaximized = thisWindow.listen<boolean>('dock-maximized', (event) => {
      setIsMaximized(event.payload);
    });

    return () => {
      unlistenMaximized.then((f) => f());
      unlistenOverlap.then((f) => f());
      unlistenEdgeHover.then((f) => f());
      unlistenCursorLeft.then((f) => f());
      unlistenFullscreen.then((f) => f());
      unlistenShellSurface.then((f) => f());
      unlistenMonitors.then((f) => f());
      unlistenTray.then((f) => f());
      unlistenDockTrayHold.then((f) => f());
    };
  }, []);

  useEffect(() => {
    let pollSeq = 0;

    const poll = async () => {
      if (isDragging) return;
      const seq = ++pollSeq;
      const running = await invoke<AppInfo[]>('get_active_windows');
      // Drop out-of-order responses, an old poll must not bring back closed apps.
      if (seq !== pollSeq) return;
      // Polls mostly return what is already shown; keeping the old arrays then skips a re-render of the whole dock.
      setActiveApps((prev) => (sameJson(prev, running) ? prev : running));

      setActiveOrder((prev) => {
        const newPaths = running.map((r) => appIdentity(r.path, r.executable, r.name));
        const existingPaths = prev.filter((p) => newPaths.includes(p));
        const addedPaths = newPaths.filter((p) => !prev.includes(p));
        const next = [...existingPaths, ...addedPaths];
        return sameJson(prev, next) ? prev : next;
      });

      pruneWindowIcons(running);

      running.forEach((app) => fetchIcon(app.path, app.name, app.hwnd, app.args));
    };

    pollWindowsRef.current = poll;
    poll();
    invoke<number[]>('get_attention_windows').then(setAttentionHwnds).catch(() => {});

    const unlistenAttention = listen<number[]>('app-attention', (event) => {
      setAttentionHwnds(event.payload);
    });

    const unlistenWindowChange = listen('windows-changed', () => {
      poll();
    });

    const unlistenSettingsReset = listen('settings-reset', () => {
      localStorage.clear();
      window.location.reload();
    });

    const unlistenIconCache = listen('icon-cache-cleared', () => {
      window.location.reload();
    });

    // Safety net: even if a window event is missed, converge on the real state
    const interval = windowsPollMs === null ? undefined : setInterval(poll, windowsPollMs);

    return () => {
      clearInterval(interval);
      unlistenAttention.then((f) => f());
      unlistenWindowChange.then((f) => f());
      unlistenSettingsReset.then((f) => f());
      unlistenIconCache.then((f) => f());
    };
  }, [isDragging, windowsPollMs]);

  useEffect(() => {
    const pollTray = () =>
      invoke<string[]>('get_tray_app_names')
        .then((names) => setTrayAppNames((prev) => (sameJson(prev, names) ? prev : names)))
        .catch(() => {});
    pollTray();
    const id = setInterval(pollTray, 5000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    // Backend claims Win+1-9 while the taskbar is hidden and tells us the slot, same as clicking that icon.
    const unlisten = getCurrentWebviewWindow().listen<number>('dock-win-number', (event) => {
      const app = pinnedItemsRef.current[event.payload];
      if (app) handleAppClickRef.current(app);
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, []);

  useEffect(() => {
    // Only report true dock-window hover, not the edge-hover from Rust,
    // to avoid a feedback loop that keeps the dock open.
    invoke('set_dock_hovered', { hovered: isDockHovered }).catch(() => {});
  }, [isDockHovered]);

  useEffect(() => {
    invoke('set_dock_dragging', { dragging: isDragging }).catch(() => {});
  }, [isDragging]);

  // Clip the dock window to what it draws (see window_region.rs), so its empty parts never take clicks.
  // A menu closes on a click anywhere and a dragged icon can go anywhere, so those get the whole window,
  // as does the fly-in on startup and the toast, which has its own position.
  const sendDockRegion = useMemo(
    () =>
      createRegionSender((rects, viewport) => {
        invoke('set_window_regions', { rects, ...viewport }).catch(() => {});
      }),
    [],
  );
  updateDockRegionRef.current = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (!isReady || isDragging || hasContextMenu || popupOpen || toast) {
      sendDockRegion([fullWindow(w, h)]);
      return;
    }
    const bar = dockRef.current?.getBoundingClientRect();
    if (bar && isExpanded && !isHidden) {
      dockBarExtentRef.current.width = Math.max(dockBarExtentRef.current.width, bar.width);
      dockBarExtentRef.current.height = Math.max(dockBarExtentRef.current.height, bar.height);
    }
    const extent = dockBarExtentRef.current;
    const wanted = [
      dockBand(
        w,
        h,
        isAdaptive ? w : Math.max(extent.width, 72 * scale),
        Math.max(extent.height, 72 * scale) + gap,
        DOCK_REGION_WIDTH_PAD * scale,
        DOCK_REGION_LIFT * scale,
      ),
    ];
    // The same area the backend's hit test gives an open preview.
    if (previewData && bar) {
      const tip = document.querySelector('.preview-tooltip')?.getBoundingClientRect();
      const left = Math.floor(Math.min(bar.left - 500, tip?.left ?? bar.left));
      const right = Math.ceil(Math.max(bar.right + 500, tip?.right ?? bar.right));
      const top = Math.floor(Math.min(bar.top - 320, tip?.top ?? bar.top));
      const bottom = Math.ceil(Math.max(bar.bottom, tip?.bottom ?? bar.bottom));
      wanted.push({ x: left, y: top, width: right - left, height: bottom - top });
    }
    sendDockRegion(wanted);
  };
  // Sent after every render, but only when the region changes.
  useEffect(() => updateDockRegionRef.current());
  useEffect(() => {
    const onResize = () => updateDockRegionRef.current();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useLiveGlass({
    hostRef: dockRef,
    surface,
    scale,
    shown: isExpanded,
    fullscreen: isFullscreen,
    menus: '.fern-ctx-menu, .preview-tooltip, .add-app-popup, .dock-app-volume-hud',
  });

  // Also runs when a render error takes the whole dock down.
  useEffect(
    () => () => {
      invoke('dock_page_gone').catch(() => {});
    },
    [],
  );

  return {
    surface,
    trayOpen,
    isReady,
    isImpacted,
    isExpanded,
    isHidden,
    isAdaptive,
    gap,
    updateRectRef,
    updateDockRegionRef,
  };
}
