import type React from 'react';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  Activity,
  AppWindow,
  Calendar,
  ChevronRight,
  CirclePlus,
  Cog,
  Cpu,
  ExternalLink,
  EyeOff,
  Folder,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Lock,
  LogOut,
  Monitor,
  Moon,
  Network,
  OctagonX,
  Pencil,
  Pin,
  PinOff,
  Play,
  Power,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ScrollText,
  Server,
  Settings,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  Wrench,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { useT } from '../i18n';
import { limitJumpRows, type JumpItem, type JumpSection } from './jumpList';
import { START_MENU_ITEMS, type StartMenuItem } from './startMenu';
import type { AppInfo } from './types';
import {
  canOpenFileLocation,
  canOpenNewInstance,
  canRunAsAdmin,
  computeMenuPosition,
  overflowAboveDock,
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
  startMenuItems: string[];
  jumpList: JumpSection[];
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
  onOpenStartTool: (id: string) => void;
  onOpenJumpItem: (app: AppInfo, item: JumpItem) => void;
  onPowerAction: (action: string) => void;
  onRestartFern: () => void;
  onClearIconCache: () => void;
  onQuitFern: () => void;
  onOpenRecycle: () => void;
  onEmptyRecycle: () => void;
  onOpenDrive: (letter: string) => void;
  onEjectDrive: (letter: string) => void;
}

const MAX_JUMP_ROWS = 12;

type SubmenuId = 'customize' | 'fern' | 'tools' | 'power';

const ICON_PROPS = { size: 15, strokeWidth: 1.8, 'aria-hidden': true as const, className: 'fern-ctx-ico' };

const START_ICONS: Record<string, LucideIcon> = {
  apps: LayoutGrid,
  system: Monitor,
  powersettings: Zap,
  devmgmt: Cpu,
  ncpa: Network,
  diskmgmt: HardDrive,
  compmgmt: Server,
  eventvwr: ScrollText,
  services: Cog,
  control: SlidersHorizontal,
  terminal: Terminal,
  terminaladmin: ShieldCheck,
  taskmgr: Activity,
  winsettings: Settings,
  explorer: Folder,
  run: Play,
};

// Everything but the lock asks for a second click, as in the notch.
const POWER_ITEMS: { id: string; labelKey: string; Icon: LucideIcon; confirm: boolean; danger?: boolean }[] = [
  { id: 'lock', labelKey: 'cc.power.lock', Icon: Lock, confirm: false },
  { id: 'sleep', labelKey: 'cc.power.sleep', Icon: Moon, confirm: true },
  { id: 'signout', labelKey: 'startmenu.signOut', Icon: LogOut, confirm: true },
  { id: 'restart', labelKey: 'cc.power.restart', Icon: RotateCw, confirm: true },
  { id: 'shutdown', labelKey: 'cc.power.shutdown', Icon: Power, confirm: true, danger: true },
];

