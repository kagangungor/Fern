import { useCallback, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { itemKey } from '../identity';
import type { AppInfo } from '../types';

export interface VolumeHudState {
  currentVol: number;
  targetVol: number;
  muted: boolean;
  visible: boolean;
}

interface UseAppVolumeScrollOptions {
  enabled: boolean;
  onDismissPreview: () => void;
}

export function useAppVolumeScroll({ enabled, onDismissPreview }: UseAppVolumeScrollOptions) {
  const [volumeHuds, setVolumeHuds] = useState<{ [appKey: string]: VolumeHudState }>({});
  const [activeVolumeKey, setActiveVolumeKey] = useState<string | null>(null);
  const volumeAnimRefs = useRef<
    Map<
      string,
      {
        rafId: number;
        currentVol: number;
        targetVol: number;
        muted: boolean;
        lastNativeSend: number;
        hideTimer: any;
      }
    >
  >(new Map());

  const handleAppWheel = useCallback(
    (e: React.WheelEvent, app: AppInfo) => {
      if (!enabled || !app.is_running || app.path === 'start') return;

      e.preventDefault();
      e.stopPropagation();

      const key = itemKey(app);
      const targetExe = app.executable || app.path || app.name;

      // Immediately dismiss any open preview and live thumbnails
      onDismissPreview();
      setActiveVolumeKey(key);

      // Immediately close all other apps' volume HUDs and cancel their anim loops
      for (const [otherKey, otherAnim] of volumeAnimRefs.current.entries()) {
        if (otherKey !== key) {
          if (otherAnim.rafId) {
            cancelAnimationFrame(otherAnim.rafId);
            otherAnim.rafId = 0;
          }
          if (otherAnim.hideTimer) {
            clearTimeout(otherAnim.hideTimer);
            otherAnim.hideTimer = null;
          }
        }
      }

      const delta =
        -Math.sign(e.deltaY) * Math.min(Math.max(Math.abs(e.deltaY) * 0.0004, 0.015), 0.08);

      let anim = volumeAnimRefs.current.get(key);
      if (!anim) {
        const initialVol = volumeHuds[key]?.currentVol ?? 1.0;
        anim = {
          rafId: 0,
          currentVol: initialVol,
          targetVol: initialVol,
          muted: false,
          lastNativeSend: 0,
          hideTimer: null,
        };
        volumeAnimRefs.current.set(key, anim);

        invoke<{ volume: number; muted: boolean } | null>('get_target_app_volume', {
          target: targetExe,
        })
          .then((res) => {
            if (res && anim) {
              anim.currentVol = res.volume;
              anim.targetVol = res.volume;
              anim.muted = res.muted;
            }
          })
          .catch(() => {});
      }

      anim.targetVol = Math.max(0, Math.min(1, anim.targetVol + delta));
      if (anim.targetVol > 0) anim.muted = false;
      else if (anim.targetVol === 0) anim.muted = true;

      if (anim.hideTimer) clearTimeout(anim.hideTimer);

      if (!anim.rafId) {
        const loop = () => {
          const a = volumeAnimRefs.current.get(key);
          if (!a) return;

          const diff = a.targetVol - a.currentVol;
          if (Math.abs(diff) > 0.001) {
            a.currentVol += diff * 0.22;
            const now = performance.now();
            if (now - a.lastNativeSend >= 20) {
              a.lastNativeSend = now;
              invoke('set_target_app_volume', {
                target: targetExe,
                volume: a.currentVol,
              }).catch(() => {});
            }
            setVolumeHuds((prev) => {
              const next: typeof prev = {};
              next[key] = {
                currentVol: a.currentVol,
                targetVol: a.targetVol,
                muted: a.muted,
                visible: true,
              };
              for (const k of Object.keys(prev)) {
                if (k !== key && prev[k]?.visible) {
                  next[k] = { ...prev[k], visible: false };
                }
              }
              return next;
            });
            a.rafId = requestAnimationFrame(loop);
          } else {
            a.currentVol = a.targetVol;
            a.rafId = 0;
            invoke('set_target_app_volume', {
              target: targetExe,
              volume: a.currentVol,
            }).catch(() => {});
            setVolumeHuds((prev) => {
              const next: typeof prev = {};
              next[key] = {
                currentVol: a.currentVol,
                targetVol: a.targetVol,
                muted: a.muted,
                visible: true,
              };
              for (const k of Object.keys(prev)) {
                if (k !== key && prev[k]?.visible) {
                  next[k] = { ...prev[k], visible: false };
                }
              }
              return next;
            });
          }
        };
        anim.rafId = requestAnimationFrame(loop);
      }

      anim.hideTimer = setTimeout(() => {
        setActiveVolumeKey((current) => (current === key ? null : current));
        setVolumeHuds((prev) => {
          if (!prev[key]) return prev;
          return { ...prev, [key]: { ...prev[key], visible: false } };
        });
      }, 1200);
    },
    [enabled, volumeHuds, onDismissPreview],
  );

  return {
    volumeHuds,
    activeVolumeKey,
    handleAppWheel,
  };
}
