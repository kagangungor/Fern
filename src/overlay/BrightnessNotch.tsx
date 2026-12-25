import { useRef } from "react";
import type React from "react";
import { motion } from "framer-motion";
import { SurfaceShape } from "../components/SurfaceShape";
import { useLiveGlass } from "../hooks/useLiveGlass";
import type { Side } from "./types";

const SunIcon = ({ brightness }: { brightness: number }) => (
  <motion.div
    className="brightness-icon-container"
    animate={{ rotate: (brightness / 100) * 180 }}
    transition={{ type: "spring", stiffness: 200, damping: 25 }}
  >
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <circle cx="12" cy="12" r="5" stroke="currentColor" strokeWidth="2.5" />
      <path
        d="M12 2V4M12 20V22M4.93 4.93L6.34 6.34M17.66 17.66L19.07 19.07M2 12H4M20 12H22M4.93 19.07L6.34 17.66M17.66 6.34L19.07 4.93"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  </motion.div>
);

export function BrightnessNotch({
  brightness,
  onBrightnessChange,
  side,
  scale,
  fullscreen,
}: {
  brightness: number;
  onBrightnessChange: (val: number) => void;
  side: Side;
  scale: number;
  fullscreen: boolean;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const surface = { edge: side, flare: 13, radius: 18, edgeRadius: 0 };
  useLiveGlass({ hostRef: wrapperRef, surface, scale, shown: true, fullscreen, fades: true });

  const handleBarInteraction = (e: React.MouseEvent | React.TouchEvent) => {
    if (!barRef.current) return;
    const rect = barRef.current.getBoundingClientRect();
    const clientY = "touches" in e ? e.touches[0].clientY : e.clientY;
    const relativeY = rect.bottom - clientY;
    const newBrightness = Math.max(0, Math.min(100, (relativeY / rect.height) * 100));
    onBrightnessChange(newBrightness);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    handleBarInteraction(e);
    const handleMouseMove = (moveE: MouseEvent) => {
      if (!barRef.current) return;
      const rect = barRef.current.getBoundingClientRect();
      const relativeY = rect.bottom - moveE.clientY;
      const newBrightness = Math.max(0, Math.min(100, (relativeY / rect.height) * 100));
      onBrightnessChange(newBrightness);
    };
    const handleMouseUp = () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
  };

  return (
    <motion.div
      ref={wrapperRef}
      className={`brightness-notch-wrapper${side === "left" ? " side-left" : ""}`}
      style={{ transformOrigin: `${side} center` }}
      initial={{ scaleX: 0, scaleY: 0.5, opacity: 0, filter: "blur(12px)", y: "-50%" }}
      animate={{ scaleX: 1, scaleY: 1, opacity: 1, filter: "blur(0px)", y: "-50%" }}
      exit={{
        scaleX: 0,
        scaleY: 0.8,
        opacity: 0,
        filter: "blur(12px)",
        y: "-50%",
        transition: { duration: 0.2, ease: [0.32, 0.72, 0, 1] },
      }}
      transition={{ type: "spring", stiffness: 450, damping: 25, mass: 0.7 }}
    >
      <SurfaceShape {...surface} />
      <div className="brightness-notch">
        <motion.div
          className="brightness-notch-content-group"
          onWheel={(e) => {
            if (localStorage.getItem("fern-notch-scroll-volume") !== "true") return;
            onBrightnessChange(
              Math.min(100, Math.max(0, Math.round(brightness + (e.deltaY < 0 ? 2 : -2))))
            );
          }}
          initial={{ opacity: 0, x: side === "right" ? 10 : -10 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: side === "right" ? 5 : -5, transition: { duration: 0.15 } }}
          transition={{ delay: 0.05, duration: 0.2, ease: "easeOut" }}
        >
          <div
            ref={barRef}
            className="brightness-notch-bar"
            onMouseDown={handleMouseDown}
            onTouchStart={handleBarInteraction}
            style={{ cursor: "pointer" }}
          >
            <motion.div
              className="brightness-notch-fill"
              initial={false}
              animate={{ height: `${brightness}%` }}
              transition={{ type: "spring", stiffness: 300, damping: 35 }}
            />
          </div>
          <div className="brightness-notch-icon">
            <SunIcon brightness={brightness} />
          </div>
        </motion.div>
      </div>
    </motion.div>
  );
}
