import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { PauseIcon, PlayIcon, SkipBackIcon, SkipForwardIcon } from '../../icons';
import { itemKey, sessionForApp } from '../identity';
import type { AppInfo, AppMediaSession } from '../types';

export interface PreviewData {
  id: string;
  previews: { hwnd: number; title: string; image: string }[];
  capturePending?: boolean;
}

interface UseDockPreviewAndMediaOptions {
  t: (key: string) => string;
  dockPreviewEnabled: boolean;
  previewDelay: number;
  hoveredApp: string | null;
  setHoveredApp: (key: string | null) => void;
  setPressedApp: (key: string | null) => void;
  isDragging: boolean;
  hasContextMenu: boolean;
  activeVolumeKey: string | null;
  dockItemsRef: React.MutableRefObject<AppInfo[]>;
  showToast: (msg: string) => void;
}

export function useDockPreviewAndMedia({
  t,
  dockPreviewEnabled,
  previewDelay,
  hoveredApp,
  setHoveredApp,
  setPressedApp,
  isDragging,
  hasContextMenu,
  activeVolumeKey,
  dockItemsRef,
  showToast,
}: UseDockPreviewAndMediaOptions) {
  const lastPreviewImagesRef = useRef<Map<number, string>>(new Map());
  const [previewData, setPreviewData] = useState<PreviewData | null>(null);
  const previewTimerRef = useRef<any>(null);
  const isPreviewHoveredRef = useRef(false);
  const [mediaSessions, setMediaSessions] = useState<AppMediaSession[]>([]);
  const hoveredAppRef = useRef<string | null>(null);
  const mediaOptimisticRef = useRef<Map<string, { is_playing: boolean; until: number }>>(new Map());

  const dismissPreview = useCallback(() => {
    if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    isPreviewHoveredRef.current = false;
    setPreviewData(null);
  }, []);

  const handleClosePreview = async (e: React.MouseEvent, hwnd: number) => {
    e.stopPropagation();
    try {
      const closed = await invoke<boolean>('close_window', { hwnd });
      if (!closed) {
        // Still open, so it stays in the preview. The backend has brought it to the front.
        showToast(t('dockmenu.closeElevated'));
        return;
      }
      setPreviewData((prev) => {
        if (!prev) return null;
        const remaining = prev.previews.filter((p) => p.hwnd !== hwnd);
        if (remaining.length === 0) {
          setHoveredApp(null);
          return null;
        }
        return { ...prev, previews: remaining };
      });
    } catch (err) {
      console.error('Failed to close window:', err);
    }
  };

  const handleSelectPreview = (hwnd: number) => {
    dismissPreview();
    setHoveredApp(null);
    setPressedApp(null);
    invoke('bring_hwnd_to_front', { hwnd }).catch(() => {});
  };

  useEffect(() => {
    if (hasContextMenu) {
      dismissPreview();
      setHoveredApp(null);
    }
  }, [hasContextMenu, dismissPreview, setHoveredApp]);

  useEffect(() => {
    if (hasContextMenu) {
      dismissPreview();
      return;
    }

    if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    isPreviewHoveredRef.current = false;
    hoveredAppRef.current = hoveredApp;

    if (!hoveredApp) {
      const timer = setTimeout(() => setPreviewData(null), 100);
      return () => clearTimeout(timer);
    }

    if (hoveredApp && !isDragging) {
      if (activeVolumeKey) {
        setPreviewData(null);
        return;
      }
      const app = dockItemsRef.current.find((a) => itemKey(a) === hoveredApp);
      if (app && app.is_running) {
        const hwndsToCapture = app.all_hwnds || (app.hwnd ? [[app.hwnd, app.name]] : []);
        const appKey = itemKey(app);

        previewTimerRef.current = setTimeout(() => {
          if (hasContextMenu || hoveredAppRef.current !== appKey) return;
          if (hwndsToCapture.length === 0) {
            setPreviewData(null);
            return;
          }

          const initialPreviews = hwndsToCapture.map(([hwnd, title]) => ({
            hwnd,
            title,
            image: lastPreviewImagesRef.current.get(hwnd) ?? '',
          }));
          setPreviewData({ id: appKey, previews: initialPreviews, capturePending: true });

          Promise.all(
            hwndsToCapture.map(async ([hwnd, title]) => {
              try {
                const res = await invoke<[string, number] | null>('capture_window_thumbnail', {
                  hwnd,
                  maxWidth: 320,
                  maxHeight: 200,
                });
                if (res) {
                  const [image, lastFocused] = res;
                  if (image) lastPreviewImagesRef.current.set(hwnd, image);
                  return {
                    hwnd,
                    title,
                    image: image || (lastPreviewImagesRef.current.get(hwnd) ?? ''),
                    lastFocused,
                  };
                }
                // Backend explicitly returned null (e.g. Chromium window delegating to native DWM live preview).
                lastPreviewImagesRef.current.delete(hwnd);
                return { hwnd, title, image: '', lastFocused: 0 };
              } catch {}
              return {
                hwnd,
                title,
                image: lastPreviewImagesRef.current.get(hwnd) ?? '',
                lastFocused: 0,
              };
            }),
          )
            .then((results) => {
              if (hoveredAppRef.current !== appKey) return;
              const captured = results
                .sort((a, b) => b.lastFocused - a.lastFocused)
                .map(({ hwnd, title, image }) => ({ hwnd, title, image }));

              setPreviewData((prev) => {
                if (!prev || prev.id !== appKey) return prev;
                const remainingHwnds = new Set(prev.previews.map((p) => p.hwnd));
                const filtered = captured.filter((p) => remainingHwnds.has(p.hwnd));
                if (filtered.length === 0) return null;
                return { id: appKey, previews: filtered, capturePending: false };
              });
            })
            .catch((e) => {
              console.error('Failed to capture thumbnails:', e);
              setPreviewData((prev) =>
                prev && prev.id === appKey ? { ...prev, capturePending: false } : prev,
              );
            });
        }, previewDelay);
      } else {
        setPreviewData(null);
      }
    }

    return () => {
      if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    };
  }, [hoveredApp, isDragging, previewDelay, hasContextMenu, activeVolumeKey, dismissPreview, dockItemsRef]);

  const applyMediaSessions = (incoming: AppMediaSession[]) => {
    const now = Date.now();
    const map = mediaOptimisticRef.current;
    setMediaSessions(
      incoming.map((s) => {
        const opt = map.get(s.app_id);
        if (!opt) return s;
        if (s.is_playing === opt.is_playing || now >= opt.until) {
          map.delete(s.app_id);
          return s;
        }
        return { ...s, is_playing: opt.is_playing };
      }),
    );
  };

  const previewAppId = dockPreviewEnabled ? previewData?.id : undefined;
  useEffect(() => {
    if (!previewAppId) {
      mediaOptimisticRef.current.clear();
      setMediaSessions([]);
      return;
    }
    const refresh = () =>
      invoke<AppMediaSession[]>('get_app_media_sessions').then(applyMediaSessions).catch(() => {});
    refresh();
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [previewAppId]);

  const controlMedia = (
    e: React.MouseEvent,
    session: AppMediaSession,
    action: 'previous' | 'play_pause' | 'next',
  ) => {
    e.stopPropagation();
    const prevPlaying = session.is_playing;
    if (action === 'play_pause') {
      const nextPlaying = !prevPlaying;
      mediaOptimisticRef.current.set(session.app_id, {
        is_playing: nextPlaying,
        until: Date.now() + 900,
      });
      setMediaSessions((prev) =>
        prev.map((s) => (s.app_id === session.app_id ? { ...s, is_playing: nextPlaying } : s)),
      );
    }
    const refresh = () =>
      invoke<AppMediaSession[]>('get_app_media_sessions').then(applyMediaSessions).catch(() => {});
    invoke('app_media_control', { appId: session.app_id, action })
      .then(() => {
        setTimeout(refresh, 300);
        if (action === 'play_pause') setTimeout(refresh, 950);
      })
      .catch(() => {
        if (action === 'play_pause') {
          mediaOptimisticRef.current.delete(session.app_id);
          setMediaSessions((prev) =>
            prev.map((s) => (s.app_id === session.app_id ? { ...s, is_playing: prevPlaying } : s)),
          );
        }
      });
  };

  const renderPreviewMedia = (app: AppInfo) => {
    const session = sessionForApp(app, mediaSessions);
    if (!session || !session.title) return null;
    const playPauseLabel = session.is_playing ? t('media.pause') : t('media.play');
    return (
      <div
        className="preview-thumbar-actions preview-media-actions"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="preview-thumbar-btn"
          title={t('media.previous')}
          aria-label={t('media.previous')}
          onClick={(e) => controlMedia(e, session, 'previous')}
        >
          <SkipBackIcon size={14} />
        </button>
        <button
          type="button"
          className={`preview-thumbar-btn${session.is_playing ? ' is-active' : ''}`}
          title={playPauseLabel}
          aria-label={playPauseLabel}
          aria-pressed={session.is_playing}
          onClick={(e) => controlMedia(e, session, 'play_pause')}
        >
          {session.is_playing ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
        </button>
        <button
          type="button"
          className="preview-thumbar-btn"
          title={t('media.next')}
          aria-label={t('media.next')}
          onClick={(e) => controlMedia(e, session, 'next')}
        >
          <SkipForwardIcon size={14} />
        </button>
      </div>
    );
  };

  return {
    previewData,
    isPreviewHoveredRef,
    dismissPreview,
    handleClosePreview,
    handleSelectPreview,
    renderPreviewMedia,
  };
}