export function DockContextMenu({
  contextMenu,
  scale,
  dockMode,
  menuItems,
  startMenuItems,
  jumpList,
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
  onOpenStartTool,
  onOpenJumpItem,
  onPowerAction,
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
  const [compact, setCompact] = useState(false);
  const [confirmPower, setConfirmPower] = useState<string | null>(null);
  const [jumpRows, setJumpRows] = useState(MAX_JUMP_ROWS);
  const jumpSections = limitJumpRows(jumpList, jumpRows);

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

  useLayoutEffect(() => {
    setActiveSubmenu(null);
    setCompact(false);
    setConfirmPower(null);
    setJumpRows(MAX_JUMP_ROWS);
    lastSentRectRef.current = null;
    clearSubTimers();
  }, [contextMenu]);

  useEffect(() => () => clearSubTimers(), []);

  useEffect(() => {
    if (activeSubmenu !== 'power') setConfirmPower(null);
  }, [activeSubmenu]);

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
      // A long menu that doesn't fit above the dock gets tighter rows, then fewer recent files and tasks
      const overflow = overflowAboveDock(el.offsetHeight * scale, contextMenu.y);
      if (overflow > 0) {
        const row = Math.max(1, (el.querySelector<HTMLElement>('.fern-ctx-item')?.offsetHeight || 24) * scale);
        const shown = jumpSections.reduce((sum, section) => sum + section.items.length, 0);
        if (!compact) setCompact(true);
        else if (shown > 0) setJumpRows(Math.max(0, shown - Math.max(1, Math.floor(overflow / row))));
      }
    }
  }, [contextMenu, scale, activeSubmenu, menuItems, startMenuItems, dockMode, hasCustomIcon, compact, jumpList, jumpRows]);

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

  // Where the menus sit in the window, for the wallpaper copy behind them (see surfaces.css). Taken from
  // the layout, since the opening animation moves what is on screen.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const place = (el: HTMLElement, x: number, y: number) => {
      el.style.setProperty('--menu-x', `${x}px`);
      el.style.setProperty('--menu-y', `${y}px`);
    };
    let x = left / scale;
    let y = top / scale;
    place(menu, x, y);
    const submenu = menu.querySelector<HTMLElement>('.fern-ctx-submenu.open');
    if (!submenu) return;
    submenu.style.bottom = '';
    for (let el: HTMLElement | null = submenu; el && el !== menu; el = el.offsetParent as HTMLElement | null) {
      x += el.offsetLeft;
      y += el.offsetTop;
    }
    // A tall submenu near the top of the menu would run out of the window
    const above = 8 / scale - y;
    if (above > 0) submenu.style.bottom = `${parseFloat(getComputedStyle(submenu).bottom) - above}px`;
    place(submenu, x, y + Math.max(0, above));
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

  const renderFernItems = (items = menuItems) => {
    const showCalendar = items.includes('calendar');
    const showSettings = items.includes('settings');
    const showTaskmgr = items.includes('taskmgr');
    const showRestart = items.includes('restart');
    const showClearIcons = items.includes('clearicons');
    const showQuit = items.includes('quit');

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

  const renderSubmenuItem = (id: SubmenuId, icon: React.ReactNode, label: string, children: React.ReactNode) => {
    const isOpen = activeSubmenu === id;
    return (
      <div
        role="menuitem"
        tabIndex={0}
        data-submenu-id={id}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        className={`fern-ctx-item has-submenu${isOpen ? ' submenu-open' : ''}`}
        onMouseEnter={() => scheduleOpenSubmenu(id)}
        onMouseLeave={scheduleCloseSubmenu}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('.fern-ctx-submenu')) return;
          e.stopPropagation();
          if (isOpen) closeSubmenuNow();
          else openSubmenuNow(id);
        }}
      >
        {icon}
        <span className="fern-ctx-label">{label}</span>
        <ChevronRight size={14} strokeWidth={2} aria-hidden="true" className="fern-ctx-chevron" />
        {isOpen && (
          <div
            role="menu"
            className={`fern-ctx-menu fern-ctx-submenu open${flipSubmenuLeft ? ' flip-left' : ''}`}
            onMouseEnter={() => openSubmenuNow(id)}
            onMouseLeave={scheduleCloseSubmenu}
            onClick={(e) => e.stopPropagation()}
          >
            {children}
          </div>
        )}
      </div>
    );
  };

  const renderFernSubmenuItem = (items = menuItems) =>
    renderSubmenuItem(
      'fern',
      <img src="/fern.png" alt="" className="fern-ctx-brand-ico" draggable={false} />,
      t('dockmenu.fern'),
      renderFernItems(items),
    );

  const renderCustomizeSubmenuItem = (app: AppInfo) =>
    renderSubmenuItem(
      'customize',
      <SlidersHorizontal {...ICON_PROPS} />,
      t('dockmenu.customize'),
      <>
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
      </>,
    );

  const jumpTitle = ({ kind, title }: JumpSection) => {
    switch (kind) {
      case 'category':
        return title;
      case 'pinned':
        return t('dockmenu.jump.pinned');
      case 'recent':
        return t('dockmenu.jump.recent');
      case 'frequent':
        return t('dockmenu.jump.frequent');
      default:
        return null;
    }
  };

  const renderJumpList = (app: AppInfo) =>
    jumpSections.map((section, i) => (
      <Fragment key={i}>
        {section.kind !== 'tasks' && <div className="fern-ctx-section">{jumpTitle(section)}</div>}
        {section.items.map((item, j) => (
          <button
            key={j}
            type="button"
            className="fern-ctx-item"
            title={item.target.args ? item.title : item.target.file || item.title}
            onClick={() => {
              onOpenJumpItem(app, item);
              onClose();
            }}
          >
            <span className="fern-ctx-jump-ico">
              {item.icon ? <img src={item.icon} alt="" draggable={false} /> : appIcon}
            </span>
            <span className="fern-ctx-label fern-ctx-jump-label">{item.title}</span>
          </button>
        ))}
        <div className="fern-ctx-divider" />
      </Fragment>
    ));

  const renderStartItem = ({ id, labelKey }: StartMenuItem) => {
    const Icon = START_ICONS[id];
    return (
      <button
        key={id}
        type="button"
        className="fern-ctx-item"
        onClick={() => {
          if (id === 'taskmgr') onOpenTaskManager();
          else onOpenStartTool(id);
          onClose();
        }}
      >
        <Icon {...ICON_PROPS} />
        <span className="fern-ctx-label">{t(labelKey)}</span>
      </button>
    );
  };

  const renderPowerItems = () =>
    POWER_ITEMS.map(({ id, labelKey, Icon, confirm, danger }) => {
      const awaiting = confirmPower === id;
      return (
        <button
          key={id}
          type="button"
          className={`fern-ctx-item${danger || awaiting ? ' danger' : ''}`}
          onClick={() => {
            if (confirm && !awaiting) {
              setConfirmPower(id);
              return;
            }
            onPowerAction(id);
            onClose();
          }}
        >
          <Icon {...ICON_PROPS} />
          <span className="fern-ctx-label">{awaiting ? `${t(labelKey)}?` : t(labelKey)}</span>
          {awaiting && <span className="fern-ctx-hint">{t('cc.power.confirm')}</span>}
        </button>
      );
    });

  const renderStartMenu = () => {
    const shown = START_MENU_ITEMS.filter((item) => startMenuItems.includes(item.id));
    const of = (group: StartMenuItem['group']) => shown.filter((item) => item.group === group);
    const tools = of('tools');
    // Task Manager is already in this menu
    const fernItems = startMenuItems.includes('taskmgr') ? menuItems.filter((id) => id !== 'taskmgr') : menuItems;
    const blocks = [
      [
        ...of('windows').map(renderStartItem),
        ...(tools.length > 0
          ? [
              <Fragment key="tools">
                {renderSubmenuItem('tools', <Wrench {...ICON_PROPS} />, t('startmenu.tools'), tools.map(renderStartItem))}
              </Fragment>,
            ]
          : []),
      ],
      of('daily').map(renderStartItem),
      of('files').map(renderStartItem),
      [<Fragment key="fern">{renderFernSubmenuItem(fernItems)}</Fragment>],
      of('power').map(({ id, labelKey }) => (
        <Fragment key={id}>
          {renderSubmenuItem('power', <Power {...ICON_PROPS} />, t(labelKey), renderPowerItems())}
        </Fragment>
      )),
    ].filter((block) => block.length > 0);
    return blocks.map((block, i) => (
      <Fragment key={i}>
        {i > 0 && <div className="fern-ctx-divider" />}
        {block}
      </Fragment>
    ));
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

    if (app.path === 'start' && startMenuItems.length > 0) {
      return (
        <>
          <div className="fern-ctx-header">
            <div className="fern-ctx-header-icon brand">
              <img src="/fern.png" alt="" draggable={false} />
            </div>
            <span className="fern-ctx-header-title">{t('dockmenu.start')}</span>
          </div>
          {renderStartMenu()}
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

        {renderJumpList(app)}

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
              <span className="fern-ctx-label">{t((app.all_hwnds?.length ?? 0) > 1 ? 'dockmenu.closeAllWindows' : 'dockmenu.closeWindow')}</span>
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
        className={`fern-ctx-menu${compact ? ' compact' : ''}`}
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
