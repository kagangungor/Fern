// The shapes a window draws, for the live blur behind them (see live_glass.rs).

export interface GlassShape {
  /** The screen edge the surface sits on, where its flares are. */
  edge: 'top' | 'bottom' | 'left' | 'right';
  x: number;
  y: number;
  width: number;
  height: number;
  flare: number;
  radius: number;
  edgeRadius: number;
}

/** What SurfaceShape draws, in the surface's own pixels. */
export interface GlassSurface {
  edge: 'top' | 'bottom' | 'left' | 'right';
  flare: number;
  radius: number;
  edgeRadius: number;
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The surface's body from its fill layer, which also covers the flares beside it. Flares and radii
 * are drawn inside the scaled surface, so they grow with `scale`. Null once it has left the window.
 */
export function glassShape(
  fill: Box,
  surface: GlassSurface,
  scale: number,
  windowHeight: number,
): GlassShape | null {
  const flare = surface.flare * scale;
  const sideways = surface.edge === 'left' || surface.edge === 'right';
  const width = fill.width - (sideways ? 0 : flare * 2);
  const height = fill.height - (sideways ? flare * 2 : 0);
  if (width <= 0 || height <= 0) return null;
  if (fill.top >= windowHeight || fill.top + fill.height <= 0) return null;
  return {
    edge: surface.edge,
    x: fill.left + (sideways ? 0 : flare),
    y: fill.top + (sideways ? flare : 0),
    width,
    height,
    flare,
    radius: surface.radius * scale,
    edgeRadius: surface.edgeRadius * scale,
  };
}

/** A menu: a box with the same radius on every corner. */
export function menuShape(box: Box, radius: number): GlassShape | null {
  if (box.width <= 0 || box.height <= 0) return null;
  return {
    edge: 'bottom',
    x: box.left,
    y: box.top,
    width: box.width,
    height: box.height,
    flare: 0,
    radius,
    edgeRadius: radius,
  };
}

/** Answers whether the box moved since the last call, also where it is outside the window and has no shape. */
export function createMoveWatch() {
  let last = '';
  return (box: Box | null): boolean => {
    const now = box ? `${box.left},${box.top},${box.width},${box.height}` : '';
    const moved = now !== last;
    last = now;
    return moved;
  };
}

const LEAD_FRAMES = 2;
const SAME_FRAME_MS = 4;

/**
 * The blur and the page reach the screen separately, either one can be a frame or two late. Where the
 * blur is the smaller one that goes unnoticed, but where it is bigger it sticks out as a bright strip.
 * So moving edges are kept inside: ahead where the surface shrinks, a frame behind where it grows. At
 * rest the shape is exact. The side on the screen edge is left alone.
 */
export function createMotionTrim() {
  let before: GlassShape | null = null;
  let last: GlassShape | null = null;
  let lastAt = 0;
  return (shape: GlassShape | null, now: number): GlassShape | null => {
    // Several updates can come in one frame, they all compare with the frame before.
    if (now - lastAt >= SAME_FRAME_MS) before = last;
    last = shape;
    lastAt = now;
    if (!shape || !before) return shape;
    const trim = (inward: number) => (inward > 0 ? inward * LEAD_FRAMES : -inward);
    const left = shape.edge === 'left' ? 0 : trim(shape.x - before.x);
    const right = shape.edge === 'right' ? 0 : trim(before.x + before.width - (shape.x + shape.width));
    const top = shape.edge === 'top' ? 0 : trim(shape.y - before.y);
    const bottom = shape.edge === 'bottom' ? 0 : trim(before.y + before.height - (shape.y + shape.height));
    if (left + right >= shape.width || top + bottom >= shape.height) return null;
    return {
      ...shape,
      x: shape.x + left,
      y: shape.y + top,
      width: shape.width - left - right,
      height: shape.height - top - bottom,
    };
  };
}

/**
 * Sends the newest shapes whenever they change, one call at a time so a slow one can't be overtaken.
 * `has-live-glass` follows the answer. After a "not available" it stays quiet until the glass is
 * turned off and on again. The returned function answers whether anything changed.
 */
export function createGlassSender(
  send: (enabled: boolean, shapes: GlassShape[]) => Promise<boolean>,
  onAvailable: (available: boolean) => void = (available) =>
    document.documentElement.classList.toggle('has-live-glass', available),
) {
  const OFF = 'off';
  let sent = OFF;
  let latest = OFF;
  let queued: { key: string; enabled: boolean; shapes: GlassShape[] } | null = null;
  let busy = false;
  let unavailable = false;

  const flush = async () => {
    if (busy) return;
    busy = true;
    while (queued) {
      const next = queued;
      queued = null;
      if (next.key === sent || (next.enabled && unavailable)) continue;
      sent = next.key;
      const available = await send(next.enabled, next.shapes).catch(() => false);
      unavailable = next.enabled && !available;
      onAvailable(available);
    }
    busy = false;
  };

  return (enabled: boolean, shapes: GlassShape[]) => {
    const key = enabled
      ? `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio}|${JSON.stringify(shapes)}`
      : OFF;
    const changed = key !== latest;
    latest = key;
    queued = { key, enabled, shapes };
    void flush();
    return changed;
  };
}
