import { useState, useEffect, useRef } from "react";
import type React from "react";
import { motion } from "framer-motion";
import { invoke } from "@tauri-apps/api/core";
import { useT } from "../i18n";
import type { AudioSession } from "./types";

export function MixerTile({
  session,
  onVolumeChange,
  onMuteToggle,
  draggingRef,
}: {
  session: AudioSession;
  onVolumeChange: (pid: number, volume: number) => void;
  onMuteToggle: (pid: number) => void;
  draggingRef: { current: number | null };
}) {
  const t = useT();
  const [icon, setIcon] = useState<string | null>(null);
  const [showPercentage, setShowPercentage] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const percentageTimeoutRef = useRef<any>(null);
  const lastPercentageRef = useRef<number | null>(null);

  useEffect(() => {
    if (!session.process_path) return;
    let alive = true;
    invoke<string | null>("get_app_icon", {
      path: session.process_path,
      name: session.name,
      hwnd: null,
    })
      .then((data) => {
        if (alive) setIcon(data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [session.process_path, session.name]);

  const percentage = Math.round((session.is_muted ? 0 : session.volume) * 100);

  // Show the percentage instead of the logo while the volume changes.
  useEffect(() => {
    const previous = lastPercentageRef.current;
    lastPercentageRef.current = percentage;
    if (previous === null || previous === percentage) return;
    setShowPercentage(true);
    if (percentageTimeoutRef.current) clearTimeout(percentageTimeoutRef.current);
    percentageTimeoutRef.current = setTimeout(() => setShowPercentage(false), 1200);
    return () => {
      if (percentageTimeoutRef.current) clearTimeout(percentageTimeoutRef.current);
    };
  }, [percentage]);

  const volumeFromY = (clientY: number) => {
    if (!barRef.current) return;
    const rect = barRef.current.getBoundingClientRect();
    const relativeY = rect.bottom - clientY;
    onVolumeChange(session.pid, Math.max(0, Math.min(1, relativeY / rect.height)));
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    draggingRef.current = session.pid;
    volumeFromY(e.clientY);
    const handleMouseMove = (moveE: MouseEvent) => volumeFromY(moveE.clientY);
    const handleMouseUp = () => {
      draggingRef.current = null;
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
  };

  return (
    <div className="volume-mixer-tile">
      <div
        ref={barRef}
        className="volume-mixer-bar"
        onMouseDown={handleMouseDown}
        onTouchStart={(e) => volumeFromY(e.touches[0].clientY)}
        onWheel={(e) => {
          if (localStorage.getItem("fern-notch-scroll-volume") !== "true") return;
          e.stopPropagation();
          const change = e.deltaY < 0 ? 0.02 : -0.02;
          const newVol = Math.max(
            0,
            Math.min(1, Math.round((session.volume + change) * 100) / 100)
          );
          onVolumeChange(session.pid, newVol);
        }}
        title={`${session.name} — ${percentage}%`}
        style={{ cursor: "pointer" }}
      >
        <motion.div
          className="volume-mixer-fill"
          initial={false}
          animate={{ height: `${percentage}%` }}
          transition={{ type: "spring", stiffness: 300, damping: 35 }}
        />
      </div>
      <button
        className={`volume-mixer-action ${session.is_muted ? "muted" : ""} ${
          showPercentage ? "showing-percent" : ""
        }`}
        onClick={() => onMuteToggle(session.pid)}
        title={session.is_muted ? t("overlay.unmute") : t("overlay.mute")}
      >
        {icon ? (
          <img src={icon} alt="" draggable={false} />
        ) : (
          <span className="volume-mixer-action-fallback">
            {session.name.charAt(0).toUpperCase()}
          </span>
        )}
        <span className="volume-mixer-action-pct">{percentage}%</span>
      </button>
    </div>
  );
}
