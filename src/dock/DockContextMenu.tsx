import type React from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  Activity,
  AppWindow,
  Calendar,
  ChevronRight,
  CirclePlus,
  ExternalLink,
  EyeOff,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Layers,
  OctagonX,
  Pencil,
  Pin,
  PinOff,
  Power,
  RefreshCw,
  RotateCcw,
  Settings,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useT } from '../i18n';
import type { AppInfo } from './types';
import {
  canOpenFileLocation,
  canOpenNewInstance,
  canRunAsAdmin,
  computeMenuPosition,
  shouldFlipSubmenuLeft,
} from './contextMenuHelpers';

export interface ContextMenuState {
  x: number;
  y: number;
  app: AppInfo | null;
  extraKind?: 'recycle' | 'drive';
  driveLetter?: string;
  isRemovable?: boolean;
}

export interface MenuRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DockContextMenuProps {
  contextMenu: ContextMenuState;
  scale: number;
  dockMode: string;
  menuItems: string[];
  showEndTask: boolean;
  nativeMenuEnabled: boolean;
  hasCustomIcon: boolean;
  isTrayOnlyApp: boolean;
  appDisplayName: string;
  appIcon?: React.ReactNode;
  recycleIsEmpty: boolean;
  onClose: () => void;
  onMenuRectChange: (rect: MenuRect | null) => void;
  onOpenApp: (app: AppInfo) => void;
  onNewInstance: (app: AppInfo) => void;
  onRunAsAdmin: (app: AppInfo) => void;
  onOpenFileLocation: (app: AppInfo) => void;
  onTogglePin: (app: AppInfo) => void;
  onHideApp: (app: AppInfo) => void;
  onRenameApp: (app: AppInfo) => void;
  onChangeIcon: (app: AppInfo) => void;
  onResetIcon: (app: AppInfo) => void;
  onOpenNativeMenu: (app: AppInfo, anchor: { x: number; y: number }) => void;
  onOpenTrayMenu: (app: AppInfo) => void;
  onCloseWindow: (app: AppInfo) => void;
  onEndTask: (app: AppInfo) => void;
  onOpenAddPopup: () => void;
  onChangeDockMode: (mode: 'fixed' | 'smart' | 'peek') => void;
  onOpenCalendar: () => void;
  onOpenSettings: () => void;
  onOpenTaskManager: () => void;
  onRestartFern: () => void;
  onClearIconCache: () => void;
  onQuitFern: () => void;
  onOpenRecycle: () => void;
  onEmptyRecycle: () => void;
  onOpenDrive: (letter: string) => void;
  onEjectDrive: (letter: string) => void;
}

type SubmenuId = 'customize' | 'fern';

const ICON_PROPS = { size: 15, strokeWidth: 1.8, 'aria-hidden': true as const, className: 'fern-ctx-ico' };

