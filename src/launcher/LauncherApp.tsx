import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { motion, useAnimationControls, useReducedMotion } from "framer-motion";
import { Search, X } from "lucide-react";
import { applyBackdrop } from "../backdrop";
import { useLiveGlass } from "../hooks/useLiveGlass";
import { localizeAppName, useT } from "../i18n";
import { LauncherFooter } from "./components/LauncherFooter";
import { LauncherRow, type ActivateOpts } from "./components/LauncherRow";
import { isElevatableFile, readRecents, recordRecent } from "./engine/apps";
import { buildQuickCommands } from "./engine/commands";
import {
  buildLauncherResults,
  copyToClipboard,
  mergeInstalledAndRunningApps,
} from "./engine/results";
import {
  partitionSystemTools,
  systemToolToSearchApp,
} from "./engine/systemTools";
import type { LauncherItem } from "./types";
import { useLauncherData, useLauncherIcons } from "./useLauncherData";

export function LauncherApp() {
  const t = useT();
  const reducedMotion = useReducedMotion();
  const cardControls = useAnimationControls();

  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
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

  const commands = useMemo(() => buildQuickCommands(), []);

  const {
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
  } = useLauncherData({
    query,
    focusInput,
    onOpened: () => {
      lastPointerRef.current = null;
      setQuery("");
      setConfirmId(null);
      setSelectedIndex(0);
    },
    onClosed: () => {
      setConfirmId(null);
    },
  });

  useLiveGlass({ hostRef: cardRef, scale: 1, shown: true, fullscreen: false });

  // Each opening can be on another monitor, with its own wallpaper and place on it
  useEffect(() => {
    if (openSeq > 0) void applyBackdrop(document.documentElement, localStorage.getItem("fern-theme-style") || "solid");
  }, [openSeq]);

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

  // Merge installed apps with live running window state
  const mergedApps = useMemo(
    () => mergeInstalledAndRunningApps(installedApps, runningApps),
    [installedApps, runningApps]
  );

  const { availableSystemToolApps, systemToolAliasesByAppKey } = useMemo(() => {
    const { remaining, aliasesByAppKey } = partitionSystemTools(
      systemTools,
      mergedApps,
      localizeAppName
    );
    return {
      availableSystemToolApps: remaining.map((tool) =>
        systemToolToSearchApp(tool, t)
      ),
      systemToolAliasesByAppKey: aliasesByAppKey,
    };
  }, [systemTools, mergedApps, t, langVersion]);

  // Build unified LauncherItem list honoring user-configured section order & toggles
  const { items, idleHeaders } = useMemo(
    () =>
      buildLauncherResults({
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
      }),
    [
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
    ]
  );

  const icons = useLauncherIcons(items);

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

  const hideLauncher = useCallback(() => {
    invoke("hide_launcher").catch(() => {});
  }, []);

  const activateItem = useCallback(
    async (
      item: LauncherItem,
      opts: ActivateOpts = {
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
          } else if (
            item.app.is_running &&
            typeof item.app.hwnd === "number"
          ) {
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
    [browserPath, confirmId, hideLauncher, setRecents]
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
    <div className="launcher-root" onMouseDown={handleRootMouseDown}>
      <motion.div
        ref={cardRef}
        className="launcher-card"
        role="dialog"
        aria-label="Fern Quick Launcher"
        onMouseDown={(e) => {
          if (e.target !== inputRef.current) e.preventDefault();
        }}
        initial={reducedMotion ? false : { opacity: 0, scale: 0.992 }}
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
            items.map((item, idx) => (
              <LauncherRow
                key={item.id}
                item={item}
                idx={idx}
                isSelected={idx === selectedIndex}
                isConfirming={item.kind === "command" && confirmId === item.id}
                idleHeaderKey={isIdle ? idleHeaders[idx] : undefined}
                icons={icons}
                t={t}
                onRowMouseMove={handleRowMouseMove}
                onActivate={activateItem}
              />
            ))
          )}
        </div>

        <LauncherFooter
          hasItems={items.length > 0}
          selectedItem={selectedItem}
          confirmId={confirmId}
          t={t}
        />
      </motion.div>
    </div>
  );
}
