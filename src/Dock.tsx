import { useState, useEffect, useMemo, useRef, memo, useCallback } from 'react';
import { motion, AnimatePresence, Reorder } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import { emit } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import './Dock.css';
import './surfaces.css';
import { SurfaceShape } from './components/SurfaceShape';
import { initTheme } from './theme';
import { useT } from './i18n';
import { restingInterval } from './restingInterval';
import { useRestState } from './hooks/useRestState';
import type { AppInfo, RecycleBinStatus, DockDrive } from './dock/types';
import {
  isBrowserHost,
  profileDirectory,
  appIdentity,
  packageFamilyFromAumid,
  packageFamilyFromWindowsAppsPath,
  itemKey,
  isSameApp,
} from './dock/identity';
import type { ContextMenuState, MenuRect } from './dock/DockContextMenu';
import type { JumpSection } from './dock/jumpList';
import { buildDockItems, buildMixedItems, isAppTrayOnly, sameJson } from './dock/dockItems';
import { useDockSettings } from './dock/hooks/useDockSettings';
import { useDockIcons } from './dock/hooks/useDockIcons';
import { useAppVolumeScroll } from './dock/hooks/useAppVolumeScroll';
import { useDockPreviewAndMedia } from './dock/hooks/useDockPreviewAndMedia';
import { useDockWindowBridge } from './dock/hooks/useDockWindowBridge';
import { useDockDragAndReorder } from './dock/hooks/useDockDragAndReorder';
import { useJumpLists } from './dock/hooks/useJumpLists';
import { DOCK_SPRING, DockAppItem } from './dock/components/DockAppItem';
import { DockSystemShortcuts } from './dock/components/DockSystemShortcuts';
import { DockOverlays } from './dock/components/DockOverlays';

export {
  isBrowserHost,
  profileDirectory,
  appIdentity,
  packageFamilyFromAumid,
  packageFamilyFromWindowsAppsPath,
  isSameApp,
};

const tourDockAction = () => {
  emit('tour-dock-action').catch(() => {});
};

