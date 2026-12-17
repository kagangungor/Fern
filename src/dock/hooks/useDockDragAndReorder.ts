import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { itemKey } from '../identity';
import type { AppInfo } from '../types';

interface UseDockDragAndReorderOptions {
  pinnedApps: AppInfo[];
  setPinnedApps: React.Dispatch<React.SetStateAction<AppInfo[]>>;
  setActiveOrder: React.Dispatch<React.SetStateAction<string[]>>;
  setMixedOrder: React.Dispatch<React.SetStateAction<string[]>>;
  isDragging: boolean;
  setIsDragging: React.Dispatch<React.SetStateAction<boolean>>;
  setPressedApp: React.Dispatch<React.SetStateAction<string | null>>;
}

export function useDockDragAndReorder({
  pinnedApps,
  setPinnedApps,
  setActiveOrder,
  setMixedOrder,
  isDragging,
  setIsDragging,
  setPressedApp,
}: UseDockDragAndReorderOptions) {
  const [dragHoveringApp, setDragHoveringApp] = useState<string | null>(null);
  const dragHoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragHoverAppKeyRef = useRef<string | null>(null);

  const clearDragHover = useCallback(() => {
    if (dragHoverTimerRef.current) {
      clearTimeout(dragHoverTimerRef.current);
      dragHoverTimerRef.current = null;
    }
    dragHoverAppKeyRef.current = null;
    setDragHoveringApp(null);
  }, []);

  // Keyed by identity, not path: web apps in one browser share an exe path.
  const handleReorder = (newKeys: string[]) => {
    const oldKeys = pinnedApps.map(itemKey);
    if (JSON.stringify(newKeys) !== JSON.stringify(oldKeys)) {
      const reordered = newKeys
        .map((key) => pinnedApps.find((p) => itemKey(p) === key))
        .filter((p): p is AppInfo => !!p);
      setPinnedApps(reordered);
    }
  };

  const handleDragEnd = () => {
    setIsDragging(false);
    setPressedApp(null);
    invoke('save_pinned_apps', { apps: pinnedApps }).catch(console.error);
  };

  const handleUnpinnedReorder = (newPaths: string[]) => {
    setActiveOrder(newPaths);
  };

  const handleUnpinnedDragEnd = () => {
    setIsDragging(false);
    setPressedApp(null);
  };

  const handleMixedReorder = (newKeys: string[]) => {
    setMixedOrder(newKeys);
    const pinnedKeys = new Set(pinnedApps.map(itemKey));
    const newPinnedOrder = newKeys.filter((k) => pinnedKeys.has(k));
    const oldPinnedOrder = pinnedApps.map(itemKey);
    if (JSON.stringify(newPinnedOrder) !== JSON.stringify(oldPinnedOrder)) {
      const reordered = newPinnedOrder
        .map((key) => pinnedApps.find((p) => itemKey(p) === key))
        .filter((p): p is AppInfo => !!p);
      setPinnedApps(reordered);
    }
  };

  const handleMixedDragEnd = (app: AppInfo) => {
    setIsDragging(false);
    setPressedApp(null);
    if (app.is_pinned) {
      invoke('save_pinned_apps', { apps: pinnedApps }).catch(console.error);
    }
  };

  const handleAppDragOver = useCallback(
    (e: React.DragEvent, app: AppInfo) => {
      if (isDragging) return;
      if (!app.is_running) return;
      const targetHwnd = app.all_hwnds && app.all_hwnds.length > 0 ? app.all_hwnds[0][0] : app.hwnd;
      if (!targetHwnd) return;

      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';

      const key = itemKey(app);
      if (dragHoverAppKeyRef.current === key) {
        return;
      }

      if (dragHoverTimerRef.current) {
        clearTimeout(dragHoverTimerRef.current);
        dragHoverTimerRef.current = null;
      }

      dragHoverAppKeyRef.current = key;
      setDragHoveringApp(key);

      dragHoverTimerRef.current = setTimeout(async () => {
        try {
          await invoke('bring_hwnd_to_front', { hwnd: targetHwnd });
        } catch (err) {
          console.error('Failed to bring window to front on drag hover:', err);
        }
      }, 450);
    },
    [isDragging],
  );

  const handleAppDragLeave = useCallback(
    (_e: React.DragEvent, app: AppInfo) => {
      if (isDragging) return;
      const key = itemKey(app);
      if (dragHoverAppKeyRef.current === key) {
        clearDragHover();
      }
    },
    [isDragging, clearDragHover],
  );

  const handleAppDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      clearDragHover();
    },
    [clearDragHover],
  );

  useEffect(() => {
    return () => {
      if (dragHoverTimerRef.current) {
        clearTimeout(dragHoverTimerRef.current);
      }
    };
  }, []);

  return {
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
  };
}