export function DockContextMenu({
  contextMenu,
  scale,
  dockMode,
  menuItems,
  showEndTask,
  nativeMenuEnabled,
  hasCustomIcon,
  isTrayOnlyApp,
  appDisplayName,
  appIcon,
  recycleIsEmpty,
  onClose,
  onMenuRectChange,
  onOpenApp,
  onNewInstance,
  onRunAsAdmin,
  onOpenFileLocation,
  onTogglePin,
  onHideApp,
  onRenameApp,
  onChangeIcon,
  onResetIcon,
  onOpenNativeMenu,
  onOpenTrayMenu,
  onCloseWindow,
  onEndTask,
  onOpenAddPopup,
  onChangeDockMode,
  onOpenCalendar,
  onOpenSettings,
  onOpenTaskManager,
  onRestartFern,
  onClearIconCache,
  onQuitFern,
  onOpenRecycle,
  onEmptyRecycle,
  onOpenDrive,
  onEjectDrive,
}: DockContextMenuProps) {
  const t = useT();
  const reducedMotion = useReducedMotion();
  const menuRef = useRef<HTMLDivElement>(null);
  const openSubTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeSubTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSentRectRef = useRef<MenuRect | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [activeSubmenu, setActiveSubmenu] = useState<SubmenuId | null>(null);
  const [flipSubmenuLeft, setFlipSubmenuLeft] = useState(false);

  const clearSubTimers = () => {
    if (openSubTimerRef.current) {
      clearTimeout(openSubTimerRef.current);
      openSubTimerRef.current = null;
    }
    if (closeSubTimerRef.current) {
      clearTimeout(closeSubTimerRef.current);
      closeSubTimerRef.current = null;
    }
  };

  useEffect(() => {
    setActiveSubmenu(null);
    lastSentRectRef.current = null;
    clearSubTimers();
  }, [contextMenu]);

  useEffect(() => () => clearSubTimers(), []);

  const openSubmenuNow = (id: SubmenuId) => {
    clearSubTimers();
    setActiveSubmenu((prev) => (prev === id ? prev : id));
  };

  const scheduleOpenSubmenu = (id: SubmenuId) => {
    if (closeSubTimerRef.current) {
      clearTimeout(closeSubTimerRef.current);
      closeSubTimerRef.current = null;
    }
    if (activeSubmenu === id) return;
    if (openSubTimerRef.current) clearTimeout(openSubTimerRef.current);
    openSubTimerRef.current = setTimeout(() => {
      openSubTimerRef.current = null;
      setActiveSubmenu(id);
    }, 95);
  };

  const closeSubmenuNow = () => {
    clearSubTimers();
    setActiveSubmenu(null);
  };

  const scheduleCloseSubmenu = () => {
    if (openSubTimerRef.current) {
      clearTimeout(openSubTimerRef.current);
      openSubTimerRef.current = null;
    }
    if (closeSubTimerRef.current) clearTimeout(closeSubTimerRef.current);
    closeSubTimerRef.current = setTimeout(() => {
      closeSubTimerRef.current = null;
      setActiveSubmenu(null);
    }, 170);
  };

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setSize((prev) =>
        Math.abs(prev.width - rect.width) > 0.5 || Math.abs(prev.height - rect.height) > 0.5
          ? { width: rect.width, height: rect.height }
          : prev
      );
      const subWidth = 224 * scale;
      const shouldFlip = shouldFlipSubmenuLeft({
        menuRight: rect.right,
        submenuWidth: subWidth,
        viewportWidth: window.innerWidth,
      });
      setFlipSubmenuLeft((prev) => (prev === shouldFlip ? prev : shouldFlip));
    }
  }, [contextMenu, scale, activeSubmenu, menuItems, dockMode, hasCustomIcon]);

  useEffect(() => {
    const syncRect = () => {
      const el = menuRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;

      const subEl = activeSubmenu ? el.querySelector<HTMLElement>('.fern-ctx-submenu.open') : null;
      const sr = subEl?.getBoundingClientRect();
      let nextRect: MenuRect;
      if (sr && sr.width > 0 && sr.height > 0) {
        const left = Math.min(r.left, sr.left);
        const top = Math.min(r.top, sr.top);
        const right = Math.max(r.right, sr.right);
        const bottom = Math.max(r.bottom, sr.bottom);
        nextRect = {
          x: Math.round(left),
          y: Math.round(top),
          width: Math.round(right - left),
          height: Math.round(bottom - top),
        };
      } else {
        nextRect = {
          x: Math.round(r.x),
          y: Math.round(r.y),
          width: Math.round(r.width),
          height: Math.round(r.height),
        };
      }

      const prev = lastSentRectRef.current;
      if (
        prev &&
        prev.x === nextRect.x &&
        prev.y === nextRect.y &&
        prev.width === nextRect.width &&
        prev.height === nextRect.height
      ) {
        return;
      }
      lastSentRectRef.current = nextRect;
      onMenuRectChange(nextRect);
    };

    syncRect();
    const raf = requestAnimationFrame(syncRect);
    const el = menuRef.current;
    const observer = el ? new ResizeObserver(syncRect) : null;
    if (el && observer) observer.observe(el);

    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
    };
  }, [contextMenu, size, activeSubmenu, flipSubmenuLeft, scale, onMenuRectChange]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const menuEl = menuRef.current;
      if (!menuEl) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (activeSubmenu) {
          closeSubmenuNow();
        } else {
          onClose();
        }
        return;
      }

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const container =
          activeSubmenu
            ? menuEl.querySelector<HTMLElement>('.fern-ctx-submenu.open') ?? menuEl
            : menuEl;
        const items = Array.from(
          container.querySelectorAll<HTMLElement>(':scope > .fern-ctx-item:not(.disabled)')
        );
        if (items.length === 0) return;
        const currentIdx = items.indexOf(document.activeElement as HTMLElement);
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        const nextIdx =
          currentIdx === -1
            ? delta > 0
              ? 0
              : items.length - 1
            : (currentIdx + delta + items.length) % items.length;
        items[nextIdx]?.focus();
        return;
      }

      const openKey = flipSubmenuLeft ? 'ArrowLeft' : 'ArrowRight';
      const closeKey = flipSubmenuLeft ? 'ArrowRight' : 'ArrowLeft';

      if (e.key === openKey) {
        const focused = document.activeElement as HTMLElement | null;
        const subId = focused?.dataset.submenuId as SubmenuId | undefined;
        if (subId) {
          e.preventDefault();
          openSubmenuNow(subId);
          requestAnimationFrame(() => {
            const first = menuEl.querySelector<HTMLElement>(
              '.fern-ctx-submenu.open > .fern-ctx-item:not(.disabled)'
            );
            first?.focus();
          });
        }
        return;
      }

      if (e.key === closeKey && activeSubmenu) {
        e.preventDefault();
        const trigger = menuEl.querySelector<HTMLElement>(
          `[data-submenu-id="${activeSubmenu}"]`
        );
        closeSubmenuNow();
        trigger?.focus();
        return;
      }

      if (e.key === 'Enter' || e.key === ' ') {
        const focused = document.activeElement as HTMLElement | null;
        if (focused && menuEl.contains(focused) && focused.classList.contains('fern-ctx-item')) {
          e.preventDefault();
          focused.click();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [activeSubmenu, flipSubmenuLeft, onClose]);

  const estimatedWidth = (size.width || 228 * scale);
  const estimatedHeight = (size.height || (contextMenu.app ? 280 : 260) * scale);
  const { left, top } = computeMenuPosition({
    anchorX: contextMenu.x,
    anchorY: contextMenu.y,
    menuWidth: estimatedWidth,
    menuHeight: estimatedHeight,
    viewportWidth: window.innerWidth,
  });

  const renderDockModeBlock = () => {
    if (!menuItems.includes('dockmode')) return null;
    const modes: Array<{ id: 'fixed' | 'smart' | 'peek'; label: string }> = [
      { id: 'fixed', label: t('common.fixed') },
      { id: 'smart', label: t('common.smart') },
      { id: 'peek', label: t('common.peek') },
    ];
    return (
      <div className="fern-ctx-mode-block" role="group" aria-label={t('cc.dockMode')}>
        <div className="fern-ctx-mode-label">{t('cc.dockMode')}</div>
        <div className="fern-ctx-mode-seg">
          {modes.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`fern-ctx-mode-btn${dockMode === m.id ? ' selected' : ''}`}
              aria-pressed={dockMode === m.id}
              onClick={(e) => {
                e.stopPropagation();
                onChangeDockMode(m.id);
              }}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
    );
  };

  const renderFernItems = () => {
    const showCalendar = menuItems.includes('calendar');
    const showSettings = menuItems.includes('settings');
    const showTaskmgr = menuItems.includes('taskmgr');
    const showRestart = menuItems.includes('restart');
    const showClearIcons = menuItems.includes('clearicons');
    const showQuit = menuItems.includes('quit');

    const hasNavGroup = showCalendar || showSettings || showTaskmgr;
    const hasMaintGroup = showRestart || showClearIcons;

    return (
      <>
        <button
          type="button"
          className="fern-ctx-item"
          onClick={onOpenAddPopup}
        >
          <CirclePlus {...ICON_PROPS} />
          <span className="fern-ctx-label">{t('dockmenu.addApp')}</span>
        </button>

        {renderDockModeBlock()}

        {hasNavGroup && (
          <>
            <div className="fern-ctx-divider" />
            {showCalendar && (
              <button
                type="button"
                className="fern-ctx-item"
                onClick={() => {
                  onOpenCalendar();
                  onClose();
                }}
              >
                <Calendar {...ICON_PROPS} />
                <span className="fern-ctx-label">{t('dockmenu.openCalendar')}</span>
              </button>
            )}
            {showSettings && (
              <button
                type="button"
                className="fern-ctx-item"
                onClick={() => {
                  onOpenSettings();
                  onClose();
                }}
              >
                <Settings {...ICON_PROPS} />
                <span className="fern-ctx-label">{t('dockmenu.openSettings')}</span>
              </button>
            )}
            {showTaskmgr && (
              <button
                type="button"
                className="fern-ctx-item"
                onClick={() => {
                  onOpenTaskManager();
                  onClose();
                }}
              >
                <Activity {...ICON_PROPS} />
                <span className="fern-ctx-label">{t('dockmenu.taskManager')}</span>
              </button>
            )}
          </>
        )}

        {hasMaintGroup && (
          <>
            <div className="fern-ctx-divider" />
            {showRestart && (
              <button
                type="button"
                className="fern-ctx-item"
                onClick={onRestartFern}
              >
                <RefreshCw {...ICON_PROPS} />
                <span className="fern-ctx-label">{t('general.restart')}</span>
              </button>
            )}
            {showClearIcons && (
              <button
                type="button"
                className="fern-ctx-item"
                onClick={() => {
                  onClearIconCache();
                  onClose();
                }}
              >
                <Sparkles {...ICON_PROPS} />
                <span className="fern-ctx-label">{t('dockmenu.clearIconCache')}</span>
              </button>
            )}
          </>
        )}

        {showQuit && (
          <>
            <div className="fern-ctx-divider" />
            <button
              type="button"
              className="fern-ctx-item danger"
              onClick={onQuitFern}
            >
              <Power {...ICON_PROPS} />
              <span className="fern-ctx-label">{t('general.quit')}</span>
            </button>
          </>
        )}
      </>
    );
  };

  const renderFernSubmenuItem = () => {
    const isOpen = activeSubmenu === 'fern';
    return (
      <div
        role="menuitem"
        tabIndex={0}
        data-submenu-id="fern"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        className={`fern-ctx-item has-submenu${isOpen ? ' submenu-open' : ''}`}
        onMouseEnter={() => scheduleOpenSubmenu('fern')}
        onMouseLeave={scheduleCloseSubmenu}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('.fern-ctx-submenu')) return;
          e.stopPropagation();
          if (isOpen) closeSubmenuNow();
          else openSubmenuNow('fern');
        }}
      >
        <img src="/fern.png" alt="" className="fern-ctx-brand-ico" draggable={false} />
        <span className="fern-ctx-label">{t('dockmenu.fern')}</span>
        <ChevronRight size={14} strokeWidth={2} aria-hidden="true" className="fern-ctx-chevron" />
        {isOpen && (
          <div
            role="menu"
            className={`fern-ctx-menu fern-ctx-submenu open${flipSubmenuLeft ? ' flip-left' : ''}`}
            onMouseEnter={() => openSubmenuNow('fern')}
            onMouseLeave={scheduleCloseSubmenu}
            onClick={(e) => e.stopPropagation()}
          >
            {renderFernItems()}
          </div>
        )}
      </div>
    );
  };

  const renderCustomizeSubmenuItem = (app: AppInfo) => {
    const isOpen = activeSubmenu === 'customize';
    return (
      <div
        role="menuitem"
        tabIndex={0}
        data-submenu-id="customize"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        className={`fern-ctx-item has-submenu${isOpen ? ' submenu-open' : ''}`}
        onMouseEnter={() => scheduleOpenSubmenu('customize')}
        onMouseLeave={scheduleCloseSubmenu}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('.fern-ctx-submenu')) return;
          e.stopPropagation();
          if (isOpen) closeSubmenuNow();
          else openSubmenuNow('customize');
        }}
      >
        <SlidersHorizontal {...ICON_PROPS} />
        <span className="fern-ctx-label">{t('dockmenu.customize')}</span>
        <ChevronRight size={14} strokeWidth={2} aria-hidden="true" className="fern-ctx-chevron" />
        {isOpen && (
          <div
            role="menu"
            className={`fern-ctx-menu fern-ctx-submenu open${flipSubmenuLeft ? ' flip-left' : ''}`}
            onMouseEnter={() => openSubmenuNow('customize')}
            onMouseLeave={scheduleCloseSubmenu}
            onClick={(e) => e.stopPropagation()}
          >
            {app.is_pinned && (
              <>
                <button
                  type="button"
                  className="fern-ctx-item"
                  onClick={() => onRenameApp(app)}
                >
                  <Pencil {...ICON_PROPS} />
                  <span className="fern-ctx-label">{t('dockmenu.rename')}</span>
                </button>
                <button
                  type="button"
                  className="fern-ctx-item"
                  onClick={() => onChangeIcon(app)}
                >
                  <ImageIcon {...ICON_PROPS} />
                  <span className="fern-ctx-label">{t('dockmenu.changeIcon')}</span>
                </button>
                {hasCustomIcon && (
                  <button
                    type="button"
                    className="fern-ctx-item"
                    onClick={() => {
                      onResetIcon(app);
                      onClose();
                    }}
                  >
                    <RotateCcw {...ICON_PROPS} />
                    <span className="fern-ctx-label">{t('dockmenu.resetIcon')}</span>
                  </button>
                )}
                <div className="fern-ctx-divider" />
              </>
            )}
            <button
              type="button"
              className="fern-ctx-item"
              onClick={() => {
                onHideApp(app);
                onClose();
              }}
            >
              <EyeOff {...ICON_PROPS} />
              <span className="fern-ctx-label">{t('dockmenu.hideApp')}</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderContent = () => {
    if (contextMenu.extraKind === 'recycle') {
      return (
        <>
          <div className="fern-ctx-header">
            <div className="fern-ctx-header-icon">
              <Trash2 size={14} strokeWidth={1.9} aria-hidden="true" />
            </div>
            <span className="fern-ctx-header-title">{t('dockmenu.recycleBin')}</span>
          </div>
          <button
            type="button"
            className="fern-ctx-item"
            onClick={() => {
              onOpenRecycle();
              onClose();
            }}
          >
            <ExternalLink {...ICON_PROPS} />
            <span className="fern-ctx-label">{t('dockmenu.open')}</span>
          </button>
          <button
            type="button"
            className={`fern-ctx-item danger${recycleIsEmpty ? ' disabled' : ''}`}
            disabled={recycleIsEmpty}
            onClick={() => {
              if (!recycleIsEmpty) onEmptyRecycle();
              onClose();
            }}
          >
            <Trash2 {...ICON_PROPS} />
            <span className="fern-ctx-label">{t('dockmenu.emptyRecycle')}</span>
          </button>
          <div className="fern-ctx-divider" />
          {renderFernSubmenuItem()}
        </>
      );
    }

    if (contextMenu.extraKind === 'drive') {
      const letter = contextMenu.driveLetter ?? '';
      return (
        <>
          <div className="fern-ctx-header">
            <div className="fern-ctx-header-icon">
              <HardDrive size={14} strokeWidth={1.9} aria-hidden="true" />
            </div>
            <span className="fern-ctx-header-title">{t('dock.drive', { letter })}</span>
          </div>
          <button
            type="button"
            className="fern-ctx-item"
            onClick={() => {
              if (letter) onOpenDrive(letter);
              onClose();
            }}
          >
            <ExternalLink {...ICON_PROPS} />
            <span className="fern-ctx-label">{t('dockmenu.open')}</span>
          </button>
          {contextMenu.isRemovable && (
            <button
              type="button"
              className="fern-ctx-item"
              onClick={() => {
                if (letter) onEjectDrive(letter);
                onClose();
              }}
            >
              <Upload {...ICON_PROPS} />
              <span className="fern-ctx-label">{t('dockmenu.ejectDrive')}</span>
            </button>
          )}
          <div className="fern-ctx-divider" />
          {renderFernSubmenuItem()}
        </>
      );
    }

    const app = contextMenu.app;

    if (!app) {
      return (
        <>
          <div className="fern-ctx-header">
            <div className="fern-ctx-header-icon brand">
              <img src="/fern.png" alt="" draggable={false} />
            </div>
            <span className="fern-ctx-header-title">Fern Dock</span>
          </div>
          {renderFernItems()}
        </>
      );
    }

    if (app.path === 'start') {
      return (
        <>
          <div className="fern-ctx-header">
            <div className="fern-ctx-header-icon brand">
              <img src="/fern.png" alt="" draggable={false} />
            </div>
            <span className="fern-ctx-header-title">{t('dockmenu.fern')}</span>
          </div>
          {renderFernItems()}
        </>
      );
    }

    const showNewInstance = canOpenNewInstance(app);
    const showOpen = !app.is_running;
    const showAdmin = canRunAsAdmin(app);
    const showFileLocation = canOpenFileLocation(app);
    const hasLaunchGroup = showNewInstance || showOpen || showAdmin || showFileLocation;
    const showCustomize = Boolean(app.is_pinned || app.is_running);
    const showNativeMenu = nativeMenuEnabled && app.path !== 'fern-calendar';
    const showTrayMenu = !app.is_running && isTrayOnlyApp;

    return (
      <>
        <div className="fern-ctx-header">
          <div className="fern-ctx-header-icon app">{appIcon}</div>
          <span className="fern-ctx-header-title" title={appDisplayName}>
            {appDisplayName}
          </span>
        </div>

        {hasLaunchGroup && (
          <>
            {showNewInstance && (
              <button
                type="button"
                className="fern-ctx-item"
                onClick={() => {
                  onNewInstance(app);
                  onClose();
                }}
              >
                <AppWindow {...ICON_PROPS} />
                <span className="fern-ctx-label">{t('dockmenu.newInstance')}</span>
              </button>
            )}
            {showOpen && (
              <button
                type="button"
                className="fern-ctx-item"
                onClick={() => {
                  onOpenApp(app);
                  onClose();
                }}
              >
                <ExternalLink {...ICON_PROPS} />
                <span className="fern-ctx-label">{t('dockmenu.open')}</span>
              </button>
            )}
            {showAdmin && (
              <button
                type="button"
                className="fern-ctx-item"
                onClick={() => {
                  onRunAsAdmin(app);
                  onClose();
                }}
              >
                <Shield {...ICON_PROPS} />
                <span className="fern-ctx-label">{t('dockmenu.runAsAdmin')}</span>
              </button>
            )}
            {showFileLocation && (
              <button
                type="button"
                className="fern-ctx-item"
                onClick={() => {
                  onOpenFileLocation(app);
                  onClose();
                }}
              >
                <FolderOpen {...ICON_PROPS} />
                <span className="fern-ctx-label">{t('dockmenu.openFileLocation')}</span>
              </button>
            )}
            <div className="fern-ctx-divider" />
          </>
        )}

        <button
          type="button"
          className="fern-ctx-item"
          onClick={() => onTogglePin(app)}
        >
          {app.is_pinned ? <PinOff {...ICON_PROPS} /> : <Pin {...ICON_PROPS} />}
          <span className="fern-ctx-label">
            {app.is_pinned ? t('dockmenu.unpin') : t('dockmenu.pin')}
          </span>
        </button>

        {showCustomize && renderCustomizeSubmenuItem(app)}

        <div className="fern-ctx-divider" />

        {showNativeMenu && (
          <button
            type="button"
            className="fern-ctx-item"
            onClick={() => onOpenNativeMenu(app, { x: contextMenu.x, y: contextMenu.y - 8 })}
          >
            <Layers {...ICON_PROPS} />
            <span className="fern-ctx-label">{t('dockmenu.windowsMenu')}</span>
          </button>
        )}

        {showTrayMenu && (
          <button
            type="button"
            className="fern-ctx-item"
            onClick={() => onOpenTrayMenu(app)}
          >
            <ExternalLink {...ICON_PROPS} />
            <span className="fern-ctx-label">{t('dockmenu.trayMenu')}</span>
          </button>
        )}

        {renderFernSubmenuItem()}

        {app.is_running && (
          <>
            <div className="fern-ctx-divider" />
            <button
              type="button"
              className="fern-ctx-item"
              onClick={() => onCloseWindow(app)}
            >
              <X {...ICON_PROPS} />
              <span className="fern-ctx-label">{t('dockmenu.closeWindow')}</span>
            </button>
            {showEndTask && (
              <button
                type="button"
                className="fern-ctx-item danger"
                onClick={() => onEndTask(app)}
              >
                <OctagonX {...ICON_PROPS} />
                <span className="fern-ctx-label">{t('dockmenu.endTask')}</span>
              </button>
            )}
          </>
        )}
      </>
    );
  };

  return (
    <div
      className="fern-ctx-anchor"
      style={{
        position: 'fixed',
        left,
        top,
        zIndex: 9999,
      }}
    >
      <motion.div
        ref={menuRef}
        role="menu"
        className="fern-ctx-menu"
        style={{ zoom: scale, transformOrigin: 'bottom center' }}
        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.97 }}
        animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
        exit={reducedMotion ? { opacity: 0, transition: { duration: 0.08 } } : { opacity: 0, y: 4, scale: 0.98, transition: { duration: 0.1, ease: 'easeIn' } }}
        transition={{ duration: 0.14, ease: [0.2, 0.85, 0.3, 1] }}
        onMouseOver={(e) => {
          if (!activeSubmenu) return;
          const target = e.target as HTMLElement | null;
          if (!target) return;
          if (target.closest('.has-submenu') || target.closest('.fern-ctx-submenu')) return;
          if (target.closest('.fern-ctx-item') || target.closest('.fern-ctx-mode-block')) {
            closeSubmenuNow();
          }
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {renderContent()}
      </motion.div>
    </div>
  );
}
