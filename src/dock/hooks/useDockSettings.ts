import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { useSettingsSync } from '../../hooks/useSettingsSync';
import { localizeAppName } from '../../i18n';
import {
  applyDockNameOverride,
  hideIdentifierForApp,
  parseDockNames,
  resolveDockDisplayName,
} from '../../dockHelpers';
import { isBrowserHost, itemKey, parseDrives, parseMenuItems } from '../identity';
import { parseStartMenuItems } from '../startMenu';
import type { AppInfo } from '../types';

interface UseDockSettingsOptions {
  t: (key: string, params?: Record<string, string | number>) => string;
  onSplitProfilesChanged: () => void;
  onRenameClosed: () => void;
}

export function useDockSettings({
  t,
  onSplitProfilesChanged,
  onRenameClosed,
}: UseDockSettingsOptions) {
  const [dockMode, setDockMode] = useState(() => {
    const raw = localStorage.getItem('fern-dock-mode') || 'smart';
    if (raw === 'auto-hide') return 'smart';
    return raw;
  });
  const [dockPreviewEnabled, setDockPreviewEnabled] = useState(
    () => localStorage.getItem('fern-dock-preview-enabled') !== 'false',
  );
  const [previewDelay, setPreviewDelay] = useState(() => {
    const v = localStorage.getItem('fern-dock-preview-delay');
    return v === null ? 300 : Number(v) || 0;
  });
  const [dockSearchEnabled, setDockSearchEnabled] = useState(
    () => localStorage.getItem('fern-dock-search-enabled') !== 'false',
  );
  const [dockCalendarEnabled, setDockCalendarEnabled] = useState(
    () => localStorage.getItem('fern-dock-calendar-enabled') !== 'false',
  );
  const [dockTray, setDockTray] = useState(
    () => localStorage.getItem('fern-dock-tray-enabled') !== 'false',
  );
  const [dockTaskView, setDockTaskView] = useState(
    () => localStorage.getItem('fern-dock-taskview-enabled') === 'true',
  );
  const [dockShowDesktop, setDockShowDesktop] = useState(
    () => localStorage.getItem('fern-dock-show-desktop-corner') === 'true',
  );
  const [dockRecycle, setDockRecycle] = useState(
    () => localStorage.getItem('fern-dock-recycle-enabled') === 'true',
  );
  const [dockDrives, setDockDrives] = useState<string[]>(() =>
    parseDrives(localStorage.getItem('fern-dock-drives')),
  );
  const [dockIconOnly, setDockIconOnly] = useState(
    () => localStorage.getItem('fern-dock-icon-only') === 'true',
  );
  const [hiddenApps, setHiddenApps] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('fern-dock-hidden-apps');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [dockNames, setDockNames] = useState<Record<string, string>>(() =>
    parseDockNames(localStorage.getItem('fern-dock-names')),
  );
  const [dockAppVolumeScroll, setDockAppVolumeScroll] = useState(
    () => localStorage.getItem('fern-dock-app-volume-scroll') !== 'false',
  );
  const [dockAdaptive, setDockAdaptive] = useState(
    () => localStorage.getItem('fern-dock-adaptive') === 'true',
  );
  const [floatGap, setFloatGap] = useState(
    () => Number(localStorage.getItem('fern-dock-float-gap')) || 0,
  );
  const [dockAttentionEnabled, setDockAttentionEnabled] = useState(
    () => localStorage.getItem('fern-dock-attention-enabled') !== 'false',
  );
  const [dockHideDelay, setDockHideDelay] = useState(() =>
    parseInt(localStorage.getItem('fern-dock-hide-delay') || '800', 10),
  );
  const [startIcon, setStartIcon] = useState(
    () => localStorage.getItem('fern-start-icon') || 'default',
  );
  const [dockMixedReorder, setDockMixedReorder] = useState(
    () => localStorage.getItem('fern-dock-mixed-reorder') === 'true',
  );
  const [windowIndicator, setWindowIndicator] = useState(
    () => localStorage.getItem('fern-dock-indicator') ?? 'dot',
  );
  const [showTasks, setShowTasks] = useState(
    () => localStorage.getItem('fern-dock-menu-tasks') !== 'false',
  );
  const [showRecent, setShowRecent] = useState(
    () => localStorage.getItem('fern-dock-menu-recent') !== 'false',
  );
  const [showEndTask, setShowEndTask] = useState(
    () => localStorage.getItem('fern-dock-show-end-task') !== 'false',
  );
  const [nativeMenuEnabled, setNativeMenuEnabled] = useState(
    () => localStorage.getItem('fern-dock-native-menu') === 'true',
  );
  const [menuItems, setMenuItems] = useState<string[]>(() =>
    parseMenuItems(localStorage.getItem('fern-dock-menu-items')),
  );
  const [startMenuItems, setStartMenuItems] = useState<string[]>(() =>
    parseStartMenuItems(localStorage.getItem('fern-dock-start-menu-items')),
  );
  const [scale, setScale] = useState(() =>
    parseFloat(localStorage.getItem('fern-scale') || '1.0'),
  );

  const refreshDockMode = useCallback(() => {
    invoke<string>('get_dock_mode_for_window').then(setDockMode).catch(() => {});
  }, []);

  const loadInitialSettings = useCallback(async () => {
    const settings: any = await invoke('load_settings').catch(() => ({}));
    const getVal = (key: string, fallback: string | null = null) => {
      const val = settings[key];
      if (val !== undefined && val !== null) return String(val);
      const local = localStorage.getItem(key);
      if (local !== null) return local;
      return fallback;
    };

    refreshDockMode();

    const preview = getVal('fern-dock-preview-enabled', 'true');
    setDockPreviewEnabled(preview === 'true');

    const searchEnabled = getVal('fern-dock-search-enabled', 'true');
    setDockSearchEnabled(searchEnabled === 'true');

    const calendarEnabled = getVal('fern-dock-calendar-enabled', 'true');
    setDockCalendarEnabled(calendarEnabled === 'true');

    setDockTray(getVal('fern-dock-tray-enabled', 'true') !== 'false');
    setDockTaskView(getVal('fern-dock-taskview-enabled', 'false') === 'true');
    setDockShowDesktop(getVal('fern-dock-show-desktop-corner', 'false') === 'true');
    setDockRecycle(getVal('fern-dock-recycle-enabled', 'false') === 'true');
    setDockDrives(parseDrives(getVal('fern-dock-drives', '[]')));

    const iconOnly = getVal('fern-dock-icon-only', 'false');
    setDockIconOnly(iconOnly === 'true');

    const adaptive = getVal('fern-dock-adaptive', 'false');
    setDockAdaptive(adaptive === 'true');
    setFloatGap(Number(getVal('fern-dock-float-gap', '0')) || 0);

    const startIconVal = getVal('fern-start-icon', 'default') || 'default';
    setStartIcon(startIconVal);

    const mixedReorder = getVal('fern-dock-mixed-reorder', 'false');
    setDockMixedReorder(mixedReorder === 'true');

    const indicator = getVal('fern-dock-indicator', 'dot');
    setWindowIndicator(indicator || 'dot');

    setShowTasks(getVal('fern-dock-menu-tasks', 'true') !== 'false');
    setShowRecent(getVal('fern-dock-menu-recent', 'true') !== 'false');

    const endTaskVal = getVal('fern-dock-show-end-task', 'true');
    setShowEndTask(endTaskVal !== 'false');

    const nativeMenuVal = getVal('fern-dock-native-menu', 'false');
    setNativeMenuEnabled(nativeMenuVal === 'true');

    const menuItemsVal = getVal('fern-dock-menu-items');
    setMenuItems(parseMenuItems(menuItemsVal));
    setStartMenuItems(parseStartMenuItems(getVal('fern-dock-start-menu-items')));

    const scaleVal = getVal('fern-scale');
    if (scaleVal !== null) setScale(parseFloat(scaleVal));

    const dockNamesVal = settings['fern-dock-names'];
    if (dockNamesVal !== undefined && dockNamesVal !== null) {
      const parsedNames = parseDockNames(dockNamesVal);
      setDockNames(parsedNames);
      localStorage.setItem('fern-dock-names', JSON.stringify(parsedNames));
    }
  }, [refreshDockMode]);

  useEffect(() => {
    const handler = () => {
      try {
        const raw = localStorage.getItem('fern-dock-hidden-apps');
        setHiddenApps(raw ? JSON.parse(raw) : []);
      } catch {}
    };
    window.addEventListener('storage', handler);
    const unlisten = listen('refresh-hidden-apps', handler);
    return () => {
      window.removeEventListener('storage', handler);
      unlisten.then((u) => u());
    };
  }, []);

  useSettingsSync({
    'fern-dock-mode': refreshDockMode,
    'fern-dock-mode-by-monitor': refreshDockMode,
    'fern-dock-monitor-mode': refreshDockMode,
    'fern-dock-monitor-id': refreshDockMode,
    'fern-dock-preview-enabled': setDockPreviewEnabled,
    'fern-dock-app-volume-scroll': (v) => setDockAppVolumeScroll(v !== false && v !== 'false'),
    'fern-dock-preview-delay': (v) => setPreviewDelay(Number(v) || 0),
    'fern-dock-search-enabled': setDockSearchEnabled,
    'fern-dock-calendar-enabled': setDockCalendarEnabled,
    'fern-dock-tray-enabled': (v) => setDockTray(v !== false && v !== 'false'),
    'fern-dock-taskview-enabled': setDockTaskView,
    'fern-dock-show-desktop-corner': setDockShowDesktop,
    'fern-dock-recycle-enabled': setDockRecycle,
    'fern-dock-drives': (v) => setDockDrives(parseDrives(v)),
    'fern-dock-icon-only': setDockIconOnly,
    'fern-dock-adaptive': setDockAdaptive,
    'fern-dock-float-gap': (v) => setFloatGap(Number(v) || 0),
    'fern-dock-attention-enabled': (v) => setDockAttentionEnabled(v !== false && v !== 'false'),
    'fern-dock-hide-delay': (v: string) => setDockHideDelay(parseInt(v || '800', 10)),
    'fern-start-icon': setStartIcon,
    'fern-dock-mixed-reorder': setDockMixedReorder,
    'fern-dock-indicator': (v) => setWindowIndicator(v || 'dot'),
    'fern-dock-menu-tasks': (v) => setShowTasks(v !== false && v !== 'false'),
    'fern-dock-menu-recent': (v) => setShowRecent(v !== false && v !== 'false'),
    'fern-dock-show-end-task': (v) => setShowEndTask(v !== false && v !== 'false'),
    'fern-dock-native-menu': (v) => setNativeMenuEnabled(v === true || v === 'true'),
    'fern-dock-menu-items': (v) => setMenuItems(parseMenuItems(v)),
    'fern-dock-start-menu-items': (v) => setStartMenuItems(parseStartMenuItems(v)),
    'fern-dock-names': (v) => setDockNames(parseDockNames(v)),
    'fern-dock-split-profiles': onSplitProfilesChanged,
    'fern-scale': setScale,
  }, undefined, { onKeyRemoved: loadInitialSettings });

  const handleHideApp = (app: AppInfo) => {
    const identifier = hideIdentifierForApp(app, itemKey(app), isBrowserHost(app.path));
    if (!identifier) return;
    const updated = Array.from(new Set([...hiddenApps, identifier]));
    setHiddenApps(updated);
    localStorage.setItem('fern-dock-hidden-apps', JSON.stringify(updated));
    invoke('save_setting', { key: 'fern-dock-hidden-apps', value: JSON.stringify(updated) }).catch(
      () => {},
    );
    emit('refresh-hidden-apps').catch(() => {});
  };

  const displayName = (app: AppInfo) =>
    resolveDockDisplayName(app, itemKey(app), dockNames, (name) =>
      app.path === 'fern-settings' && name === 'Settings'
        ? t('settings.title')
        : app.path === 'fern-calendar' && name === 'Calendar'
          ? t('calendar.title')
          : localizeAppName(name),
    );

  const saveName = (app: AppInfo, name: string) => {
    const next = applyDockNameOverride(dockNames, itemKey(app), localizeAppName(app.name), name);
    setDockNames(next);
    const value = JSON.stringify(next);
    localStorage.setItem('fern-dock-names', value);
    invoke('save_setting', { key: 'fern-dock-names', value }).catch(console.error);
    onRenameClosed();
    invoke('set_menu_open', { open: false, rect: null }).catch(() => {});
  };

  const handleChangeDockMode = useCallback((mode: 'fixed' | 'smart' | 'peek') => {
    setDockMode(mode);
    localStorage.setItem('fern-dock-mode', mode);
    invoke('save_setting', { key: 'fern-dock-mode', value: mode }).catch(console.error);
    invoke('change_dock_mode', { mode }).catch(console.error);
  }, []);

  return {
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
    showTasks,
    showRecent,
    showEndTask,
    nativeMenuEnabled,
    menuItems,
    startMenuItems,
    scale,
    refreshDockMode,
    loadInitialSettings,
    handleHideApp,
    displayName,
    saveName,
    handleChangeDockMode,
  };
}
