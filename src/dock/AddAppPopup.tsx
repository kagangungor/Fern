import type React from 'react';
import { useState, useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import { AppWindow, Check, FolderOpen, Plus, Search, X } from 'lucide-react';
import { useT, localizeAppName } from '../i18n';
import type { AppInfo } from './types';
import { itemKey, isSameApp } from './identity';

let cachedInstalledApps: AppInfo[] | null = null;

export function AddAppPopup({
  onClose,
  onAdd,
  containerRef,
  scale,
  runningApps,
  pinned,
  bottom,
  isPickingProgramRef,
}: {
  onClose: () => void;
  onAdd: (app: AppInfo) => void;
  containerRef: React.RefObject<HTMLDivElement | null>;
  scale: number;
  runningApps: AppInfo[];
  pinned: AppInfo[];
  bottom: number;
  isPickingProgramRef?: React.MutableRefObject<boolean>;
}) {
  const t = useT();
  const reducedMotion = useReducedMotion();
  const [apps, setApps] = useState<AppInfo[]>(() => cachedInstalledApps ?? []);

  const handleBrowse = async () => {
    if (isPickingProgramRef) isPickingProgramRef.current = true;
    try {
      const picked = await invoke<[string, string] | null>("pick_program");
      if (picked) {
        onAdd({ name: picked[0], path: picked[1], icon: null, is_running: false });
      }
    } catch (e) {
      console.error("Failed to pick program:", e);
    } finally {
      setTimeout(() => {
        if (isPickingProgramRef) isPickingProgramRef.current = false;
      }, 500);
    }
  };
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [loading, setLoading] = useState(() => cachedInstalledApps === null);
  const [listIcons, setListIcons] = useState<Record<string, string>>({});
  const listIconsRef = useRef(listIcons);
  listIconsRef.current = listIcons;
  const attemptedPathsRef = useRef<Set<string>>(new Set());
  const popupAliveRef = useRef(true);
  useEffect(() => {
    popupAliveRef.current = true;
    return () => {
      popupAliveRef.current = false;
    };
  }, []);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const selectionSourceRef = useRef<"keyboard" | "mouse">("keyboard");
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(false);
  const focusReadyRef = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 150);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    invoke('set_window_keyboard_focus', { enabled: true })
      .catch(() => {})
      .finally(() => {
        inputRef.current?.focus();
        settleTimer = setTimeout(() => {
          focusReadyRef.current = true;
        }, 120);
      });
    return () => {
      clearTimeout(settleTimer);
      focusReadyRef.current = false;
      invoke('set_window_keyboard_focus', { enabled: false }).catch(() => {});
    };
  }, []);

  // Reset selection when search changes
  useEffect(() => {
    setSelectedIndex(0);
  }, [debouncedSearch]);

  // Running apps that aren't pinned: already in memory, so the default view is instant.
  // Matching is fuzzy, a pinned .lnk and its running .exe are the same app.
  const runningSuggestions = useMemo(
    () => runningApps.filter((a) => a.path !== "start" && !pinned.some((p) => isSameApp(p, a))),
    [runningApps, pinned]
  );

  const flat = useMemo(() => {
    const s = debouncedSearch.trim().toLowerCase();
    // No query: running apps first, then everything installed, minus what's pinned.
    // The backend already drops helper entries.
    if (!s) {
      const runningIds = new Set(runningSuggestions.map((a) => itemKey(a)));
      const rest = apps
        .filter(
          (a) =>
            a.path !== "start" &&
            !pinned.some((p) => isSameApp(p, a)) &&
            !runningIds.has(itemKey(a))
        )
        .slice(0, 60);
      return [...runningSuggestions, ...rest];
    }
    const starts: AppInfo[] = [];
    const contains: AppInfo[] = [];
    const candidates: AppInfo[] = [...apps];
    for (const r of runningApps) {
      if (r.path === "start") continue;
      if (!candidates.some((a) => isSameApp(a, r))) {
        candidates.push(r);
      }
    }
    for (const a of candidates) {
      // Search covers pinned apps too.
      if (a.path === "start") continue;
      const n = a.name.toLowerCase();
      const loc = localizeAppName(a.name).toLowerCase();
      if (n.startsWith(s) || loc.startsWith(s)) starts.push(a);
      else if (n.includes(s) || loc.includes(s)) contains.push(a);
    }
    const byName = (x: AppInfo, y: AppInfo) => x.name.localeCompare(y.name);
    starts.sort(byName);
    contains.sort(byName);
    return [...starts, ...contains].slice(0, 50);
  }, [apps, debouncedSearch, pinned, runningApps, runningSuggestions]);

  // Keep selection in range as results narrow.
  useEffect(() => {
    setSelectedIndex((i) => Math.min(i, Math.max(0, flat.length - 1)));
  }, [flat.length]);

  // Scroll on keyboard nav only, doing it on mount or mouse hover yanks the list.
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    if (selectionSourceRef.current !== "keyboard") return;
    if (!listRef.current) return;
    const row = listRef.current.querySelector(
      `[data-idx="${selectedIndex}"]`
    ) as HTMLElement | null;
    if (row) row.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  useEffect(() => {
    const load = async () => {
      try {
        const res = await invoke<AppInfo[]>("get_installed_apps");
        const sorted = res.sort((a, b) => a.name.localeCompare(b.name));
        cachedInstalledApps = sorted;
        setApps(sorted);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        selectionSourceRef.current = "keyboard";
        setSelectedIndex((i) => Math.min(i + 1, flat.length - 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        selectionSourceRef.current = "keyboard";
        setSelectedIndex((i) => Math.max(i - 1, 0));
      } else if (e.key === "Enter") {
        e.preventDefault();
        const target = flat[selectedIndex];
        if (!target) return;
        // Already on the dock: just dismiss, never pin twice.
        if (pinned.some((p) => isSameApp(p, target))) onClose();
        else onAdd(target);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, flat, selectedIndex, onAdd, pinned]);

  useEffect(() => {
    const handleMouseDown = (e: MouseEvent) => {
      const popup = containerRef.current;
      if (popup && !popup.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleBlur = () => {
      if (!focusReadyRef.current || isPickingProgramRef?.current) return;
      onClose();
    };
    window.addEventListener("blur", handleBlur);
    document.addEventListener("mousedown", handleMouseDown, true);
    return () => {
      window.removeEventListener("blur", handleBlur);
      document.removeEventListener("mousedown", handleMouseDown, true);
    };
  }, [onClose, containerRef, isPickingProgramRef]);

  // Lazy-load icons as rows enter (or approach) the visible scroll viewport.
  useEffect(() => {
    const root = listRef.current;
    if (!root || loading || flat.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const targets: AppInfo[] = [];
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const idxStr = (entry.target as HTMLElement).dataset.idx;
          if (idxStr === undefined) continue;
          const app = flat[Number(idxStr)];
          observer.unobserve(entry.target);
          if (!app || app.icon || listIconsRef.current[app.path] || attemptedPathsRef.current.has(app.path)) {
            continue;
          }
          attemptedPathsRef.current.add(app.path);
          targets.push(app);
        }
        if (targets.length === 0) return;

        Promise.all(
          targets.map(async (app) => {
            try {
              const icon = await invoke<string | null>("get_app_icon", { path: app.path, name: app.name, args: app.args || null });
              return [app.path, icon] as const;
            } catch (err) {
              console.error(err);
              return [app.path, null] as const;
            }
          })
        ).then((pairs) => {
          if (!popupAliveRef.current) return;
          const batch: Record<string, string> = {};
          for (const [path, icon] of pairs) if (icon) batch[path] = icon;
          if (Object.keys(batch).length > 0) setListIcons((prev) => ({ ...prev, ...batch }));
        });
      },
      { root, rootMargin: "200px 0px" }
    );

    const rows = root.querySelectorAll<HTMLElement>("[data-idx]");
    rows.forEach((row) => observer.observe(row));

    return () => observer.disconnect();
  }, [flat, loading]);

  const selectedApp = flat[selectedIndex];
  const selectedAlreadyPinned = selectedApp
    ? pinned.some((p) => isSameApp(p, selectedApp))
    : false;

  return (
    <div className="add-popup-anchor" style={{ zoom: scale, bottom, '--popup-bottom': `${bottom}px` } as CSSProperties}>
      <motion.div
        ref={containerRef}
        className="add-app-popup"
        style={{ transformOrigin: "bottom center" }}
        initial={reducedMotion ? false : { opacity: 0, scale: 0.985, y: 6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={
          reducedMotion
            ? { opacity: 0 }
            : { opacity: 0, scale: 0.985, y: 4, transition: { duration: 0.12, ease: "easeIn" } }
        }
        transition={{ duration: 0.14, ease: [0.23, 1, 0.32, 1] }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="popup-search-row">
          <Search
            className="popup-search-icon"
            size={16}
            strokeWidth={2}
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
            className="popup-search-input"
            placeholder={t("dockmenu.searchApps")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
          />
          {search.length > 0 && (
            <button
              type="button"
              tabIndex={-1}
              className="popup-clear-btn"
              aria-label={t("launcher.clearSearch")}
              onClick={() => {
                setSearch("");
                setDebouncedSearch("");
                inputRef.current?.focus();
              }}
            >
              <X size={13} strokeWidth={2.2} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            className="popup-esc-pill"
            aria-label={t("launcher.hint.close")}
            onClick={onClose}
          >
            ESC
          </button>
        </div>
        <div className="popup-apps-scroll" ref={listRef} role="listbox">
          {loading ? (
            <div className="popup-skeleton-list" aria-hidden>
              {Array.from({ length: 8 }, (_, i) => (
                <div className="popup-app-row popup-skeleton-row" key={i}>
                  <div className="popup-app-icon popup-skeleton-box" />
                  <div className="popup-skeleton-line" />
                </div>
              ))}
            </div>
          ) : flat.length > 0 ? (
            flat.map((app, idx) => {
              const icon = app.icon || listIcons[app.path];
              const alreadyPinned = pinned.some((p) => isSameApp(p, app));
              const isRunning =
                app.is_running || runningApps.some((r) => isSameApp(r, app));
              const isSelected = idx === selectedIndex;
              return (
                <div
                  key={`${app.path}::${app.name}`}
                  data-idx={idx}
                  role="option"
                  aria-selected={isSelected}
                  className={`popup-app-row${isSelected ? " selected" : ""}${alreadyPinned ? " is-pinned" : ""}`}
                  onClick={() => (alreadyPinned ? onClose() : onAdd(app))}
                  onMouseEnter={() => {
                    selectionSourceRef.current = "mouse";
                    setSelectedIndex(idx);
                  }}
                >
                  <div className={`popup-app-icon${icon ? " has-icon" : ""}`}>
                    {icon ? (
                      <img
                        key={icon}
                        src={icon}
                        alt=""
                        draggable={false}
                        style={{ opacity: 0 }}
                        onLoad={(e) => {
                          e.currentTarget.style.opacity = "1";
                        }}
                      />
                    ) : (
                      <AppWindow size={15} strokeWidth={2} aria-hidden="true" />
                    )}
                  </div>
                  <span className="popup-app-name">{localizeAppName(app.name)}</span>
                  {isRunning && (
                    <span className="popup-running-dot" aria-hidden="true" />
                  )}
                  <span className="popup-app-pin" aria-hidden="true">
                    {alreadyPinned ? (
                      <Check size={14} strokeWidth={2.4} />
                    ) : (
                      <Plus size={14} strokeWidth={2.2} />
                    )}
                  </span>
                </div>
              );
            })
          ) : (
            <div className="popup-empty">
              {debouncedSearch.trim()
                ? t("dockmenu.noResults")
                : t("dockmenu.emptyHint")}
            </div>
          )}
        </div>
        <div className="popup-footer">
          <button
            type="button"
            tabIndex={-1}
            className="popup-browse-btn"
            onClick={handleBrowse}
          >
            <FolderOpen size={13} strokeWidth={2} aria-hidden="true" />
            <span>{t("dockmenu.browseProgram")}</span>
          </button>
          {flat.length > 0 && (
            <div className="popup-footer-hints">
              <span className="popup-hint">
                <span className="popup-kbd-group">
                  <kbd>↑</kbd>
                  <kbd>↓</kbd>
                </span>
              </span>
              {!selectedAlreadyPinned && (
                <span className="popup-hint is-primary">
                  <kbd>↵</kbd>
                  <span>{t("dockmenu.pin")}</span>
                </span>
              )}
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}
