import { motion } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import {
  CalendarIcon,
  ChevronUpIcon,
  DriveIcon,
  RecycleIcon,
  SearchIcon,
  TaskViewIcon,
} from '../icons';
import { itemKey, resolveStartIcon } from '../identity';
import type { AppInfo, RecycleBinStatus } from '../types';
import { DOCK_ICON_VARIANTS, DOCK_SPRING } from './DockAppItem';

interface DockSystemShortcutsProps {
  t: (key: string, params?: Record<string, string | number>) => string;
  startItem: AppInfo | undefined;
  startIcon: string;
  dockSearchEnabled: boolean;
  dockCalendarEnabled: boolean;
  dockTray: boolean;
  dockTaskView: boolean;
  dockDrives: string[];
  dockRecycle: boolean;
  dockPreviewEnabled: boolean;
  hasContextMenu: boolean;
  isDragging: boolean;
  hoveredApp: string | null;
  pressedApp: string | null;
  clickedShortcut: string | null;
  trayOpen: boolean;
  recycleStatus: RecycleBinStatus | null;
  onHoverChange: (key: string | null) => void;
  onPressChange: (key: string | null) => void;
  onClickedShortcutChange: (id: string | null) => void;
  onAppClick: (app: AppInfo) => void;
  onStartContextMenu: (e: React.MouseEvent, app: AppInfo) => void;
  onDriveContextMenu: (e: React.MouseEvent, letter: string) => void;
  onRecycleContextMenu: (e: React.MouseEvent) => void;
  onRefreshRecycleStatus: () => void;
}

