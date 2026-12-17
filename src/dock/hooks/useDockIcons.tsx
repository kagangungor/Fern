import { useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { createIconRetryTracker } from '../iconRetry';
import { isBrowserHost, isFernWindow } from '../identity';
import { CalendarIcon, DockAppIcon } from '../icons';
import type { AppInfo } from '../types';

interface UseDockIconsOptions {
  t: (key: string) => string;
  displayName: (app: AppInfo) => string;
  showToast: (msg: string) => void;
}

export function useDockIcons({ t, displayName, showToast }: UseDockIconsOptions) {
  const iconsRef = useRef<Record<string, string>>({});
  // Per-window icon keys, dropped once their window is gone.
  const windowIconKeysRef = useRef<Set<string>>(new Set());
  const iconRetryRef = useRef(createIconRetryTracker());
  const [, setIconsTick] = useState(0);
  const [customIcons, setCustomIcons] = useState<Record<string, string>>({});
  const iconPickerTargetRef = useRef<string | null>(null);

  const fetchIcon = async (path: string, name?: string, hwnd?: number, args?: string) => {
    if (path === 'fern-calendar') return;
    const isHost = isBrowserHost(path);
    const cacheKey =
      isHost && name ? `${path}:${name.toLowerCase()}` : hwnd ? `${path}-${hwnd}` : path;

    if (iconsRef.current[cacheKey]) return;
    if (!iconRetryRef.current.tryBegin(cacheKey, Date.now())) return;
    try {
      const icon = await invoke<string | null>('get_app_icon', {
        path,
        name: name || null,
        hwnd: hwnd || null,
        args: args || null,
      });
      if (icon) {
        iconRetryRef.current.markSuccess(cacheKey);
        iconsRef.current[cacheKey] = icon;
        if (!isHost && hwnd) windowIconKeysRef.current.add(cacheKey);
        if (!isHost) iconsRef.current[path] = icon;
        setIconsTick((tick) => tick + 1);
      } else {
        const delay = iconRetryRef.current.markFailure(cacheKey, Date.now());
        if (delay !== null) {
          setTimeout(() => fetchIcon(path, name, hwnd, args), delay);
        }
      }
    } catch (e) {
      console.error(`Failed to fetch icon for ${path}:`, e);
      const delay = iconRetryRef.current.markFailure(cacheKey, Date.now());
      if (delay !== null) {
        setTimeout(() => fetchIcon(path, name, hwnd, args), delay);
      }
    }
  };

  const pruneWindowIcons = (running: AppInfo[]) => {
    const liveWindowKeys = new Set(
      running.filter((app) => app.hwnd).map((app) => `${app.path}-${app.hwnd}`),
    );
    for (const key of windowIconKeysRef.current) {
      if (liveWindowKeys.has(key)) continue;
      windowIconKeysRef.current.delete(key);
      delete iconsRef.current[key];
    }
  };

  const invalidateBrowserHostIcons = (pinnedApps: AppInfo[]) => {
    for (const key of Object.keys(iconsRef.current)) {
      if (isBrowserHost(key)) {
        delete iconsRef.current[key];
      }
    }
    setIconsTick((tick) => tick + 1);
    pinnedApps.forEach((app) => {
      if (isBrowserHost(app.path)) {
        fetchIcon(app.path, app.name, undefined, app.args);
      }
    });
  };

  const handleClearIconCache = async (pinnedApps: AppInfo[]) => {
    try {
      await invoke('clear_icon_cache');
      iconsRef.current = {};
      windowIconKeysRef.current.clear();
      iconRetryRef.current.clear();
      setIconsTick((tick) => tick + 1);
      pinnedApps.forEach((app) =>
        fetchIcon(app.path, isBrowserHost(app.path) ? app.name : undefined, undefined, app.args),
      );
    } catch (e) {
      console.error('Failed to clear icon cache:', e);
    }
  };

  const handleIconFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = iconPickerTargetRef.current;
    if (!file || !target) return;

    const reader = new FileReader();
    reader.onload = async () => {
      const dataUri = reader.result as string;
      try {
        const newIcon = await invoke<string>('set_custom_icon', {
          cacheKey: target,
          iconData: dataUri,
        });
        setCustomIcons((prev) => ({ ...prev, [target]: newIcon }));
      } catch (err) {
        const msg = typeof err === 'string' ? err : t('dockmenu.iconError');
        showToast(msg);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleRemoveCustomIcon = async (app: AppInfo) => {
    try {
      await invoke('remove_custom_icon', { path: app.path, name: app.name || null });
      const isHost = isBrowserHost(app.path);
      const ck =
        isHost && app.name
          ? `${app.path}:${app.name.toLowerCase()}`
          : app.hwnd
            ? `${app.path}-${app.hwnd}`
            : app.path;
      setCustomIcons((prev) => {
        const next = { ...prev };
        delete next[ck];
        delete next[app.path];
        return next;
      });
      // Invalidate only this app's cached icon and re-fetch only this app
      delete iconsRef.current[ck];
      delete iconsRef.current[app.path];
      iconRetryRef.current.resetKey(ck);
      iconRetryRef.current.resetKey(app.path);
      if (app.hwnd) {
        delete iconsRef.current[`${app.path}-${app.hwnd}`];
        iconRetryRef.current.resetKey(`${app.path}-${app.hwnd}`);
      }
      setIconsTick((tick) => tick + 1);
      fetchIcon(app.path, app.name, app.hwnd, app.args);
    } catch (err) {
      console.error('Failed to remove custom icon:', err);
    }
  };

  const renderAppIcon = (app: AppInfo) => {
    const isHost = isBrowserHost(app.path);
    const cacheKey = isHost
      ? `${app.path}:${app.name.toLowerCase()}`
      : app.hwnd
        ? `${app.path}-${app.hwnd}`
        : app.path;
    const allowPathFallback = !isHost || !app.is_running;
    const customIcon = customIcons[cacheKey] || (allowPathFallback ? customIcons[app.path] : undefined);
    if (app.path === 'fern-calendar' && !customIcon) {
      return <CalendarIcon />;
    }
    const icon =
      customIcon ||
      iconsRef.current[cacheKey] ||
      (allowPathFallback && iconsRef.current[app.path]) ||
      app.icon;
    const isFernOrSettings = isFernWindow(app);
    return icon || isFernOrSettings ? (
      <DockAppIcon
        src={isFernOrSettings ? '/fern.png' : (icon ?? undefined)}
        alt={displayName(app)}
        fern={isFernOrSettings}
      />
    ) : (
      <div className="fallback-icon">{app.name[0]}</div>
    );
  };

  return {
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
  };
}
