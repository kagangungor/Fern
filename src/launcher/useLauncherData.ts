import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useSettingsSync } from "../hooks/useSettingsSync";
import { syncDocumentLang } from "../i18n";
import {
  IDLE_SECTIONS,
  LAUNCHER_BROWSER_KEY,
  LAUNCHER_IDLE_DISABLED_KEY,
  LAUNCHER_IDLE_ORDER_KEY,
  LAUNCHER_SEARCH_DISABLED_KEY,
  LAUNCHER_SEARCH_ORDER_KEY,
  LAUNCHER_WEB_ENGINE_KEY,
  SEARCH_SECTIONS,
  normalizeDisabled,
  normalizeOrder,
  readBrowserPath,
  readIdleDisabled,
  readIdleOrder,
  readSearchDisabled,
  readSearchOrder,
  readWebEngine,
  type IdleSectionId,
  type SearchSectionId,
} from "./config";
import {
  RECENTS_KEY,
  appKey,
  fetchRunningApps,
  loadInstalledApps,
  readRecents,
} from "./engine/apps";
import { loadSystemTools, type SystemToolEntry } from "./engine/systemTools";
import type {
  FileSearchResult,
  LauncherItem,
  SearchApp,
  WebEngine,
} from "./types";

interface UseLauncherDataOptions {
  query: string;
  focusInput: (selectAll?: boolean) => void;
  onOpened: () => void;
  onClosed: () => void;
}

