import { memo, useEffect, useRef } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

const IDLE_LEVEL = 0.18;

export const Visualizer = memo(function Visualizer({ isPlaying, bars = 5, height = 20 }: { isPlaying: boolean; bars?: number; height?: number }) {
  const barRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    if (!isPlaying) return;

    // Scoped to this window: a global listener also gets the frames sent to the other monitors' notches.
    // Frames arrive ~20/s, so bars are written directly instead of re-rendering through React state.
    let active = true;
    const unlisten = getCurrentWebviewWindow().listen<{ frequencies: number[] }>("audio-visualization", (event) => {
      if (!active) return;
      const data = event.payload.frequencies;
      for (let i = 0; i < bars; i++) {
        const bar = barRefs.current[i];
        if (bar) bar.style.transform = `scaleY(${Math.max(0.2, data[i] ?? IDLE_LEVEL)})`;
      }
    });

    return () => {
      active = false;
      unlisten.then(fn => fn());
    };
  }, [isPlaying, bars]);

  return (
    <div className="visualizer-horizontal" style={{ height: `${height}px`, width: `${bars * 6}px` }}>
      {Array.from({ length: bars }, (_, i) => (
        <div
          key={i}
          ref={el => { barRefs.current[i] = el; }}
          className="bar-horizontal"
          style={{
            transform: `scaleY(${isPlaying ? Math.max(0.2, IDLE_LEVEL) : 0.1})`,
            opacity: isPlaying ? 0.95 : 0.5,
            transition: "transform 75ms linear, opacity 150ms ease",
          }}
        />
      ))}
    </div>
  );
});
