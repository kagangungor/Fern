import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";

export function convertSettingValue(value: any): any {
  if (value === "true") return true;
  if (value === "false") return false;
  if (typeof value === "string" && value.trim() !== "" && !isNaN(Number(value))) {
    return Number(value);
  }
  return value;
}

/**
 * Centralized settings sync hook. Listens to:
 * - `settings-changed` — emitted by save_setting (fern keys, native values)
 * - `settings-external-changed` — emitted by file watcher for external edits (fern keys, string values)
 *
 * Both events use the same fern-prefixed keys (e.g. "fern-dock-enabled").
 * Values may pass through String() conversion in the frontend, producing
 * "true"/"false" strings — the hook auto-converts these to booleans.
 *
 * Uses a ref for handlers so listeners are registered once (not re-registered
 * on every render when a new object literal is passed).
 *
 * @param handlers - Map of fern-prefixed key → setter
 * @param deps - Optional additional dependency array
 */
export interface UseSettingsSyncOptions {
  /** Called (coalesced per tick) when a watched key is removed (`value === null`). */
  onKeyRemoved?: () => void;
}

export function useSettingsSync(
  handlers: Record<string, (value: any) => void>,
  deps?: React.DependencyList,
  options?: UseSettingsSyncOptions
) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const onKeyRemovedRef = useRef(options?.onKeyRemoved);
  onKeyRemovedRef.current = options?.onKeyRemoved;

  useEffect(() => {
    let removedTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRemovedReload = () => {
      if (!onKeyRemovedRef.current || removedTimer !== null) return;
      removedTimer = setTimeout(() => {
        removedTimer = null;
        onKeyRemovedRef.current?.();
      }, 0);
    };

    const unlistenSC = listen<{ key: string; value: any }>(
      "settings-changed",
      (event) => {
        const { key, value } = event.payload;
        if (value === null) {
          localStorage.removeItem(key);
          if (handlersRef.current[key]) scheduleRemovedReload();
          return;
        }
        const handler = handlersRef.current[key];
        if (handler && value !== undefined) {
          handler(convertSettingValue(value));
        }
      }
    );

    const unlistenSEC = listen<{ key: string; value: any }>(
      "settings-external-changed",
      (event) => {
        const { key, value } = event.payload;

        if (value !== null) {
          localStorage.setItem(key, String(value));
        } else {
          localStorage.removeItem(key);
          if (handlersRef.current[key]) scheduleRemovedReload();
          return;
        }

        const handler = handlersRef.current[key];
        if (handler && value !== undefined) {
          handler(convertSettingValue(value));
        }
      }
    );

    return () => {
      if (removedTimer !== null) clearTimeout(removedTimer);
      unlistenSC.then((fn) => fn());
      unlistenSEC.then((fn) => fn());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps ?? []);
}
