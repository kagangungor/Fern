import { useEffect, useMemo, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { onLiveGlassChange, wantsLiveGlass } from '../backdrop';
import {
  createGlassSender,
  createMotionTrim,
  createMoveWatch,
  glassShape,
  menuShape,
  type GlassShape,
  type GlassSurface,
} from '../liveGlass';

// How long to keep looking after a render, for an animation to start, and after the last movement. The
// start is in frames, a slow render can eat up any time before the first one.
const START_FRAMES = 10;
const SETTLE_MS = 150;

interface UseLiveGlassOptions {
  hostRef: React.RefObject<HTMLElement | null>;
  /** What SurfaceShape draws in the host. Without it the host is a plain box, like a menu. */
  surface?: GlassSurface;
  scale: number;
  /** Whether the surface is drawn at all; it may be on its way out of the window. */
  shown: boolean;
  /** Nothing is blurred over a fullscreen app, not even behind a surface that stays visible. */
  fullscreen: boolean;
  /** The surface fades in and out. The blur can't, so it comes and goes halfway. */
  fades?: boolean;
  /** Selector of the menus the window opens beside the surface. */
  menus?: string;
}

function boxShape(el: Element, scale: number, parent?: Element | null): GlassShape | null {
  const style = getComputedStyle(el);
  const opacity = parseFloat(style.opacity) * (parent ? parseFloat(getComputedStyle(parent).opacity) : 1);
  // The blur can't fade with the box, so it comes and goes halfway.
  if (opacity < 0.5) return null;
  return menuShape(el.getBoundingClientRect(), parseFloat(style.borderTopLeftRadius) * scale);
}

function openMenus(selector: string, scale: number): GlassShape[] {
  return Array.from(document.querySelectorAll(selector)).flatMap((el) => {
    // A submenu sits inside its menu and fades with it.
    const shape = boxShape(el, scale, el.parentElement?.closest(selector));
    return shape ? [shape] : [];
  });
}

/** Keeps the live blur behind a SurfaceShape or a plain box, and behind the window's menus, while they move. */
export function useLiveGlass({ hostRef, surface, scale, shown, fullscreen, fades, menus }: UseLiveGlassOptions) {
  const send = useMemo(
    () =>
      createGlassSender((enabled, shapes) =>
        invoke<boolean>('set_live_glass', {
          enabled,
          shapes,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          dpr: window.devicePixelRatio,
        }),
      ),
    [],
  );
  const trim = useMemo(createMotionTrim, []);
  const hasMoved = useMemo(createMoveWatch, []);
  const updateRef = useRef<() => boolean>(() => false);
  const followRef = useRef<() => void>(() => {});

  /** Sends what is on screen now; answers whether to look again next frame. */
  updateRef.current = () => {
    if (!wantsLiveGlass() || fullscreen) return send(false, []);
    const el = shown ? hostRef.current : null;
    const host = el && fades && parseFloat(getComputedStyle(el).opacity) < 0.5 ? null : el;
    const fill = surface ? host?.querySelector(':scope > .surface-fill') : host;
    const box = fill ? fill.getBoundingClientRect() : null;
    const moved = hasMoved(box);
    const shape = surface
      ? box && glassShape(box, surface, scale, window.innerHeight)
      : host && boxShape(host, scale);
    const body = trim(shape, performance.now());
    const open = menus ? openMenus(menus, scale) : [];
    return send(true, body ? [body, ...open] : open) || moved;
  };

  useEffect(() => {
    let frame = 0;
    let until = 0;
    let looks = 0;
    const step = () => {
      frame = 0;
      const now = performance.now();
      if (updateRef.current()) until = Math.max(until, now + SETTLE_MS);
      if (wantsLiveGlass() && (--looks > 0 || now < until)) frame = requestAnimationFrame(step);
    };
    followRef.current = () => {
      looks = START_FRAMES;
      if (!frame) frame = requestAnimationFrame(step);
    };
    const follow = () => followRef.current();
    const observer = new ResizeObserver(follow);
    const host = hostRef.current;
    if (host) observer.observe(host);

    const hostObserver = new MutationObserver(follow);
    if (host) {
      hostObserver.observe(host, { attributes: true, attributeFilter: ['style', 'class'] });
      if (host.parentElement) {
        hostObserver.observe(host.parentElement, { attributes: true, attributeFilter: ['style'] });
      }
    }

    let menuObserver: MutationObserver | null = null;
    if (menus) {
      const touchesMenu = (node: Node) =>
        node instanceof Element && (node.matches(menus) || !!node.querySelector(menus));
      menuObserver = new MutationObserver((records) => {
        for (const r of records) {
          if (r.type === 'childList') {
            for (const n of r.addedNodes) {
              if (touchesMenu(n)) {
                follow();
                return;
              }
            }
            for (const n of r.removedNodes) {
              if (touchesMenu(n)) {
                follow();
                return;
              }
            }
          } else if (r.target instanceof Element && r.target.matches(menus)) {
            follow();
            return;
          }
        }
      });
      menuObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style'],
      });
    }

    const stopListening = onLiveGlassChange(follow);
    window.addEventListener('resize', follow);
    return () => {
      cancelAnimationFrame(frame);
      followRef.current = () => {};
      observer.disconnect();
      hostObserver.disconnect();
      menuObserver?.disconnect();
      stopListening();
      window.removeEventListener('resize', follow);
      // Also runs when a render error takes the whole page down.
      invoke('set_live_glass', { enabled: false, shapes: [] }).catch(() => {});
    };
  }, [hostRef, menus]);

  useEffect(() => {
    followRef.current();
  }, [surface?.edge, surface?.flare, surface?.radius, surface?.edgeRadius, scale, shown, fullscreen]);
}
