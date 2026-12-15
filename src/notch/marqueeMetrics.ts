export const MARQUEE_SPEED = 30; // px/s — constant for all titles
export const MARQUEE_MIN_DURATION = 5; // floor so short titles don't flicker
export const MARQUEE_RESIZE_DEBOUNCE_MS = 150;

export interface MarqueeMetrics {
  isOverflowing: boolean;
  scrollDistance: number;
  scrollDuration: number;
}

export function computeMarqueeMetrics(textWidth: number, containerWidth: number): MarqueeMetrics {
  if (containerWidth <= 0 || textWidth <= containerWidth) {
    return {
      isOverflowing: false,
      scrollDistance: 0,
      scrollDuration: MARQUEE_MIN_DURATION,
    };
  }
  const distance = Math.ceil(textWidth - containerWidth);
  return {
    isOverflowing: true,
    scrollDistance: distance,
    scrollDuration: Math.max(distance / MARQUEE_SPEED, MARQUEE_MIN_DURATION),
  };
}

export function marqueeMetricsEqual(a: MarqueeMetrics, b: MarqueeMetrics): boolean {
  return (
    a.isOverflowing === b.isOverflowing &&
    a.scrollDistance === b.scrollDistance &&
    a.scrollDuration === b.scrollDuration
  );
}