const Dock = memo(function Dock() {
  const rest = useRestState();
  const rectPollMs = restingInterval(500, rest);
  const windowsPollMs = restingInterval(10000, rest);
  const t = useT();
  useEffect(() => {
    return initTheme({ backdrop: true });
  }, []);

  const [pinnedApps, setPinnedApps] = useState<AppInfo[]>([]);
  const [trayAppNames, setTrayAppNames] = useState<string[]>([]);
  const [activeApps, setActiveApps] = useState<AppInfo[]>([]);
  const [renameApp, setRenameApp] = useState<AppInfo | null>(null);
  const [attentionHwnds, setAttentionHwnds] = useState<number[]>([]);
  const [nativeMenuOpen, setNativeMenuOpen] = useState(false);
  const isPickingProgramRef = useRef(false);
  const [mixedOrder, setMixedOrder] = useState<string[]>([]);
  const [isDockHovered, setIsDockHovered] = useState(false);
  const [showAddPopup, setShowAddPopup] = useState(false);
  const popupOpen = showAddPopup || !!renameApp;
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const contextMenuOpenRef = useRef(false);
  contextMenuOpenRef.current = !!contextMenu;
  const [jumpList, setJumpList] = useState<JumpSection[]>([]);
  // The menu that is open or about to, 0 for none.
  const menuTicketRef = useRef(0);
  const lastTicketRef = useRef(0);
  const [recycleStatus, setRecycleStatus] = useState<RecycleBinStatus | null>(null);
  const [driveDetails, setDriveDetails] = useState<Record<string, DockDrive>>({});
  const [activeOrder, setActiveOrder] = useState<string[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [hoveredApp, setHoveredApp] = useState<string | null>(null);
  const [clickedShortcut, setClickedShortcut] = useState<string | null>(null);
  const [pressedApp, setPressedApp] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<any>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const [popupBottom, setPopupBottom] = useState(56);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const pinnedItemsRef = useRef<AppInfo[]>([]);
  const handleAppClickRef = useRef<(app: AppInfo) => void>(() => {});
  const pollWindowsRef = useRef<() => void>(() => {});
  const splitProfilesHandlerRef = useRef<() => void>(() => {});
  const dismissPreviewRef = useRef<() => void>(() => {});

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(msg);
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
  }, []);

  const {
    dockMode,
    dockPreviewEnabled,
    previewDelay,
    dockSearchEnabled,
    dockCalendarEnabled,
    dockTray,
    dockTaskView,
    dockShowDesktop,
    dockRecycle,
    dockDrives,
    dockIconOnly,
    hiddenApps,
    dockNames,
    dockAppVolumeScroll,
    dockAdaptive,
    floatGap,
    dockAttentionEnabled,
    dockHideDelay,
    startIcon,
    dockMixedReorder,
    windowIndicator,
    showEndTask,
    nativeMenuEnabled,
    menuItems,
    startMenuItems,
    showTasks,
    showRecent,
    scale,
    refreshDockMode,
    loadInitialSettings,
    handleHideApp,
    displayName,
    saveName,
    handleChangeDockMode,
  } = useDockSettings({
    t,
    onSplitProfilesChanged: () => splitProfilesHandlerRef.current(),
    onRenameClosed: () => setRenameApp(null),
  });
  const jumpLists = useJumpLists({ showTasks, showRecent });

  const {
    customIcons,
    setCustomIcons,
    iconPickerTargetRef,
    fetchIcon,
    pruneWindowIcons,
    invalidateBrowserHostIcons,
    handleClearIconCache,
    handleIconFileSelect,
    handleRemoveCustomIcon,
    renderAppIcon,
  } = useDockIcons({ t, displayName, showToast });

  splitProfilesHandlerRef.current = () => {
    invalidateBrowserHostIcons(pinnedApps);
    pollWindowsRef.current();
  };

  const handleDismissPreviewStable = useCallback(() => {
    dismissPreviewRef.current();
  }, []);

  const { volumeHuds, activeVolumeKey, handleAppWheel } = useAppVolumeScroll({
    enabled: dockAppVolumeScroll,
    onDismissPreview: handleDismissPreviewStable,
  });

  const dockItems = useMemo(
    () => buildDockItems(pinnedApps, activeApps, activeOrder, hiddenApps),
    [pinnedApps, activeApps, activeOrder, hiddenApps],
  );
  const dockItemsRef = useRef(dockItems);
  dockItemsRef.current = dockItems;

  const {
    previewData,
    isPreviewHoveredRef,
    dismissPreview,
    handleClosePreview,
    handleSelectPreview,
    renderPreviewMedia,
  } = useDockPreviewAndMedia({
    t,
    dockPreviewEnabled,
    previewDelay,
    hoveredApp,
    setHoveredApp,
    setPressedApp,
    isDragging,
    hasContextMenu: !!contextMenu,
    activeVolumeKey,
    dockItemsRef,
    showToast,
  });
  dismissPreviewRef.current = dismissPreview;

  const {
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
  } = useDockWindowBridge({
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
    hasContextMenu: !!contextMenu,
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
  });

  const {
    dragHoveringApp,
    clearDragHover,
    handleReorder,
    handleDragEnd,
    handleUnpinnedReorder,
    handleUnpinnedDragEnd,
    handleMixedReorder,
    handleMixedDragEnd,
    handleAppDragOver,
    handleAppDragLeave,
    handleAppDrop,
  } = useDockDragAndReorder({
    pinnedApps,
    setPinnedApps,
    setActiveOrder,
    setMixedOrder,
    isDragging,
    setIsDragging,
    setPressedApp,
  });

  const refreshRecycleStatus = useCallback(() => {
    if (!dockRecycle) return;
    invoke<RecycleBinStatus>('get_recycle_bin_status')
      .then(setRecycleStatus)
      .catch(() => {});
  }, [dockRecycle]);

  const refreshDriveDetails = useCallback(() => {
    invoke<DockDrive[]>('get_drives')
      .then((drives) => {
        const map: Record<string, DockDrive> = {};
        drives.forEach((d) => {
          map[d.letter] = d;
        });
        setDriveDetails(map);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (dockRecycle) {
      refreshRecycleStatus();
      const interval = setInterval(refreshRecycleStatus, 8000);
      return () => clearInterval(interval);
    }
  }, [dockRecycle, refreshRecycleStatus]);

  useEffect(() => {
    refreshDriveDetails();
  }, [refreshDriveDetails]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Measure the dock pill when the popup opens. The card tucks ~14px behind it,
  // so the seam stays fused even if the measurement is slightly off.
  useEffect(() => {
    if (popupOpen) {
      const h = dockRef.current?.getBoundingClientRect().height ?? 0;
      if (h > 0) setPopupBottom(h / (scale || 1) + 12);
    }
  }, [popupOpen, scale]);

  const floating = gap > 0;
  // Nearly full width, 24px margin per side. Width is pre-scale, so (viewport - 48*scale) / scale.
  const adaptiveWidth = (viewportWidth - 48 * scale) / scale;

  const isTrayOnly = (app: AppInfo) => isAppTrayOnly(app, trayAppNames);

  const handleAppClick = async (app: AppInfo) => {
    tourDockAction();
    dismissPreview();
    invoke('clear_live_thumbnails').catch(() => {});
    try {
      if (app.path === 'start') {
        await invoke('open_app', { appName: 'start' });
      } else if (app.all_hwnds && app.all_hwnds.length > 1) {
        // Several windows: bring the most recent forward, then cycle.
        await invoke('focus_app_windows', { hwnds: app.all_hwnds.map(([hwnd]) => hwnd) });
      } else if (app.hwnd) {
        await invoke('focus_window', { hwnd: app.hwnd });
      } else if (isTrayOnly(app)) {
        const triggered = await invoke<boolean>('trigger_tray_app', {
          name: app.name,
          contextMenu: false,
        });
        if (!triggered) {
          await invoke('open_app', { appName: app.path, args: app.args ?? null });
        }
      } else {
        await invoke('open_app', { appName: app.path, args: app.args ?? null });
      }
    } catch (e) {
      console.error(`Failed to interact with ${app.name}:`, e);
    }
  };

  const handleNewInstance = async (app: AppInfo) => {
    if (!app || app.path === 'start') return;
    try {
      await invoke('launch_new_instance', {
        appPath: app.path,
        appName: app.name,
        args: app.args ?? null,
      });
    } catch (e) {
      console.error(`Failed to launch a new instance of ${app.name}:`, e);
    }
  };

  const handleRunAsAdmin = async (app: AppInfo) => {
    if (!app || app.path === 'start') return;
    try {
      await invoke('launch_as_admin', {
        appPath: app.path,
        appName: app.name,
        args: app.args ?? null,
      });
    } catch (e) {
      console.error(`Failed to launch ${app.name} as admin:`, e);
    }
  };

  const handleOpenFileLocation = async (app: AppInfo) => {
    if (!app || app.path === 'start') return;
    try {
      await invoke('open_file_location', { appPath: app.path, hwnd: app.hwnd ?? null });
    } catch (e) {
      console.error(`Failed to open file location for ${app.name}:`, e);
    }
  };

  // Middle-click opens a new instance like the taskbar. The mousedown preventDefault
  // stops the autoscroll cursor.
  const handleMiddleClick = (e: React.MouseEvent, app: AppInfo) => {
    if (e.button !== 1) return;
    e.preventDefault();
    e.stopPropagation();
    tourDockAction();
    handleNewInstance(app);
  };

  /** For a popup or a native menu that takes over from the menu, the backend still counts one as open. */
  const leaveMenu = () => {
    menuTicketRef.current = 0;
    setContextMenu(null);
  };

  const closeMenu = useCallback(() => {
    leaveMenu();
    invoke('set_menu_open', { open: false, rect: null }).catch(() => {});
  }, []);

  const togglePin = async (app: AppInfo) => {
    let newPinned;
    if (app.is_pinned) {
      newPinned = pinnedApps.filter((a) => itemKey(a) !== itemKey(app));
    } else {
      // Same app pinned under another entry shape (running window vs shortcut) must not duplicate.
      if (pinnedApps.some((a) => isSameApp(a, app))) return;
      newPinned = [...pinnedApps, { ...app, is_pinned: true, is_running: false, hwnd: undefined }];
      fetchIcon(app.path, app.name, undefined, app.args);
    }
    setPinnedApps(newPinned);
    await invoke('save_pinned_apps', { apps: newPinned });
    closeMenu();
  };

  const openNativeAppMenu = async (app: AppInfo, anchor?: { x: number; y: number }) => {
    // Dismiss the HTML menu without sending set_menu_open(false) so MENU_IS_OPEN
    // stays continuously true while the native Windows menu initializes and displays.
    leaveMenu();
    setNativeMenuOpen(true);
    try {
      await invoke<boolean>('show_native_app_menu', {
        path: app.path,
        hwnd: app.hwnd ?? null,
        anchorX: anchor?.x ?? null,
        anchorY: anchor?.y ?? null,
      });
    } catch (err) {
      console.error('Failed to open native Windows menu:', err);
    } finally {
      setNativeMenuOpen(false);
    }
  };

  const openMenu = async (menu: ContextMenuState) => {
    const ticket = ++lastTicketRef.current;
    menuTicketRef.current = ticket;
    // Mark the dock interactive before React renders the menu so mouse-hit polling
    // cannot flip the window click-through while the menu is opening (#169).
    invoke('set_menu_open', { open: true, rect: null }).catch(() => {});
    const list = await jumpLists.open(menu.app, (late) => {
      if (menuTicketRef.current === ticket) setJumpList((prev) => (sameJson(prev, late) ? prev : late));
    });
    if (menuTicketRef.current !== ticket) return;
    setJumpList(list);
    setContextMenu(menu);
  };

  const handleContextMenu = (e: React.MouseEvent, app: AppInfo | null) => {
    e.stopPropagation();
    e.preventDefault();
    tourDockAction();
    dismissPreview();
    setHoveredApp(null);
    const dockRect = dockRef.current?.getBoundingClientRect();
    const target = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const anchorX = app ? target.left + target.width / 2 : e.clientX;
    const anchorY = dockRect ? dockRect.top : e.clientY;
    if (nativeMenuEnabled && e.shiftKey && app && app.path !== 'start' && app.path !== 'fern-calendar') {
      void openNativeAppMenu(app, { x: anchorX, y: anchorY - 8 });
      return;
    }
    void openMenu({ x: anchorX, y: anchorY, app });
  };

  const handleDriveContextMenu = (e: React.MouseEvent, letter: string) => {
    e.stopPropagation();
    e.preventDefault();
    dismissPreview();
    setHoveredApp(null);
    refreshDriveDetails();
    const target = e.currentTarget.getBoundingClientRect();
    void openMenu({
      x: target.left + target.width / 2,
      y: dockRef.current?.getBoundingClientRect().top ?? e.clientY,
      app: null,
      extraKind: 'drive',
      driveLetter: letter,
      isRemovable: driveDetails[letter]?.removable ?? false,
    });
  };

  const handleRecycleContextMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    dismissPreview();
    setHoveredApp(null);
    refreshRecycleStatus();
    const target = e.currentTarget.getBoundingClientRect();
    void openMenu({
      x: target.left + target.width / 2,
      y: dockRef.current?.getBoundingClientRect().top ?? e.clientY,
      app: null,
      extraKind: 'recycle',
    });
  };

  const handleMenuRectChange = useCallback((rect: MenuRect | null) => {
    if (!contextMenuOpenRef.current) return;
    invoke('set_menu_open', { open: true, rect }).catch(() => {});
  }, []);

  const openAddPopup = () => {
    // Keep MENU_IS_OPEN continuously active while transitioning from context menu to AddAppPopup.
    leaveMenu();
    setShowAddPopup(true);
  };

  const closePopup = () => {
    setShowAddPopup(false);
    setRenameApp(null);
    invoke('set_menu_open', { open: false, rect: null }).catch(() => {});
  };

  useEffect(() => {
    if (contextMenu) return;

    const syncPopupRect = () => {
      if (popupOpen && popupRef.current) {
        const r = popupRef.current.getBoundingClientRect();
        invoke('set_menu_open', {
          open: true,
          rect: {
            x: Math.round(r.x),
            y: Math.round(r.y),
            width: Math.round(r.width),
            height: Math.round(r.height),
          },
        }).catch(() => {});
      } else {
        invoke('set_menu_open', { open: false, rect: null }).catch(() => {});
      }
    };

    syncPopupRect();

    if (popupOpen && popupRef.current) {
      const observer = new ResizeObserver(syncPopupRect);
      observer.observe(popupRef.current);
      return () => observer.disconnect();
    }
  }, [contextMenu, showAddPopup, renameApp, scale, popupBottom]);

  useEffect(() => {
    const handleBlur = () => {
      if (isPickingProgramRef.current) return;
      closeMenu();
      closePopup();
    };
    window.addEventListener('blur', handleBlur);
    return () => window.removeEventListener('blur', handleBlur);
  }, []);

  // The backend reports presses that don't reach this window and the user going to another app; a press in this window
  // beside the menu, on another icon too, is seen here.
  useEffect(() => {
    const dismiss = () => {
      if (menuTicketRef.current) closeMenu();
    };
    const onMouseDown = (e: MouseEvent) => {
      if (!(e.target as Element).closest?.('.fern-ctx-menu')) dismiss();
    };
    window.addEventListener('mousedown', onMouseDown, true);
    const unlisten = getCurrentWebviewWindow().listen('dock-menu-dismiss', dismiss);
    return () => {
      window.removeEventListener('mousedown', onMouseDown, true);
      unlisten.then((f) => f());
    };
  }, []);

  const startItem = useMemo(() => dockItems.find((i) => i.path === 'start') as AppInfo, [dockItems]);
  const pinnedItems = useMemo(
    () => dockItems.filter((i) => i.path !== 'start' && i.is_pinned),
    [dockItems],
  );
  const unpinnedItems = useMemo(() => dockItems.filter((i) => !i.is_pinned), [dockItems]);

  // Latest state for the Win+Number listener, which subscribes only once.
  useEffect(() => {
    pinnedItemsRef.current = pinnedItems;
    handleAppClickRef.current = handleAppClick;
  });

  const combinableItems = useMemo(() => dockItems.filter((i) => i.path !== 'start'), [dockItems]);
  const mixedItems = useMemo(
    () => buildMixedItems(combinableItems, dockMixedReorder, mixedOrder),
    [combinableItems, dockMixedReorder, mixedOrder],
  );

  const renderDockAppItem = (app: AppInfo, onDragEnd: () => void) => {
    const key = itemKey(app);
    return (
      <DockAppItem
        key={key}
        app={app}
        isDragging={isDragging}
        hoveredApp={hoveredApp}
        pressedApp={pressedApp}
        dragHoveringApp={dragHoveringApp}
        hasContextMenu={!!contextMenu}
        dockPreviewEnabled={dockPreviewEnabled}
        dockAttentionEnabled={dockAttentionEnabled}
        attentionHwnds={attentionHwnds}
        windowIndicator={windowIndicator}
        scale={scale}
        activeVolumeKey={activeVolumeKey}
        volumeHud={volumeHuds[key]}
        previewData={previewData}
        isPreviewHoveredRef={isPreviewHoveredRef}
        isTrayOnly={isTrayOnly(app)}
        displayName={displayName(app)}
        renderAppIcon={renderAppIcon}
        renderPreviewMedia={renderPreviewMedia}
        onDragStart={() => {
          setIsDragging(true);
          setHoveredApp(null);
          setPressedApp(null);
        }}
        onDragEnd={onDragEnd}
        onDragOver={handleAppDragOver}
        onDragLeave={handleAppDragLeave}
        onDrop={handleAppDrop}
        onSecondaryDown={jumpLists.prepare}
        onContextMenu={handleContextMenu}
        onAuxClick={handleMiddleClick}
        onWheel={handleAppWheel}
        onClick={handleAppClick}
        onHoverChange={setHoveredApp}
        onPressChange={setPressedApp}
        onClosePreview={handleClosePreview}
        onSelectPreview={handleSelectPreview}
      />
    );
  };

  return (
    <div
      className={`dock-container ${isDragging ? 'dragging' : ''}`}
      onClick={() => {
        closeMenu();
        if (popupOpen && !isPickingProgramRef.current) closePopup();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDockHovered) setIsDockHovered(true);
      }}
      onDrop={(e) => {
        e.preventDefault();
      }}
    >
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'flex-end',
        }}
      >
        <motion.div
          ref={dockRef}
          layout
          onLayoutAnimationComplete={() => {
            updateRectRef.current();
            updateDockRegionRef.current();
          }}
          className={`dock ${isExpanded ? 'dock-expanded' : ''} ${isImpacted || isExpanded ? 'dock-impacted' : ''} ${dockIconOnly ? 'dock-icon-only' : ''} ${isAdaptive ? 'dock-adaptive' : ''} ${floating ? 'dock-floating' : ''} ${isHidden ? 'dock-hidden' : ''}`}
          onMouseEnter={() => setIsDockHovered(true)}
          // The backend may have ended the hover without the DOM knowing, then no new mouseenter comes.
          onMouseMove={() => {
            if (!isDockHovered) setIsDockHovered(true);
          }}
          onMouseLeave={() => {
            setIsDockHovered(false);
            setHoveredApp(null);
            setPressedApp(null);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            if (!isDockHovered) setIsDockHovered(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              clearDragHover();
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
          }}
          initial={{
            y: -800,
            opacity: 1,
            width: 34,
            height: 34,
            borderTopLeftRadius: 17,
            borderTopRightRadius: 17,
            borderBottomLeftRadius: 17,
            borderBottomRightRadius: 17,
          }}
          animate={{
            y: !isReady ? -800 : isHidden ? 100 + gap : 0,
            width: isExpanded ? (isAdaptive ? adaptiveWidth : 'auto') : 34,
            height: isExpanded ? 'auto' : 34,
            borderTopLeftRadius: isImpacted || isExpanded ? 18 : 17,
            borderTopRightRadius: isImpacted || isExpanded ? 18 : 17,
            borderBottomLeftRadius:
              (isImpacted || isExpanded) && !isHidden ? (floating ? 18 : 0) : 17,
            borderBottomRightRadius:
              (isImpacted || isExpanded) && !isHidden ? (floating ? 18 : 0) : 17,
            opacity: 1,
            scale: scale,
          }}
          transition={{
            y: { type: 'spring', stiffness: 400, damping: 35, mass: 0.8 },
            width: { type: 'spring', stiffness: 350, damping: 30 },
            height: { type: 'spring', stiffness: 350, damping: 30 },
            layout: isDragging ? { duration: 0 } : DOCK_SPRING,
            borderTopLeftRadius: { type: 'spring', stiffness: 500, damping: 30 },
            borderTopRightRadius: { type: 'spring', stiffness: 500, damping: 30 },
            borderBottomLeftRadius: { type: 'spring', stiffness: 500, damping: 30 },
            borderBottomRightRadius: { type: 'spring', stiffness: 500, damping: 30 },
            opacity: { type: 'tween', duration: 0.2 },
            scale: { duration: 0 },
          }}
          style={{ originX: 0.5, originY: 1, minWidth: 34, marginBottom: gap }}
          onContextMenu={(e) => handleContextMenu(e, null)}
        >
          <SurfaceShape
            edge="bottom"
            flare={surface.flare}
            radius={surface.radius}
            edgeRadius={surface.edgeRadius}
          />
          <AnimatePresence>
            {isExpanded && (
              <motion.div
                key="dock-content"
                layout
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={isDragging ? { duration: 0 } : DOCK_SPRING}
                className="dock-reorder-container"
              >
                <DockSystemShortcuts
                  t={t}
                  startItem={startItem}
                  startIcon={startIcon}
                  dockSearchEnabled={dockSearchEnabled}
                  dockCalendarEnabled={dockCalendarEnabled}
                  dockTray={dockTray}
                  dockTaskView={dockTaskView}
                  dockDrives={dockDrives}
                  dockRecycle={dockRecycle}
                  dockPreviewEnabled={dockPreviewEnabled}
                  hasContextMenu={!!contextMenu}
                  isDragging={isDragging}
                  hoveredApp={hoveredApp}
                  pressedApp={pressedApp}
                  clickedShortcut={clickedShortcut}
                  trayOpen={trayOpen}
                  recycleStatus={recycleStatus}
                  onHoverChange={setHoveredApp}
                  onPressChange={setPressedApp}
                  onClickedShortcutChange={setClickedShortcut}
                  onAppClick={handleAppClick}
                  onStartContextMenu={handleContextMenu}
                  onDriveContextMenu={handleDriveContextMenu}
                  onRecycleContextMenu={handleRecycleContextMenu}
                  onRefreshRecycleStatus={refreshRecycleStatus}
                />

                {!dockMixedReorder ? (
                  <>
                    {pinnedItems.length > 0 && (
                      <Reorder.Group
                        as="div"
                        axis="x"
                        layout
                        values={pinnedItems.map(itemKey)}
                        onReorder={handleReorder}
                        className="dock-reorder-group"
                      >
                        {pinnedItems.map((app) => renderDockAppItem(app, handleDragEnd))}
                      </Reorder.Group>
                    )}

                    {pinnedItems.length > 0 && unpinnedItems.length > 0 && (
                      <motion.div
                        layout="position"
                        transition={isDragging ? { duration: 0 } : DOCK_SPRING}
                        className="dock-group-divider"
                      />
                    )}

                    {unpinnedItems.length > 0 && (
                      <Reorder.Group
                        as="div"
                        axis="x"
                        layout
                        values={unpinnedItems.map(itemKey)}
                        onReorder={handleUnpinnedReorder}
                        className="dock-reorder-group"
                      >
                        {unpinnedItems.map((app) => renderDockAppItem(app, handleUnpinnedDragEnd))}
                      </Reorder.Group>
                    )}
                  </>
                ) : (
                  mixedItems.length > 0 && (
                    <Reorder.Group
                      as="div"
                      axis="x"
                      layout
                      values={mixedItems.map(itemKey)}
                      onReorder={handleMixedReorder}
                      className="dock-reorder-group"
                    >
                      {mixedItems.map((app) =>
                        renderDockAppItem(app, () => handleMixedDragEnd(app)),
                      )}
                    </Reorder.Group>
                  )
                )}

                {dockShowDesktop && (
                  <div
                    className="dock-show-desktop"
                    title={t('dockmenu.showDesktop')}
                    onClick={(e) => {
                      e.stopPropagation();
                      invoke('show_desktop').catch(() => {});
                    }}
                  />
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </div>

      <DockOverlays
        contextMenu={contextMenu}
        scale={scale}
        dockMode={dockMode}
        menuItems={menuItems}
        startMenuItems={startMenuItems}
        jumpList={jumpList}
        showEndTask={showEndTask}
        nativeMenuEnabled={nativeMenuEnabled}
        customIcons={customIcons}
        recycleStatus={recycleStatus}
        renameApp={renameApp}
        showAddPopup={showAddPopup}
        dockNames={dockNames}
        popupBottom={popupBottom}
        popupRef={popupRef}
        activeApps={activeApps}
        pinnedApps={pinnedApps}
        isPickingProgramRef={isPickingProgramRef}
        iconPickerTargetRef={iconPickerTargetRef}
        toast={toast}
        isTrayOnly={isTrayOnly}
        displayName={displayName}
        renderAppIcon={renderAppIcon}
        onCloseMenu={closeMenu}
        onMenuRectChange={handleMenuRectChange}
        onOpenApp={(app) => {
          void handleAppClick(app);
        }}
        onNewInstance={(app) => {
          void handleNewInstance(app);
        }}
        onRunAsAdmin={(app) => {
          void handleRunAsAdmin(app);
        }}
        onOpenFileLocation={(app) => {
          void handleOpenFileLocation(app);
        }}
        onTogglePin={(app) => {
          void togglePin(app);
        }}
        onHideApp={(app) => {
          handleHideApp(app);
        }}
        onStartRenameApp={(app) => {
          leaveMenu();
          setRenameApp(app);
        }}
        onResetIcon={(app) => {
          handleRemoveCustomIcon(app);
        }}
        onOpenNativeMenu={(app, anchor) => {
          void openNativeAppMenu(app, anchor);
        }}
        onOpenAddPopup={openAddPopup}
        onChangeDockMode={handleChangeDockMode}
        onClearIconCache={() => handleClearIconCache(pinnedApps)}
        onRefreshRecycleStatus={refreshRecycleStatus}
        onRefreshDriveDetails={refreshDriveDetails}
        onIconFileSelect={handleIconFileSelect}
        onSaveName={saveName}
        onCloseRename={() => {
          setRenameApp(null);
          invoke('set_menu_open', { open: false, rect: null }).catch(() => {});
        }}
        onClosePopup={closePopup}
      />
    </div>
  );
});

export default Dock;
