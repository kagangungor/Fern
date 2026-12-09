import { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { motion, useIsPresent } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useT, localizeAppName } from '../i18n';
import type { DockPreviewTooltipProps } from './types';
import {
  commProfileForApp,
  DEFAULT_COMM_TOGGLE,
  commToggleStateByHwnd,
  nextCommToggleState,
  CommActionIcon,
} from './commThumbar';

let nextLivePreviewSessionId = 0;

export function DockPreviewTooltip({
  app,
  previews,
  capturePending = false,
  zoom = 1,
  onClosePreview,
  onSelectPreview,
  renderMedia,
  renderPreviewMedia,
  onMouseEnter,
  onMouseLeave,
}: DockPreviewTooltipProps) {
  const t = useT();
  const commProfile = useMemo(() => commProfileForApp(app), [app]);
  const [privacy, setPrivacy] = useState<{ mic_active: boolean; cam_active: boolean; active_apps: string[] } | null>(null);
  const [, setToggleTick] = useState(0);

  useEffect(() => {
    if (!commProfile) {
      setPrivacy(null);
      return;
    }
    let alive = true;
    invoke<{ mic_active: boolean; cam_active: boolean; active_apps: string[] }>('get_privacy_status')
      .then((status) => {
        if (alive) setPrivacy(status);
      })
      .catch(() => {});
    const unlisten = listen<{ mic_active: boolean; cam_active: boolean; active_apps: string[] }>(
      'privacy-status-changed',
      (event) => {
        if (alive) setPrivacy(event.payload);
      }
    );
    return () => {
      alive = false;
      unlisten.then((fn) => fn()).catch(() => {});
    };
  }, [commProfile]);

  const showCommActions = Boolean(
    commProfile &&
      privacy &&
      (privacy.mic_active || privacy.cam_active) &&
      privacy.active_apps.some((name) =>
        commProfile.matchTokens.some((tok) => name.toLowerCase().includes(tok))
      )
  );

  useEffect(() => {
    if (privacy !== null && !showCommActions) {
      for (const p of previews) {
        commToggleStateByHwnd.delete(p.hwnd);
      }
    }
  }, [privacy, showCommActions, previews]);

  const isPresent = useIsPresent();
  const sessionIdRef = useRef<number>(0);
  if (sessionIdRef.current === 0) {
    sessionIdRef.current = ++nextLivePreviewSessionId;
  }
  const surfaceRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const tipRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);
  const syncFallbackRef = useRef<(() => void) | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const [fallbackLiveHwnds, setFallbackLiveHwnds] = useState<Set<number>>(() => new Set());
  const hasFallbackLiveRef = useRef(false);
  hasFallbackLiveRef.current = fallbackLiveHwnds.size > 0;
  const missingHwnds = useMemo(
    () => (capturePending ? [] : previews.filter((p) => !p.image).map((p) => p.hwnd)),
    [capturePending, previews]
  );
  const missingKey = missingHwnds.join(',');

  // Clear only this preview session's DWM thumbnails on unmount so an exiting tooltip
  // can never wipe out a newer preview's live thumbnails.
  useEffect(() => {
    const sid = sessionIdRef.current;
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
      invoke('clear_live_thumbnails', { sessionId: sid }).catch(() => {});
    };
  }, []);

  // Sync DWM fallback opacity fade-out with the 120ms framer-motion exit animation.
  useEffect(() => {
    if (isPresent || !hasFallbackLiveRef.current) return;
    const sid = sessionIdRef.current;
    let cancelled = false;
    let rafId = 0;
    let lastSent = 255;
    const start = performance.now();
    const duration = 120;
    const step = (now: number) => {
      if (cancelled) return;
      const progress = Math.min(1, (now - start) / duration);
      const opacity = Math.round(255 * (1 - progress));
      if (opacity !== lastSent) {
        lastSent = opacity;
        invoke('set_live_thumbnails_opacity', { opacity, sessionId: sid }).catch(() => {});
      }
      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        invoke('clear_live_thumbnails', { sessionId: sid }).catch(() => {});
      }
    };
    rafId = requestAnimationFrame(step);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [isPresent]);

  const previewMediaNode = renderPreviewMedia ? renderPreviewMedia(app) : null;
  const hasPreviewMedia = Boolean(previewMediaNode);

  const effectiveZoom = zoom || 1;
  const maxItemsWidth = Math.max(240, (window.innerWidth - 16) / effectiveZoom - 28);
  const gaps = 12 * Math.max(0, previews.length - 1);
  const fit = previews.length > 0 ? Math.min(1, (maxItemsWidth - gaps) / (220 * previews.length)) : 1;
  const minCardWidth = showCommActions ? 170 : 130;
  const itemWidth = Math.round(Math.max(minCardWidth, 220 * fit));

  const lastAppKeyRef = useRef(`${app.path}:${app.name}`);

  useLayoutEffect(() => {
    const appKey = `${app.path}:${app.name}`;
    if (lastAppKeyRef.current !== appKey) {
      lastAppKeyRef.current = appKey;
      if (shift !== 0) {
        setShift(0);
        return;
      }
    }
    const el = tipRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const margin = 8;
    let delta = 0;
    if (rect.left < margin) {
      delta = margin - rect.left;
    } else if (rect.right > window.innerWidth - margin) {
      delta = window.innerWidth - margin - rect.right;
    }
    if (Math.abs(delta) > 0.5) {
      setShift((s) => s + delta / effectiveZoom);
    }
  }, [app.path, app.name, previews.length, itemWidth, effectiveZoom, shift]);

  useEffect(() => {
    if (!isPresent) {
      syncFallbackRef.current = null;
      return;
    }
    const sid = sessionIdRef.current;
    if (!missingKey) {
      syncFallbackRef.current = null;
      setFallbackLiveHwnds(new Set());
      invoke('clear_live_thumbnails', { sessionId: sid }).catch(() => {});
      return;
    }
    let cancelled = false;
    let t1: ReturnType<typeof setTimeout> | null = null;
    let t2: ReturnType<typeof setTimeout> | null = null;
    const syncFallback = async () => {
      if (cancelled) return;
      const dpr = window.devicePixelRatio || 1;
      const container = listRef.current?.getBoundingClientRect();
      const targets: { hwnd: number; x: number; y: number; width: number; height: number }[] = [];
      for (const hwnd of missingHwnds) {
        const el = surfaceRefs.current.get(hwnd);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        let left = r.left;
        let right = r.right;
        if (container) {
          if (r.right <= container.left + 2 || r.left >= container.right - 2) continue;
          left = Math.max(left, container.left);
          right = Math.min(right, container.right);
          if (right - left < 8) continue;
        }
        targets.push({
          hwnd,
          x: Math.round(left * dpr),
          y: Math.round(r.top * dpr),
          width: Math.round((right - left) * dpr),
          height: Math.round(r.height * dpr),
        });
      }
      if (targets.length === 0) {
        if (!cancelled) {
          setFallbackLiveHwnds((prev) => (prev.size === 0 ? prev : new Set()));
        }
        invoke('clear_live_thumbnails', { sessionId: sid }).catch(() => {});
        return;
      }
      try {
        const active = await invoke<number[]>('set_live_thumbnails', {
          targets,
          clientAreaOnly: false,
          sessionId: sid,
        });
        if (!cancelled && active) {
          setFallbackLiveHwnds((prev) =>
            prev.size === active.length && active.every((h) => prev.has(h)) ? prev : new Set(active)
          );
        }
      } catch {}
    };
    syncFallbackRef.current = syncFallback;
    const rafId = requestAnimationFrame(() => {
      syncFallback();
      t1 = setTimeout(syncFallback, 80);
      t2 = setTimeout(syncFallback, 200);
    });
    return () => {
      cancelled = true;
      if (syncFallbackRef.current === syncFallback) {
        syncFallbackRef.current = null;
      }
      cancelAnimationFrame(rafId);
      if (t1) clearTimeout(t1);
      if (t2) clearTimeout(t2);
    };
  }, [missingKey, showCommActions, hasPreviewMedia, isPresent, itemWidth, shift]);

  return (
    <motion.div
      ref={tipRef}
      className={`preview-tooltip ${previews.length > 1 ? 'multi' : ''}`}
      style={{ left: `calc(50% + ${shift}px)` }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.12 }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <div
        ref={listRef}
        className="preview-items"
        style={{ maxWidth: maxItemsWidth }}
        onWheel={(e) => {
          if (e.currentTarget.scrollWidth > e.currentTarget.clientWidth) {
            e.stopPropagation();
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
              e.preventDefault();
              e.currentTarget.scrollLeft += e.deltaY;
            }
          }
        }}
        onScroll={() => {
          if (scrollRafRef.current !== null) return;
          scrollRafRef.current = requestAnimationFrame(() => {
            scrollRafRef.current = null;
            syncFallbackRef.current?.();
          });
        }}
      >
        {previews.map((prev, idx) => (
            <div
              key={prev.hwnd}
              className="preview-item"
              style={{ width: itemWidth }}
              onClick={() => {
                invoke('clear_live_thumbnails').catch(() => {});
                onSelectPreview(prev.hwnd);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'copy';
                invoke('bring_hwnd_to_front', { hwnd: prev.hwnd }).catch(() => {});
              }}
            >
              <div className="preview-header">
                <div className="preview-label">{localizeAppName(prev.title || app.name)}</div>
                <button
                  className="preview-close-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    invoke('clear_live_thumbnails').catch(() => {});
                    onClosePreview(e, prev.hwnd);
                  }}
                  data-tooltip={t("dockmenu.closeWindow")}
                >
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
                    <line x1="18" y1="6" x2="6" y2="18"></line>
                    <line x1="6" y1="6" x2="18" y2="18"></line>
                  </svg>
                </button>
              </div>
              <div
                className="preview-surface"
                ref={(el) => {
                  if (el) surfaceRefs.current.set(prev.hwnd, el);
                  else surfaceRefs.current.delete(prev.hwnd);
                }}
              >
                {prev.image ? (
                  <img
                    src={prev.image}
                    alt={`Preview ${idx}`}
                    className="preview-thumb-img"
                  />
                ) : (
                  <div
                    className={`preview-item-icon-fallback${fallbackLiveHwnds.has(prev.hwnd) ? ' is-live' : capturePending ? ' is-pending' : ''}`}
                  >
                    {renderMedia(app)}
                  </div>
                )}
              </div>
              {showCommActions && commProfile && (
                <div
                  className="preview-thumbar-actions"
                  onClick={(e) => e.stopPropagation()}
                >
                  {commProfile.actions.map((action) => {
                    const toggleState = commToggleStateByHwnd.get(prev.hwnd) ?? {
                      ...DEFAULT_COMM_TOGGLE,
                      cameraOn: Boolean(privacy?.cam_active),
                    };
                    const isCameraActive = action.kind === 'camera' && toggleState.cameraOn;
                    const isMuted =
                      (action.kind === 'mic' && toggleState.micMuted) ||
                      (action.kind === 'deafen' && toggleState.deafened);
                    const iconToggled = action.kind === 'camera' ? isCameraActive : isMuted;
                    return (
                      <button
                        key={action.index}
                        type="button"
                        className={`preview-thumbar-btn${isCameraActive ? ' is-active' : ''}${isMuted ? ' is-muted' : ''}${action.danger ? ' is-danger' : ''}`}
                        title={t(action.labelKey)}
                        aria-label={t(action.labelKey)}
                        aria-pressed={action.kind === 'disconnect' ? undefined : iconToggled}
                        onClick={(e) => {
                          e.stopPropagation();
                          const prevToggle = commToggleStateByHwnd.get(prev.hwnd);
                          if (action.kind === 'disconnect') {
                            commToggleStateByHwnd.delete(prev.hwnd);
                          } else {
                            commToggleStateByHwnd.set(
                              prev.hwnd,
                              nextCommToggleState(toggleState, action.kind)
                            );
                          }
                          setToggleTick((n) => n + 1);
                          invoke('trigger_thumbar_button', {
                            hwnd: prev.hwnd,
                            buttonIndex: action.index,
                          }).catch(() => {
                            if (prevToggle) commToggleStateByHwnd.set(prev.hwnd, prevToggle);
                            else commToggleStateByHwnd.delete(prev.hwnd);
                            setToggleTick((n) => n + 1);
                          });
                        }}
                      >
                        <CommActionIcon kind={action.kind} toggled={iconToggled} />
                      </button>
                    );
                  })}
                </div>
              )}
              {previews.length === 1 && previewMediaNode}
            </div>
        ))}
      </div>
      {previews.length > 1 && previewMediaNode}
    </motion.div>
  );
}
