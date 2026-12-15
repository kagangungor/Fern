import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  computeMarqueeMetrics,
  marqueeMetricsEqual,
  MARQUEE_MIN_DURATION,
  MARQUEE_RESIZE_DEBOUNCE_MS,
  MARQUEE_SPEED,
  type MarqueeMetrics,
} from "./marqueeMetrics";

export { MARQUEE_SPEED, MARQUEE_MIN_DURATION };

export const TitleMarquee = ({ title }: { title: string }) => {
  const textRef = useRef<HTMLSpanElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [metrics, setMetrics] = useState<MarqueeMetrics>({
    isOverflowing: false,
    scrollDistance: 0,
    scrollDuration: 8,
  });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = () => {
      if (!textRef.current || !containerRef.current) return;
      const next = computeMarqueeMetrics(textRef.current.scrollWidth, containerRef.current.clientWidth);
      setMetrics((prev) => (marqueeMetricsEqual(prev, next) ? prev : next));
    };
    const scheduleCheck = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        check();
      }, MARQUEE_RESIZE_DEBOUNCE_MS);
    };

    check();
    const observer = new ResizeObserver(scheduleCheck);
    if (containerRef.current) observer.observe(containerRef.current);
    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
    };
  }, [title]);

  return (
    <div ref={containerRef} className="premium-title-wrap" style={{ width: '100%', overflow: 'hidden' }}>
      <span
        ref={textRef}
        className={`premium-title ${metrics.isOverflowing ? 'marquee' : ''}`}
        style={{
          '--scroll-distance': metrics.isOverflowing ? `-${metrics.scrollDistance}px` : undefined,
          '--scroll-duration': `${metrics.scrollDuration}s`,
        } as CSSProperties}
      >
        {title}
      </span>
    </div>
  );
};
