import { invoke } from "@tauri-apps/api/core";

// The glass styles show a pre-blurred copy of the desktop wallpaper behind the notch, dock, dock menus and previews, side panels, song
// notification and launcher,
// lined up with where they sit on screen (the windows are transparent, so nothing real can be
// blurred). Where an app window is behind them, they still show the wallpaper.
// Adapted from Nectar (GPL-3.0).

export interface WallpaperBackdrop {
  image: string;
  imageWidth: number;
  imageHeight: number;
  fit: string;
  monitorWidth: number;
  monitorHeight: number;
  monitorScale: number;
  windowX: number;
  windowY: number;
  windowWidth: number;
  windowHeight: number;
}

// Blur of the 640px copy per glass style; on screen it is about three times larger.
const STYLE_BLUR: Record<string, number> = { frosted: 9, liquid: 3 };

const VARS = ["--backdrop-image", "--backdrop-size", "--backdrop-x", "--backdrop-left", "--backdrop-top", "--backdrop-bottom", "--backdrop-right", "--backdrop-middle"];

let enabled = false;
let zoomed = true;
let generation = 0;

// Only the notch, dock, side panels, song notification and launcher draw a backdrop; other windows skip loading the wallpaper.
// `isZoomed`: the window draws its surfaces scaled by the UI scale.
export function enableBackdrop(isZoomed = true) {
  enabled = true;
  zoomed = isZoomed;
}

export function usesBackdrop(style: string | null) {
  const glassWallpaper = localStorage.getItem("fern-glass-wallpaper") !== "false";
  return glassWallpaper && !!style && Object.prototype.hasOwnProperty.call(STYLE_BLUR, style);
}

// Where Windows draws the wallpaper on the monitor, in logical pixels.
export function wallpaperRect(d: WallpaperBackdrop) {
  const mw = d.monitorWidth;
  const mh = d.monitorHeight;
  let w = mw;
  let h = mh;
  if (d.fit === "center") {
    w = d.imageWidth / d.monitorScale;
    h = d.imageHeight / d.monitorScale;
  } else if (d.fit !== "stretch") {
    // fill (and tile/span, approximated) covers the screen; fit letterboxes
    const ratio =
      d.fit === "fit"
        ? Math.min(mw / d.imageWidth, mh / d.imageHeight)
        : Math.max(mw / d.imageWidth, mh / d.imageHeight);
    w = d.imageWidth * ratio;
    h = d.imageHeight * ratio;
  }
  return { x: (mw - w) / 2, y: (mh - h) / 2, w, h };
}

let liveGlass = false;
const liveGlassListeners = new Set<() => void>();

/** A glass style with the wallpaper copy off: the window shows a live blur of what is behind it. */
export function wantsLiveGlass() {
  return liveGlass;
}

export function onLiveGlassChange(listener: () => void) {
  liveGlassListeners.add(listener);
  return () => {
    liveGlassListeners.delete(listener);
  };
}

function setLiveGlass(wanted: boolean) {
  if (wanted === liveGlass) return;
  liveGlass = wanted;
  liveGlassListeners.forEach((listener) => listener());
}

function clearBackdrop(root: HTMLElement) {
  root.classList.remove("has-backdrop");
  for (const name of VARS) root.style.removeProperty(name);
}

export async function applyBackdrop(root: HTMLElement, style: string) {
  const current = ++generation;
  setLiveGlass(enabled && style in STYLE_BLUR && !usesBackdrop(style));
  if (!enabled || !usesBackdrop(style)) {
    clearBackdrop(root);
    return;
  }
  const d = await invoke<WallpaperBackdrop | null>("get_wallpaper_backdrop", { blur: STYLE_BLUR[style] }).catch(() => null);
  if (current !== generation) return;
  if (!d) {
    clearBackdrop(root);
    return;
  }

  const r = wallpaperRect(d);
  // The notch is zoomed and the dock scaled by the UI scale, so lengths are given before scaling.
  const scale = (zoomed && parseFloat(localStorage.getItem("fern-scale") || "1")) || 1;
  const px = (v: number) => `${(v / scale).toFixed(2)}px`;
  // Both are centred horizontally in their window, so the image is lined up from the centre.
  const dx = r.x + r.w / 2 - (d.windowX + d.windowWidth / 2);

  // Windows reports many unrelated setting changes; don't make the page re-decode the same image.
  const image = `url("${d.image}")`;
  if (root.style.getPropertyValue("--backdrop-image") !== image) root.style.setProperty("--backdrop-image", image);
  root.style.setProperty("--backdrop-size", `${px(r.w)} ${px(r.h)}`);
  root.style.setProperty("--backdrop-x", `calc(50% + ${px(dx)})`);
  // Menus open anywhere in the window and give their own place (see DockContextMenu.tsx), as does the launcher.
  root.style.setProperty("--backdrop-left", px(r.x - d.windowX));
  // The notch hangs from the top of its window; the dock sits on the bottom of its window.
  root.style.setProperty("--backdrop-top", px(r.y - d.windowY));
  root.style.setProperty("--backdrop-bottom", `calc(100% + ${px(r.y + r.h - d.windowY - d.windowHeight)})`);
  // The volume and brightness panels sit halfway down the left or right edge of their window.
  root.style.setProperty("--backdrop-right", `calc(100% + ${px(r.x + r.w - d.windowX - d.windowWidth)})`);
  root.style.setProperty("--backdrop-middle", `calc(50% + ${px(r.y + r.h / 2 - (d.windowY + d.windowHeight / 2))})`);
  root.classList.add("has-backdrop");
}
