import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { motion, useAnimationControls, useReducedMotion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  AppWindow,
  Calculator,
  Calendar,
  Copy,
  ExternalLink,
  File,
  FileText,
  Folder,
  Globe,
  Lock,
  Mic,
  Monitor,
  Moon,
  RotateCw,
  Search,
  Settings,
  Shield,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useSettingsSync } from "../hooks/useSettingsSync";
import { localizeAppName, syncDocumentLang, useT } from "../i18n";
import {
  RECENTS_KEY,
  appKey,
  fetchRunningApps,
  isElevatableFile,
  loadInstalledApps,
  readRecents,
  recordRecent,
  scoreAppMatch,
} from "./engine/apps";
import { getBuiltinAppAliases } from "./engine/aliases";
import { normalizeTurkish } from "./engine/fuzzy";
import {
  loadSystemTools,
  partitionSystemTools,
  systemToolToSearchApp,
  type SystemToolEntry,
} from "./engine/systemTools";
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
import { evaluateExpression } from "./engine/calculator";
import { buildQuickCommands, matchQuickCommands } from "./engine/commands";
import { buildWebSearchUrl, detectDirectUrl } from "./engine/web";
import type {
  FileSearchResult,
  LauncherItem,
  QuickCommand,
  SearchApp,
  WebEngine,
} from "./types";

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "json",
  "ts",
  "tsx",
  "js",
  "jsx",
  "rs",
  "py",
  "toml",
  "yaml",
  "yml",
  "css",
  "html",
  "xml",
  "csv",
  "log",
  "ini",
  "cfg",
  "doc",
  "docx",
  "pdf",
]);

function normalizePath(p: string): string {
  return p.trim().toLowerCase().replace(/\//g, "\\");
}

function webEngineLabel(engine: WebEngine): string {
  return engine === "duckduckgo" ? "DuckDuckGo" : "Google";
}

async function copyToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fallback to execCommand below
    }
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    document.execCommand("copy");
  } finally {
    document.body.removeChild(textarea);
  }
}

function CommandIcon({ icon }: { icon: QuickCommand["icon"] }) {
  const props = { size: 16, strokeWidth: 2, "aria-hidden": true as const };
  switch (icon) {
    case "settings":
      return <Settings {...props} />;
    case "calendar":
      return <Calendar {...props} />;
    case "mic":
      return <Mic {...props} />;
    case "sparkles":
      return <Sparkles {...props} />;
    case "rotate":
      return <RotateCw {...props} />;
    case "activity":
      return <Activity {...props} />;
    case "monitor":
      return <Monitor {...props} />;
    case "lock":
      return <Lock {...props} />;
    case "moon":
      return <Moon {...props} />;
    case "trash":
      return <Trash2 {...props} />;
  }
}

function FileIcon({ file }: { file: FileSearchResult }) {
  if (file.is_dir) {
    return <Folder size={16} strokeWidth={2} aria-hidden="true" />;
  }
  const ext = file.extension?.toLowerCase() ?? "";
  if (TEXT_EXTENSIONS.has(ext)) {
    return <FileText size={16} strokeWidth={2} aria-hidden="true" />;
  }
  return <File size={16} strokeWidth={2} aria-hidden="true" />;
}