export function DockSystemShortcuts({
  t,
  startItem,
  startIcon,
  dockSearchEnabled,
  dockCalendarEnabled,
  dockTray,
  dockTaskView,
  dockDrives,
  dockRecycle,
  dockPreviewEnabled,
  hasContextMenu,
  isDragging,
  hoveredApp,
  pressedApp,
  clickedShortcut,
  trayOpen,
  recycleStatus,
  onHoverChange,
  onPressChange,
  onClickedShortcutChange,
  onAppClick,
  onStartContextMenu,
  onDriveContextMenu,
  onRecycleContextMenu,
  onRefreshRecycleStatus,
}: DockSystemShortcutsProps) {
  const renderShortcut = (
    id: string,
    label: string,
    delay: number,
    onClick: (rect: DOMRect, e: React.MouseEvent) => void,
    icon: React.ReactNode,
    onContextMenu?: (e: React.MouseEvent) => void,
  ) => {
    const isTray = id === 'tray';
    const hideTooltip = clickedShortcut === id || (isTray && trayOpen);
    return (
      <motion.div
        key={id}
        layout="position"
        initial={{ opacity: 0, scale: 0.8 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{
          opacity: { duration: 0.15, delay },
          scale: { type: 'spring', stiffness: 400, damping: 25, delay },
          layout: isDragging ? { duration: 0 } : DOCK_SPRING,
        }}
        className={`dock-icon-wrapper ${hideTooltip ? 'shortcut-active' : ''}`}
        onContextMenu={onContextMenu}
        onMouseEnter={() => {
          if (!hasContextMenu) onHoverChange(id);
        }}
        onMouseLeave={() => {
          onHoverChange(null);
          onPressChange(null);
          onClickedShortcutChange(null);
        }}
      >
        {!hasContextMenu && hoveredApp === id && !hideTooltip && (
          <div className="tooltip">{label}</div>
        )}
        <motion.div
          className="dock-icon"
          variants={DOCK_ICON_VARIANTS}
          animate={pressedApp === id ? 'tap' : hoveredApp === id ? 'hover' : 'idle'}
          onPointerDown={() => onPressChange(id)}
          onPointerUp={() => onPressChange(null)}
          onPointerCancel={() => onPressChange(null)}
          onClick={(e) => {
            e.stopPropagation();
            onHoverChange(null);
            onPressChange(null);
            onClickedShortcutChange(id);
            onClick(e.currentTarget.getBoundingClientRect(), e);
          }}
        >
          {icon}
        </motion.div>
      </motion.div>
    );
  };

  return (
    <>
      {startItem && (
        <motion.div
          layout="position"
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{
            opacity: { duration: 0.15, delay: 0.15 },
            scale: { type: 'spring', stiffness: 400, damping: 25, delay: 0.15 },
            layout: isDragging ? { duration: 0 } : DOCK_SPRING,
          }}
          className="dock-icon-wrapper"
          onContextMenu={(e) => onStartContextMenu(e, startItem)}
          onMouseEnter={() => {
            if (!hasContextMenu) onHoverChange(itemKey(startItem));
          }}
          onMouseLeave={() => {
            onHoverChange(null);
            onPressChange(null);
          }}
        >
          {!hasContextMenu &&
            (!dockPreviewEnabled || (dockPreviewEnabled && hoveredApp === itemKey(startItem))) && (
              <div className="tooltip">{t('dockmenu.start')}</div>
            )}
          <motion.div
            className="dock-icon"
            variants={DOCK_ICON_VARIANTS}
            animate={
              pressedApp === itemKey(startItem)
                ? 'tap'
                : hoveredApp === itemKey(startItem)
                  ? 'hover'
                  : 'idle'
            }
            onPointerDown={() => onPressChange(itemKey(startItem))}
            onPointerUp={() => onPressChange(null)}
            onPointerCancel={() => onPressChange(null)}
            onClick={(e) => {
              e.stopPropagation();
              onAppClick(startItem);
            }}
          >
            <img
              src={resolveStartIcon(startIcon)}
              alt="Start"
              className={startIcon === 'default' ? 'fern-icon-img' : 'fern-icon-img start-img'}
              style={startIcon.startsWith('custom:') ? { borderRadius: '8px' } : undefined}
              draggable={false}
            />
          </motion.div>
        </motion.div>
      )}

      {dockSearchEnabled && (
        <motion.div
          layout="position"
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{
            opacity: { duration: 0.15, delay: 0.18 },
            scale: { type: 'spring', stiffness: 400, damping: 25, delay: 0.18 },
            layout: isDragging ? { duration: 0 } : DOCK_SPRING,
          }}
          className="dock-icon-wrapper"
          onMouseEnter={() => {
            if (!hasContextMenu) onHoverChange('search');
          }}
          onMouseLeave={() => {
            onHoverChange(null);
            onPressChange(null);
          }}
        >
          {!hasContextMenu &&
            (!dockPreviewEnabled || (dockPreviewEnabled && hoveredApp === 'search')) && (
              <div className="tooltip">{t('dockmenu.search')}</div>
            )}
          <motion.div
            className="dock-icon"
            variants={DOCK_ICON_VARIANTS}
            animate={pressedApp === 'search' ? 'tap' : hoveredApp === 'search' ? 'hover' : 'idle'}
            onPointerDown={() => onPressChange('search')}
            onPointerUp={() => onPressChange(null)}
            onPointerCancel={() => onPressChange(null)}
            onClick={(e) => {
              e.stopPropagation();
              invoke('open_app', { appName: 'search' }).catch((err) =>
                console.error('Failed to open search:', err),
              );
            }}
          >
            <SearchIcon />
          </motion.div>
        </motion.div>
      )}

      {dockCalendarEnabled && (
        <motion.div
          layout="position"
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{
            opacity: { duration: 0.15, delay: 0.2 },
            scale: { type: 'spring', stiffness: 400, damping: 25, delay: 0.2 },
            layout: isDragging ? { duration: 0 } : DOCK_SPRING,
          }}
          className="dock-icon-wrapper"
          onMouseEnter={() => {
            if (!hasContextMenu) onHoverChange('calendar');
          }}
          onMouseLeave={() => {
            onHoverChange(null);
            onPressChange(null);
          }}
        >
          {!hasContextMenu &&
            (!dockPreviewEnabled || (dockPreviewEnabled && hoveredApp === 'calendar')) && (
              <div className="tooltip">{t('dockmenu.calendar')}</div>
            )}
          <motion.div
            className="dock-icon"
            variants={DOCK_ICON_VARIANTS}
            animate={
              pressedApp === 'calendar' ? 'tap' : hoveredApp === 'calendar' ? 'hover' : 'idle'
            }
            onPointerDown={() => onPressChange('calendar')}
            onPointerUp={() => onPressChange(null)}
            onPointerCancel={() => onPressChange(null)}
            onClick={(e) => {
              e.stopPropagation();
              invoke('open_calendar_window').catch((err) =>
                console.error('Failed to open calendar:', err),
              );
            }}
          >
            <CalendarIcon />
          </motion.div>
        </motion.div>
      )}

      {dockTray &&
        renderShortcut(
          'tray',
          t('dockmenu.hiddenIcons'),
          0.21,
          (rect, e) =>
            invoke('open_tray_from_button', {
              dx: (rect.left + rect.width / 2 - e.clientX) * window.devicePixelRatio,
              dy: (rect.top - e.clientY) * window.devicePixelRatio,
            }).catch((err) => console.error('Failed to open tray:', err)),
          <ChevronUpIcon />,
        )}

      {dockTaskView &&
        renderShortcut(
          'taskview',
          t('dockmenu.taskView'),
          0.22,
          () =>
            invoke('open_app', { appName: 'taskview' }).catch((err) =>
              console.error('Failed to open Task View:', err),
            ),
          <TaskViewIcon />,
        )}

      {dockDrives.map((letter, i) =>
        renderShortcut(
          `drive-${letter}`,
          t('dock.drive', { letter }),
          0.24 + i * 0.02,
          () =>
            invoke('open_dock_extra', { target: letter }).catch((err) =>
              console.error('Failed to open drive:', err),
            ),
          <DriveIcon letter={letter} />,
          (e) => onDriveContextMenu(e, letter),
        ),
      )}

      {dockRecycle &&
        renderShortcut(
          'recycle',
          t('dockmenu.recycleBin'),
          0.26 + dockDrives.length * 0.02,
          () => {
            invoke('open_dock_extra', { target: 'recycle' }).catch((err) =>
              console.error('Failed to open Recycle Bin:', err),
            );
            onRefreshRecycleStatus();
          },
          <RecycleIcon isEmpty={recycleStatus ? recycleStatus.is_empty : true} />,
          onRecycleContextMenu,
        )}
    </>
  );
}