export function useLauncherData({
  query,
  focusInput,
  onOpened,
  onClosed,
}: UseLauncherDataOptions) {
  const [installedApps, setInstalledApps] = useState<SearchApp[]>(
    () => loadInstalledApps().cached
  );
  const [systemTools, setSystemTools] = useState<SystemToolEntry[]>([]);
  const [runningApps, setRunningApps] = useState<SearchApp[]>([]);
  const [recents, setRecents] = useState<string[]>(() => readRecents());
  const [fileResults, setFileResults] = useState<FileSearchResult[]>([]);
  const [webEngine, setWebEngine] = useState<WebEngine>(readWebEngine);
  const [browserPath, setBrowserPath] = useState<string>(readBrowserPath);
  const [idleOrder, setIdleOrder] = useState<IdleSectionId[]>(readIdleOrder);
  const [idleDisabled, setIdleDisabled] =
    useState<IdleSectionId[]>(readIdleDisabled);
  const [searchOrder, setSearchOrder] =
    useState<SearchSectionId[]>(readSearchOrder);
  const [searchDisabled, setSearchDisabled] =
    useState<SearchSectionId[]>(readSearchDisabled);
  const [openSeq, setOpenSeq] = useState(0);
  const [langVersion, setLangVersion] = useState(0);

  const requestIdRef = useRef(0);
  const focusTimerRef = useRef<number | null>(null);
  const onOpenedRef = useRef(onOpened);
  const onClosedRef = useRef(onClosed);
  onOpenedRef.current = onOpened;
  onClosedRef.current = onClosed;

  // Sync live settings changes (web engine, browser, ordering, language)
  useSettingsSync({
    [LAUNCHER_WEB_ENGINE_KEY]: (value) => {
      const next: WebEngine = value === "duckduckgo" ? "duckduckgo" : "google";
      try {
        localStorage.setItem(LAUNCHER_WEB_ENGINE_KEY, next);
      } catch {
        // Ignore storage errors
      }
      setWebEngine(next);
    },
    [LAUNCHER_BROWSER_KEY]: (value) => {
      const next = typeof value === "string" ? value : "";
      try {
        localStorage.setItem(LAUNCHER_BROWSER_KEY, next);
      } catch {
        // Ignore storage errors
      }
      setBrowserPath(next);
    },
    [LAUNCHER_IDLE_ORDER_KEY]: (value) => {
      const next = normalizeOrder(value, IDLE_SECTIONS);
      try {
        localStorage.setItem(LAUNCHER_IDLE_ORDER_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      setIdleOrder(next);
    },
    [LAUNCHER_IDLE_DISABLED_KEY]: (value) => {
      const next = normalizeDisabled(value, IDLE_SECTIONS);
      try {
        localStorage.setItem(LAUNCHER_IDLE_DISABLED_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      setIdleDisabled(next);
    },
    [LAUNCHER_SEARCH_ORDER_KEY]: (value) => {
      const next = normalizeOrder(value, SEARCH_SECTIONS);
      try {
        localStorage.setItem(LAUNCHER_SEARCH_ORDER_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      setSearchOrder(next);
    },
    [LAUNCHER_SEARCH_DISABLED_KEY]: (value) => {
      const next = normalizeDisabled(value, SEARCH_SECTIONS);
      try {
        localStorage.setItem(
          LAUNCHER_SEARCH_DISABLED_KEY,
          JSON.stringify(next)
        );
      } catch {
        // Ignore storage errors
      }
      setSearchDisabled(next);
    },
    [RECENTS_KEY]: (value) => {
      try {
        localStorage.setItem(
          RECENTS_KEY,
          typeof value === "string" ? value : JSON.stringify(value ?? [])
        );
      } catch {
        // Ignore storage errors
      }
      setRecents(readRecents());
    },
    "fern-language": (value) => {
      try {
        localStorage.setItem("fern-language", String(value));
      } catch {
        // Ignore storage errors
      }
      syncDocumentLang();
      setLangVersion((v) => v + 1);
    },
  });

  // Initial load & readiness handshake
  useEffect(() => {
    let active = true;

    invoke("launcher_ready").catch(() => {});

    const { ready } = loadInstalledApps();
    ready.then((apps) => {
      if (active) setInstalledApps(apps);
    });

    loadSystemTools().then((tools) => {
      if (active) setSystemTools(tools);
    });

    fetchRunningApps().then((running) => {
      if (active) setRunningApps(running);
    });

    invoke<Record<string, unknown>>("load_settings")
      .then((settings) => {
        if (!active || !settings) return;
        const val = settings[LAUNCHER_WEB_ENGINE_KEY];
        if (val === "google" || val === "duckduckgo") {
          try {
            localStorage.setItem(LAUNCHER_WEB_ENGINE_KEY, val);
          } catch {
            // Ignore storage errors
          }
          setWebEngine(val);
        }
        if (typeof settings[LAUNCHER_BROWSER_KEY] === "string") {
          const bp = String(settings[LAUNCHER_BROWSER_KEY]);
          try {
            localStorage.setItem(LAUNCHER_BROWSER_KEY, bp);
          } catch {
            // Ignore storage errors
          }
          setBrowserPath(bp);
        }
        if (settings[LAUNCHER_IDLE_ORDER_KEY] !== undefined) {
          const v = normalizeOrder(
            settings[LAUNCHER_IDLE_ORDER_KEY],
            IDLE_SECTIONS
          );
          try {
            localStorage.setItem(LAUNCHER_IDLE_ORDER_KEY, JSON.stringify(v));
          } catch {}
          setIdleOrder(v);
        }
        if (settings[LAUNCHER_IDLE_DISABLED_KEY] !== undefined) {
          const v = normalizeDisabled(
            settings[LAUNCHER_IDLE_DISABLED_KEY],
            IDLE_SECTIONS
          );
          try {
            localStorage.setItem(
              LAUNCHER_IDLE_DISABLED_KEY,
              JSON.stringify(v)
            );
          } catch {}
          setIdleDisabled(v);
        }
        if (settings[LAUNCHER_SEARCH_ORDER_KEY] !== undefined) {
          const v = normalizeOrder(
            settings[LAUNCHER_SEARCH_ORDER_KEY],
            SEARCH_SECTIONS
          );
          try {
            localStorage.setItem(LAUNCHER_SEARCH_ORDER_KEY, JSON.stringify(v));
          } catch {}
          setSearchOrder(v);
        }
        if (settings[LAUNCHER_SEARCH_DISABLED_KEY] !== undefined) {
          const v = normalizeDisabled(
            settings[LAUNCHER_SEARCH_DISABLED_KEY],
            SEARCH_SECTIONS
          );
          try {
            localStorage.setItem(
              LAUNCHER_SEARCH_DISABLED_KEY,
              JSON.stringify(v)
            );
          } catch {}
          setSearchDisabled(v);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  // Listen to launcher-opened / launcher-focus / launcher-closed lifecycle events from Rust
  useEffect(() => {
    const scheduleFocus = () => {
      focusInput(false);
      requestAnimationFrame(() => focusInput(false));
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
      }
      focusTimerRef.current = window.setTimeout(() => {
        focusTimerRef.current = null;
        focusInput(false);
      }, 55);
    };

    const unlistenOpened = listen("launcher-opened", () => {
      requestIdRef.current += 1;
      setFileResults([]);
      onOpenedRef.current();
      setWebEngine(readWebEngine());
      setBrowserPath(readBrowserPath());
      setIdleOrder(readIdleOrder());
      setIdleDisabled(readIdleDisabled());
      setSearchOrder(readSearchOrder());
      setSearchDisabled(readSearchDisabled());
      setRecents(readRecents());
      setOpenSeq((seq) => seq + 1);
      fetchRunningApps().then((running) => setRunningApps(running));
      scheduleFocus();
    });

    const unlistenFocus = listen("launcher-focus", () => {
      scheduleFocus();
    });

    const unlistenClosed = listen("launcher-closed", () => {
      onClosedRef.current();
    });

    return () => {
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
        focusTimerRef.current = null;
      }
      unlistenOpened.then((fn) => fn());
      unlistenFocus.then((fn) => fn());
      unlistenClosed.then((fn) => fn());
    };
  }, [focusInput]);

  // Debounced file search (100ms) guarded by monotonic requestId
  useEffect(() => {
    const trimmed = query.trim();
    const isExplicitWeb = trimmed.startsWith("? ");
    if (
      trimmed.length < 2 ||
      isExplicitWeb ||
      searchDisabled.includes("files")
    ) {
      requestIdRef.current += 1;
      setFileResults([]);
      return;
    }

    const reqId = ++requestIdRef.current;
    const timer = window.setTimeout(() => {
      invoke<FileSearchResult[]>("search_files", { query: trimmed, limit: 5 })
        .then((res) => {
          if (reqId === requestIdRef.current) {
            setFileResults(Array.isArray(res) ? res.slice(0, 5) : []);
          }
        })
        .catch(() => {
          if (reqId === requestIdRef.current) {
            setFileResults([]);
          }
        });
    }, 100);

    return () => window.clearTimeout(timer);
  }, [query]);

  return {
    installedApps,
    systemTools,
    runningApps,
    recents,
    setRecents,
    fileResults,
    webEngine,
    browserPath,
    idleOrder,
    idleDisabled,
    searchOrder,
    searchDisabled,
    openSeq,
    langVersion,
  };
}

export function useLauncherIcons(items: LauncherItem[]) {
  const [icons, setIcons] = useState<Record<string, string | null>>({});
  const requestedIconsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Lazy-fetch app icons ONLY for currently rendered app rows
  useEffect(() => {
    for (const item of items) {
      if (item.kind !== "app") continue;
      const key = appKey(item.app);
      if (item.app.icon || requestedIconsRef.current.has(key)) continue;
      requestedIconsRef.current.add(key);

      invoke<string | null>("get_app_icon", {
        path: item.app.path,
        name: item.app.name,
        hwnd: item.app.hwnd ?? null,
      })
        .then((icon) => {
          if (mountedRef.current && icon) {
            setIcons((prev) => ({ ...prev, [key]: icon }));
          }
        })
        .catch(() => {
          // Leave fallback icon
        });
    }
  }, [items]);

  return icons;
}