export function LauncherApp() {
  const t = useT();
  const reducedMotion = useReducedMotion();
  const cardControls = useAnimationControls();

  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [confirmId, setConfirmId] = useState<string | null>(null);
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
  const [idleDisabled, setIdleDisabled] = useState<IdleSectionId[]>(readIdleDisabled);
  const [searchOrder, setSearchOrder] = useState<SearchSectionId[]>(readSearchOrder);
  const [searchDisabled, setSearchDisabled] = useState<SearchSectionId[]>(readSearchDisabled);
  const [icons, setIcons] = useState<Record<string, string | null>>({});
  const [openSeq, setOpenSeq] = useState(0);
  const [langVersion, setLangVersion] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const requestIdRef = useRef(0);
  const requestedIconsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const focusTimerRef = useRef<number | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);

  const handleRowMouseMove = useCallback(
    (idx: number, e: MouseEvent<HTMLDivElement>) => {
      const last = lastPointerRef.current;
      if (last && last.x === e.clientX && last.y === e.clientY) return;
      lastPointerRef.current = { x: e.clientX, y: e.clientY };
      setSelectedIndex((prev) => (prev === idx ? prev : idx));
    },
    []
  );

  const focusInput = useCallback((selectAll = false) => {
    const el = inputRef.current;
    if (!el) return;
    if (document.activeElement !== el) {
      el.focus({ preventScroll: true });
    }
    if (selectAll && el.value.length > 0) {
      el.select();
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const commands = useMemo(() => buildQuickCommands(), []);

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
        localStorage.setItem(LAUNCHER_SEARCH_DISABLED_KEY, JSON.stringify(next));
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
          const v = normalizeOrder(settings[LAUNCHER_IDLE_ORDER_KEY], IDLE_SECTIONS);
          try { localStorage.setItem(LAUNCHER_IDLE_ORDER_KEY, JSON.stringify(v)); } catch {}
          setIdleOrder(v);
        }
        if (settings[LAUNCHER_IDLE_DISABLED_KEY] !== undefined) {
          const v = normalizeDisabled(settings[LAUNCHER_IDLE_DISABLED_KEY], IDLE_SECTIONS);
          try { localStorage.setItem(LAUNCHER_IDLE_DISABLED_KEY, JSON.stringify(v)); } catch {}
          setIdleDisabled(v);
        }
        if (settings[LAUNCHER_SEARCH_ORDER_KEY] !== undefined) {
          const v = normalizeOrder(settings[LAUNCHER_SEARCH_ORDER_KEY], SEARCH_SECTIONS);
          try { localStorage.setItem(LAUNCHER_SEARCH_ORDER_KEY, JSON.stringify(v)); } catch {}
          setSearchOrder(v);
        }
        if (settings[LAUNCHER_SEARCH_DISABLED_KEY] !== undefined) {
          const v = normalizeDisabled(settings[LAUNCHER_SEARCH_DISABLED_KEY], SEARCH_SECTIONS);
          try { localStorage.setItem(LAUNCHER_SEARCH_DISABLED_KEY, JSON.stringify(v)); } catch {}
          setSearchDisabled(v);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  // Animate card on open without remounting the input element
  useEffect(() => {
    if (reducedMotion) return;
    cardControls.set({ opacity: 0, scale: 0.992 });
    void cardControls.start({
      opacity: 1,
      scale: 1,
      transition: { duration: 0.085, ease: [0.23, 1, 0.32, 1] },
    });
  }, [openSeq, reducedMotion, cardControls]);

  // Keep search input focused whenever the launcher window gains native OS focus
  useEffect(() => {
    const onFocus = () => focusInput(false);
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        focusInput(false);
      }
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    focusInput(false);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [focusInput]);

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
      lastPointerRef.current = null;
      setQuery("");
      setFileResults([]);
      setConfirmId(null);
      setSelectedIndex(0);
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
      setConfirmId(null);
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
    if (trimmed.length < 2 || isExplicitWeb || searchDisabled.includes("files")) {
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

  // Merge installed apps with live running window state
  const mergedApps = useMemo(() => {
    const runningByKey = new Map<string, SearchApp>();
    const runningByPath = new Map<string, SearchApp>();
    for (const r of runningApps) {
      runningByKey.set(appKey(r), r);
      const norm = normalizePath(r.path);
      if (norm && !runningByPath.has(norm)) {
        runningByPath.set(norm, r);
      }
    }

    const seenKeys = new Set<string>();
    const merged: SearchApp[] = [];

    for (const app of installedApps) {
      const key = appKey(app);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      const runningMatch =
        runningByKey.get(key) ?? runningByPath.get(normalizePath(app.path));
      if (runningMatch) {
        seenKeys.add(appKey(runningMatch));
        merged.push({
          ...app,
          is_running: true,
          hwnd: runningMatch.hwnd,
          icon: app.icon ?? runningMatch.icon,
          executable: app.executable ?? runningMatch.executable,
          aliases: app.aliases,
        });
      } else {
        merged.push(app);
      }
    }

    for (const r of runningApps) {
      const key = appKey(r);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      merged.push(r);
    }

    return merged;
  }, [installedApps, runningApps]);

  const { availableSystemToolApps, systemToolAliasesByAppKey } = useMemo(() => {
    const { remaining, aliasesByAppKey } = partitionSystemTools(
      systemTools,
      mergedApps,
      localizeAppName
    );
    return {
      availableSystemToolApps: remaining.map((tool) => systemToolToSearchApp(tool, t)),
      systemToolAliasesByAppKey: aliasesByAppKey,
    };
  }, [systemTools, mergedApps, t, langVersion]);

  // Build unified LauncherItem list honoring user-configured section order & toggles
  const { items, idleHeaders } = useMemo(() => {
    const trimmed = query.trim();

    if (!trimmed) {
      const byKey = new Map<string, SearchApp>();
      for (const app of mergedApps) {
        byKey.set(appKey(app), app);
      }
      for (const toolApp of availableSystemToolApps) {
        const key = appKey(toolApp);
        if (!byKey.has(key)) {
          byKey.set(key, toolApp);
        }
      }

      const list: LauncherItem[] = [];
      const headers: Record<number, string> = {};
      const seen = new Set<string>();
      const seenPaths = new Set<string>();

      for (const section of idleOrder) {
        if (idleDisabled.includes(section)) continue;
        if (list.length >= 8) break;
        const startIdx = list.length;

        if (section === "recents") {
          let recentCount = 0;
          for (const key of recents) {
            if (recentCount >= 5 || list.length >= 8) break;
            const app = byKey.get(key);
            if (!app || seen.has(key)) continue;
            const norm = normalizePath(app.path);
            const dedupPath = app.args
              ? `${norm}\u0000${app.args.trim().toLowerCase()}`
              : norm;
            if (dedupPath && seenPaths.has(dedupPath)) continue;
            seen.add(key);
            if (dedupPath) seenPaths.add(dedupPath);
            list.push({ kind: "app", id: `app:${key}`, app });
            recentCount++;
          }
          if (list.length > startIdx) {
            headers[startIdx] = "launcher.section.recents";
          }
        } else if (section === "running") {
          for (const r of runningApps) {
            if (list.length >= 8) break;
            const key = appKey(r);
            const norm = normalizePath(r.path);
            if (seen.has(key) || (norm && seenPaths.has(norm))) continue;
            seen.add(key);
            if (norm) seenPaths.add(norm);
            const app = byKey.get(key) ?? r;
            list.push({ kind: "app", id: `app:${key}`, app });
          }
          if (list.length > startIdx) {
            headers[startIdx] = "launcher.section.running";
          }
        }
      }

      return { items: list, idleHeaders: headers };
    }

    const list: LauncherItem[] = [];
    const isExplicitWeb = trimmed.startsWith("? ");
    const explicitWebQuery = isExplicitWeb ? trimmed.slice(2).trim() : "";
    const webEnabled = !searchDisabled.includes("web");

    if (webEnabled && isExplicitWeb && explicitWebQuery.length > 0) {
      list.push({
        kind: "web",
        id: `web:${webEngine}:${explicitWebQuery}`,
        query: explicitWebQuery,
        engine: webEngine,
        url: buildWebSearchUrl(explicitWebQuery, webEngine),
      });
    }

    const recentSet = new Set(recents);

    for (const section of searchOrder) {
      if (searchDisabled.includes(section)) continue;

      switch (section) {
        case "calculator": {
          const calcValue = evaluateExpression(trimmed);
          if (calcValue !== null) {
            list.push({
              kind: "calculator",
              id: "calc",
              expression: trimmed,
              value: calcValue,
            });
          }
          break;
        }
        case "apps": {
          const scoredApps: { app: SearchApp; score: number }[] = [];
          const commandsEnabled = !searchDisabled.includes("commands");
          const isTaskManagerApp = (app: SearchApp, localized: string): boolean => {
            if (app.executable?.trim().toLowerCase() === "taskmgr.exe") {
              return true;
            }
            const normName = normalizeTurkish(app.name).trim();
            if (normName === "task manager" || normName === "gorev yoneticisi") {
              return true;
            }
            if (localized && localized !== app.name) {
              const normLocalized = normalizeTurkish(localized).trim();
              if (normLocalized === "task manager" || normLocalized === "gorev yoneticisi") {
                return true;
              }
            }
            return false;
          };

          const scoreCandidate = (
            app: SearchApp,
            includeBuiltinAliases: boolean
          ) => {
            const localized = localizeAppName(app.name);
            if (includeBuiltinAliases && commandsEnabled && isTaskManagerApp(app, localized)) {
              return;
            }
            const extra = includeBuiltinAliases
              ? [
                  ...getBuiltinAppAliases(app, localized),
                  ...(systemToolAliasesByAppKey.get(appKey(app)) ?? []),
                ]
              : undefined;
            const baseScore = scoreAppMatch(app, trimmed, localized, extra);
            if (baseScore <= 0) return;
            const bonus =
              (app.is_running ? 15 : 0) + (recentSet.has(appKey(app)) ? 10 : 0);
            scoredApps.push({ app, score: baseScore + bonus });
          };

          for (const app of mergedApps) {
            scoreCandidate(app, true);
          }
          for (const toolApp of availableSystemToolApps) {
            scoreCandidate(toolApp, false);
          }

          scoredApps.sort(
            (a, b) => b.score - a.score || a.app.name.localeCompare(b.app.name)
          );
          for (const entry of scoredApps.slice(0, 6)) {
            list.push({
              kind: "app",
              id: `app:${appKey(entry.app)}`,
              app: entry.app,
            });
          }
          break;
        }
        case "commands": {
          const matchedCommands = matchQuickCommands(commands, trimmed, t).slice(
            0,
            3
          );
          for (const match of matchedCommands) {
            list.push({
              kind: "command",
              id: `cmd:${match.command.id}`,
              command: match.command,
              label: match.label,
            });
          }
          break;
        }
        case "files": {
          for (const file of fileResults.slice(0, 5)) {
            list.push({
              kind: "file",
              id: `file:${file.path}`,
              file,
            });
          }
          break;
        }
        case "web": {
          const directUrl = detectDirectUrl(trimmed);
          if (directUrl !== null) {
            list.push({
              kind: "url",
              id: `url:${directUrl}`,
              url: directUrl,
              display: trimmed,
            });
          }
          if (!isExplicitWeb && (directUrl === null || list.length < 4)) {
            list.push({
              kind: "web",
              id: `web:${webEngine}:${trimmed}`,
              query: trimmed,
              engine: webEngine,
              url: buildWebSearchUrl(trimmed, webEngine),
            });
          }
          break;
        }
      }
    }

    return { items: list, idleHeaders: {} as Record<number, string> };
  }, [
    query,
    mergedApps,
    availableSystemToolApps,
    systemToolAliasesByAppKey,
    runningApps,
    recents,
    commands,
    fileResults,
    webEngine,
    idleOrder,
    idleDisabled,
    searchOrder,
    searchDisabled,
    t,
    langVersion,
  ]);

  // Reset selection & confirmation when query changes
  useEffect(() => {
    setSelectedIndex(0);
    setConfirmId(null);
  }, [query]);

  // Clamp selection index if list shrinks
  useEffect(() => {
    setSelectedIndex((prev) => {
      if (items.length === 0) return 0;
      return prev >= items.length ? items.length - 1 : prev;
    });
  }, [items.length]);

  // Clear pending confirmation if selection moves away
  useEffect(() => {
    if (confirmId && items[selectedIndex]?.id !== confirmId) {
      setConfirmId(null);
    }
  }, [selectedIndex, items, confirmId]);

  // Scroll selected item into view
  useEffect(() => {
    const container = listRef.current;
    if (!container) return;
    const selectedEl = container.querySelector<HTMLElement>(
      '[data-selected="true"]'
    );
    selectedEl?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, items]);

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

  const hideLauncher = useCallback(() => {
    invoke("hide_launcher").catch(() => {});
  }, []);

  const activateItem = useCallback(
    async (
      item: LauncherItem,
      opts: { ctrl: boolean; shift: boolean; admin?: boolean } = {
        ctrl: false,
        shift: false,
      }
    ) => {
      const asAdmin = Boolean(opts.admin || (opts.ctrl && opts.shift));
      switch (item.kind) {
        case "calculator": {
          await copyToClipboard(item.value);
          hideLauncher();
          return;
        }
        case "url":
        case "web": {
          try {
            await invoke("open_web_url", {
              url: item.url,
              browserPath: browserPath || null,
            });
          } catch {
            try {
              await openUrl(item.url);
            } catch {
              // Ignore opener error
            }
          }
          hideLauncher();
          return;
        }
        case "app": {
          recordRecent(item.app);
          setRecents(readRecents());
          if (asAdmin) {
            hideLauncher();
            await invoke("launch_as_admin", {
              appPath: item.app.path,
              appName: item.app.name,
              args: item.app.args ?? null,
            }).catch(() => {});
            return;
          }
          if (opts.ctrl || opts.shift) {
            await invoke("launch_new_instance", {
              appPath: item.app.path,
              appName: item.app.name,
              args: item.app.args ?? null,
            }).catch(() => {});
          } else if (item.app.is_running && typeof item.app.hwnd === "number") {
            await invoke("focus_window", { hwnd: item.app.hwnd }).catch(
              () => {}
            );
          } else {
            await invoke("open_app", {
              appName: item.app.path,
              args: item.app.args ?? null,
            }).catch(() => {});
          }
          hideLauncher();
          return;
        }
        case "command": {
          if (item.command.confirmRequired && confirmId !== item.id) {
            setConfirmId(item.id);
            return;
          }
          setConfirmId(null);
          hideLauncher();
          try {
            await item.command.run();
          } catch {
            // Ignore command error
          }
          return;
        }
        case "file": {
          if (asAdmin && isElevatableFile(item.file)) {
            hideLauncher();
            await invoke("open_file_path", {
              path: item.file.path,
              revealInFolder: false,
              runAsAdmin: true,
            }).catch(() => {});
            return;
          }
          await invoke("open_file_path", {
            path: item.file.path,
            revealInFolder: opts.ctrl && !opts.shift,
            runAsAdmin: false,
          }).catch(() => {});
          hideLauncher();
          return;
        }
      }
    },
    [browserPath, confirmId, hideLauncher]
  );

  useEffect(() => {
    const onWindowKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.isComposing) return;

      if (e.key === "ArrowDown" || (e.key === "Tab" && !e.shiftKey)) {
        e.preventDefault();
        if (items.length > 0) {
          setSelectedIndex((prev) => (prev + 1) % items.length);
        }
        return;
      }

      if (e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey)) {
        e.preventDefault();
        if (items.length > 0) {
          setSelectedIndex((prev) => (prev - 1 + items.length) % items.length);
        }
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        if (confirmId !== null) {
          setConfirmId(null);
        } else {
          hideLauncher();
        }
        return;
      }

      if (e.key === "Enter") {
        e.preventDefault();
        const selected = items[selectedIndex];
        if (!selected) return;
        const ctrl = e.ctrlKey || e.metaKey;
        void activateItem(selected, {
          ctrl,
          shift: e.shiftKey,
          admin: ctrl && e.shiftKey,
        });
        return;
      }

      if (
        document.activeElement !== inputRef.current &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        if (e.key.length === 1) {
          e.preventDefault();
          focusInput(false);
          setQuery((prev) => prev + e.key);
        } else if (e.key === "Backspace") {
          e.preventDefault();
          focusInput(false);
          setQuery((prev) => prev.slice(0, -1));
        }
      }
    };

    const onWindowKeyUp = (e: globalThis.KeyboardEvent) => {
      // Prevent bare Alt release (from Alt+Space) from activating Chromium's menu-focus mode
      if (e.key === "Alt" && !e.ctrlKey) {
        e.preventDefault();
      }
    };

    window.addEventListener("keydown", onWindowKeyDown);
    window.addEventListener("keyup", onWindowKeyUp);
    return () => {
      window.removeEventListener("keydown", onWindowKeyDown);
      window.removeEventListener("keyup", onWindowKeyUp);
    };
  }, [items, selectedIndex, confirmId, hideLauncher, activateItem, focusInput]);

  const handleRootMouseDown = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      if (e.target === e.currentTarget) {
        hideLauncher();
      }
    },
    [hideLauncher]
  );

  const selectedItem = items[selectedIndex] ?? null;
  const isIdle = query.trim().length === 0;

  return (
    <div
      className="launcher-root"
      onMouseDown={handleRootMouseDown}
    >
      <motion.div
        className="launcher-card"
        role="dialog"
        aria-label="Fern Quick Launcher"
        onMouseDown={(e) => {
          if (e.target !== inputRef.current) e.preventDefault();
        }}
        initial={
          reducedMotion ? false : { opacity: 0, scale: 0.992 }
        }
        animate={reducedMotion ? { opacity: 1, scale: 1 } : cardControls}
      >
        <div className="launcher-search-row">
          <Search
            className="launcher-search-icon"
            size={17}
            strokeWidth={1.9}
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            className="launcher-input"
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("launcher.placeholder")}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            aria-autocomplete="list"
            aria-controls="launcher-results-list"
            aria-activedescendant={
              selectedItem ? `launcher-option-${selectedIndex}` : undefined
            }
          />
          {query.length > 0 && (
            <button
              type="button"
              className="launcher-clear-btn"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label={t("launcher.clearSearch")}
            >
              <X size={14} strokeWidth={2.2} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            className="launcher-esc-pill"
            onClick={hideLauncher}
            title={t("launcher.hint.close")}
            aria-label={t("launcher.hint.close")}
          >
            ESC
          </button>
        </div>

        <div
          id="launcher-results-list"
          ref={listRef}
          className="launcher-list"
          role="listbox"
        >
          {items.length === 0 ? (
            <div className="launcher-empty">
              {isIdle ? t("launcher.emptyIdle") : t("launcher.emptyState")}
            </div>
          ) : (
            items.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              const isConfirming =
                item.kind === "command" && confirmId === item.id;

              const idleHeaderKey = isIdle ? idleHeaders[idx] : undefined;

              return (
                <div key={item.id} className="launcher-row-group">
                  {idleHeaderKey && (
                    <div className="launcher-section-label">
                      {t(idleHeaderKey)}
                    </div>
                  )}

                  {item.kind === "calculator" ? (
                    <div
                      id={`launcher-option-${idx}`}
                      role="option"
                      aria-selected={isSelected}
                      data-selected={isSelected ? "true" : undefined}
                      className={`launcher-row launcher-calc-row${
                        isSelected ? " is-selected" : ""
                      }`}
                      onMouseMove={(e) => handleRowMouseMove(idx, e)}
                      onClick={() => void activateItem(item)}
                    >
                      <div className="launcher-icon-box launcher-icon-calc">
                        <Calculator size={16} strokeWidth={2} aria-hidden="true" />
                      </div>
                      <div className="launcher-row-text launcher-calc-text">
                        <span className="launcher-calc-value">
                          = {item.value}
                        </span>
                        <span className="launcher-row-sub">
                          {item.expression}
                        </span>
                      </div>
                      <span className="launcher-badge launcher-badge-accent">
                        <Copy size={11} strokeWidth={2.2} aria-hidden="true" />
                        {t("launcher.badge.copy")}
                      </span>
                    </div>
                  ) : item.kind === "app" ? (
                    (() => {
                      const key = appKey(item.app);
                      const iconSrc = item.app.icon ?? icons[key] ?? null;
                      const displayName = localizeAppName(item.app.name);
                      return (
                        <div
                          id={`launcher-option-${idx}`}
                          role="option"
                          aria-selected={isSelected}
                          data-selected={isSelected ? "true" : undefined}
                          className={`launcher-row${
                            isSelected ? " is-selected" : ""
                          }`}
                          onMouseMove={(e) => handleRowMouseMove(idx, e)}
                          onClick={(e) =>
                            void activateItem(item, {
                              ctrl: e.ctrlKey || e.metaKey,
                              shift: e.shiftKey,
                            })
                          }
                        >
                          <div
                            className={`launcher-icon-box${
                              iconSrc ? " launcher-icon-app" : ""
                            }`}
                          >
                            {iconSrc ? (
                              <img
                                className="launcher-app-icon"
                                src={iconSrc}
                                alt=""
                                draggable={false}
                              />
                            ) : (
                              <AppWindow
                                size={16}
                                strokeWidth={2}
                                aria-hidden="true"
                              />
                            )}
                          </div>
                          <div className="launcher-row-text">
                            <span className="launcher-row-title">
                              {displayName}
                            </span>
                          </div>
                          <button
                            type="button"
                            tabIndex={-1}
                            className="launcher-admin-btn"
                            title={t("launcher.action.runAsAdmin")}
                            aria-label={t("launcher.action.runAsAdmin")}
                            onClick={(e) => {
                              e.stopPropagation();
                              void activateItem(item, {
                                ctrl: true,
                                shift: true,
                                admin: true,
                              });
                            }}
                          >
                            <Shield
                              size={13}
                              strokeWidth={2.1}
                              aria-hidden="true"
                            />
                          </button>
                          <span
                            className={`launcher-badge${
                              item.app.is_running ? " is-running" : ""
                            }`}
                          >
                            {item.app.is_running && (
                              <span
                                className="launcher-running-dot"
                                aria-hidden="true"
                              />
                            )}
                            {item.app.is_running
                              ? t("launcher.badge.running")
                              : t("launcher.badge.app")}
                          </span>
                        </div>
                      );
                    })()
                  ) : item.kind === "command" ? (
                    <div
                      id={`launcher-option-${idx}`}
                      role="option"
                      aria-selected={isSelected}
                      data-selected={isSelected ? "true" : undefined}
                      className={`launcher-row${
                        isSelected ? " is-selected" : ""
                      }${isConfirming ? " is-confirm" : ""}`}
                      onMouseMove={(e) => handleRowMouseMove(idx, e)}
                      onClick={() => void activateItem(item)}
                    >
                      <div
                        className={`launcher-icon-box${
                          isConfirming ? " launcher-icon-confirm" : ""
                        }`}
                      >
                        {isConfirming ? (
                          <AlertTriangle
                            size={16}
                            strokeWidth={2}
                            aria-hidden="true"
                          />
                        ) : (
                          <CommandIcon icon={item.command.icon} />
                        )}
                      </div>
                      <div className="launcher-row-text">
                        <span className="launcher-row-title">{item.label}</span>
                        {isConfirming && (
                          <span className="launcher-row-sub launcher-confirm-sub">
                            {t("launcher.confirm.prompt")}
                          </span>
                        )}
                      </div>
                      <span
                        className={`launcher-badge${
                          isConfirming ? " is-confirm" : ""
                        }`}
                      >
                        {isConfirming
                          ? t("launcher.hint.confirm")
                          : t("launcher.badge.command")}
                      </span>
                    </div>
                  ) : item.kind === "file" ? (
                    <div
                      id={`launcher-option-${idx}`}
                      role="option"
                      aria-selected={isSelected}
                      data-selected={isSelected ? "true" : undefined}
                      className={`launcher-row${
                        isSelected ? " is-selected" : ""
                      }`}
                      onMouseMove={(e) => handleRowMouseMove(idx, e)}
                      onClick={(e) =>
                        void activateItem(item, {
                          ctrl: e.ctrlKey || e.metaKey,
                          shift: e.shiftKey,
                        })
                      }
                    >
                      <div className="launcher-icon-box">
                        <FileIcon file={item.file} />
                      </div>
                      <div className="launcher-row-text">
                        <span className="launcher-row-title">
                          {item.file.name}
                        </span>
                        <span className="launcher-row-sub">
                          {item.file.parent_dir}
                        </span>
                      </div>
                      {isElevatableFile(item.file) && (
                        <button
                          type="button"
                          tabIndex={-1}
                          className="launcher-admin-btn"
                          title={t("launcher.action.runAsAdmin")}
                          aria-label={t("launcher.action.runAsAdmin")}
                          onClick={(e) => {
                            e.stopPropagation();
                            void activateItem(item, {
                              ctrl: true,
                              shift: true,
                              admin: true,
                            });
                          }}
                        >
                          <Shield
                            size={13}
                            strokeWidth={2.1}
                            aria-hidden="true"
                          />
                        </button>
                      )}
                      <span className="launcher-badge">
                        {item.file.is_dir
                          ? t("launcher.badge.folder")
                          : t("launcher.badge.file")}
                      </span>
                    </div>
                  ) : item.kind === "url" ? (
                    <div
                      id={`launcher-option-${idx}`}
                      role="option"
                      aria-selected={isSelected}
                      data-selected={isSelected ? "true" : undefined}
                      className={`launcher-row${
                        isSelected ? " is-selected" : ""
                      }`}
                      onMouseMove={(e) => handleRowMouseMove(idx, e)}
                      onClick={() => void activateItem(item)}
                    >
                      <div className="launcher-icon-box">
                        <ExternalLink
                          size={16}
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                      </div>
                      <div className="launcher-row-text">
                        <span className="launcher-row-title">
                          {item.display}
                        </span>
                        <span className="launcher-row-sub">
                          {t("launcher.url.open")}
                        </span>
                      </div>
                      <span className="launcher-badge">
                        {t("launcher.badge.url")}
                      </span>
                    </div>
                  ) : (
                    <div
                      id={`launcher-option-${idx}`}
                      role="option"
                      aria-selected={isSelected}
                      data-selected={isSelected ? "true" : undefined}
                      className={`launcher-row${
                        isSelected ? " is-selected" : ""
                      }`}
                      onMouseMove={(e) => handleRowMouseMove(idx, e)}
                      onClick={() => void activateItem(item)}
                    >
                      <div className="launcher-icon-box">
                        <Globe size={16} strokeWidth={2} aria-hidden="true" />
                      </div>
                      <div className="launcher-row-text">
                        <span className="launcher-row-title">
                          {t("launcher.web.searchWith", {
                            engine: webEngineLabel(item.engine),
                            query: item.query,
                          })}
                        </span>
                      </div>
                      <span className="launcher-badge">
                        {t("launcher.badge.web")}
                      </span>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="launcher-footer">
          <div className="launcher-footer-group">
            {items.length > 0 && (
              <span className="launcher-hint">
                <span className="launcher-kbd-group">
                  <kbd>↑</kbd>
                  <kbd>↓</kbd>
                </span>
                <span>{t("launcher.hint.navigate")}</span>
              </span>
            )}
          </div>

          <div className="launcher-footer-group">
            {selectedItem && confirmId === selectedItem.id ? (
              <span className="launcher-hint is-primary">
                <kbd>↵</kbd>
                <span>{t("launcher.hint.confirm")}</span>
              </span>
            ) : selectedItem?.kind === "calculator" ? (
              <span className="launcher-hint is-primary">
                <kbd>↵</kbd>
                <span>{t("launcher.hint.copy")}</span>
              </span>
            ) : selectedItem?.kind === "file" ? (
              <>
                <span className="launcher-hint is-primary">
                  <kbd>↵</kbd>
                  <span>{t("launcher.hint.open")}</span>
                </span>
                <span className="launcher-hint">
                  <span className="launcher-kbd-group">
                    <kbd>Ctrl</kbd>
                    <kbd>↵</kbd>
                  </span>
                  <span>{t("launcher.hint.showInFolder")}</span>
                </span>
                {isElevatableFile(selectedItem.file) && (
                  <span className="launcher-hint">
                    <span className="launcher-kbd-group">
                      <kbd>Ctrl</kbd>
                      <kbd>Shift</kbd>
                      <kbd>↵</kbd>
                    </span>
                    <span>{t("launcher.hint.runAsAdmin")}</span>
                  </span>
                )}
              </>
            ) : selectedItem?.kind === "app" ? (
              <>
                <span className="launcher-hint is-primary">
                  <kbd>↵</kbd>
                  <span>
                    {selectedItem.app.is_running
                      ? t("launcher.hint.focus")
                      : t("launcher.hint.open")}
                  </span>
                </span>
                <span className="launcher-hint">
                  <span className="launcher-kbd-group">
                    <kbd>Ctrl</kbd>
                    <kbd>↵</kbd>
                  </span>
                  <span>{t("launcher.hint.newWindow")}</span>
                </span>
                <span className="launcher-hint">
                  <span className="launcher-kbd-group">
                    <kbd>Ctrl</kbd>
                    <kbd>Shift</kbd>
                    <kbd>↵</kbd>
                  </span>
                  <span>{t("launcher.hint.runAsAdmin")}</span>
                </span>
              </>
            ) : selectedItem?.kind === "command" ? (
              <span className="launcher-hint is-primary">
                <kbd>↵</kbd>
                <span>{t("launcher.hint.run")}</span>
              </span>
            ) : selectedItem?.kind === "url" || selectedItem?.kind === "web" ? (
              <span className="launcher-hint is-primary">
                <kbd>↵</kbd>
                <span>{t("launcher.hint.openBrowser")}</span>
              </span>
            ) : null}
          </div>
        </div>
      </motion.div>
    </div>
  );
}
