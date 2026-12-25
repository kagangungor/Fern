import { useState, useEffect, useRef, useCallback, useLayoutEffect } from "react";
import type React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { invoke } from "@tauri-apps/api/core";
import { Check, ChevronRight } from "lucide-react";
import { AudioOutputIcon, MixerIcon, SpeakerIcon } from "../icons";
import { useT } from "../i18n";
import { SurfaceShape } from "../components/SurfaceShape";
import { useLiveGlass } from "../hooks/useLiveGlass";
import { MixerTile } from "./MixerTile";
import type { AudioSession, OutputDevice, Side } from "./types";

// Mixer panel size. The card grows with the app count (one column each) up to a max.
// MIXER_PANEL_PADDING must match the padding on .volume-mixer-list.
const MIXER_COLUMN_WIDTH = 44;
const MIXER_COLUMN_GAP = 4;
const MIXER_PANEL_PADDING = 8;
const MIXER_MAX_COLUMNS = 4;
const MIXER_EMPTY_COLUMNS = 2;
// The output picker always opens at the widest mixer size so device names have room.
const DEVICES_PANEL_WIDTH =
  MIXER_PANEL_PADDING * 2 +
  MIXER_MAX_COLUMNS * MIXER_COLUMN_WIDTH +
  (MIXER_MAX_COLUMNS - 1) * MIXER_COLUMN_GAP;

type PanelView = "mixer" | "devices";

// Last lists, so reopening renders right away and at the right width.
let lastKnownSessions: AudioSession[] = [];
let lastKnownDevices: OutputDevice[] = [];

export function VolumeNotch({
  volume,
  isMuted,
  onVolumeChange,
  mixerExpanded,
  onMixerExpandedChange,
  side,
  scale,
  fullscreen,
}: {
  volume: number;
  isMuted: boolean;
  onVolumeChange: (vol: number) => void;
  mixerExpanded: boolean;
  onMixerExpandedChange: (expanded: boolean) => void;
  side: Side;
  scale: number;
  fullscreen: boolean;
}) {
  const t = useT();
  const dir = side === "right" ? -1 : 1;
  const percentage = Math.round(volume * 100);
  const barRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const surface = { edge: side, flare: 13, radius: 18, edgeRadius: 0 };
  useLiveGlass({ hostRef: wrapperRef, surface, scale, shown: true, fullscreen, fades: true });
  const draggingRef = useRef<number | null>(null);

  const [sessions, setSessions] = useState<AudioSession[]>(lastKnownSessions);
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [sessionsError, setSessionsError] = useState(false);
  const [showPercentage, setShowPercentage] = useState(false);
  const percentageTimeoutRef = useRef<any>(null);

  const [view, setView] = useState<PanelView>("mixer");
  const [devices, setDevices] = useState<OutputDevice[]>(lastKnownDevices);
  const [devicesLoaded, setDevicesLoaded] = useState(false);
  const [devicesError, setDevicesError] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);

  // Panel width follows the app count (empty state keeps room for the message).
  const mixerColumns =
    sessions.length === 0 ? MIXER_EMPTY_COLUMNS : Math.min(sessions.length, MIXER_MAX_COLUMNS);
  const mixerPanelWidth =
    MIXER_PANEL_PADDING * 2 +
    mixerColumns * MIXER_COLUMN_WIDTH +
    (mixerColumns - 1) * MIXER_COLUMN_GAP;
  const panelWidth = view === "devices" ? DEVICES_PANEL_WIDTH : mixerPanelWidth;
  const currentDevice = devices.find((d) => d.is_default);

  // The same buttons open the panel on their view, or close it when it's already showing.
  const togglePanel = (target: PanelView) => {
    if (mixerExpanded && view === target) {
      onMixerExpandedChange(false);
      return;
    }
    setView(target);
    if (!mixerExpanded) onMixerExpandedChange(true);
  };

  // Show the percentage instead of the icon when the volume changes.
  useEffect(() => {
    setShowPercentage(true);
    if (percentageTimeoutRef.current) clearTimeout(percentageTimeoutRef.current);
    percentageTimeoutRef.current = setTimeout(() => setShowPercentage(false), 1200);
    return () => {
      if (percentageTimeoutRef.current) clearTimeout(percentageTimeoutRef.current);
    };
  }, [volume]);

  // A drag can end outside the panel, clear the marker globally so polling stops keeping the local value.
  useEffect(() => {
    const clearDrag = () => {
      draggingRef.current = null;
    };
    window.addEventListener("pointerup", clearDrag);
    window.addEventListener("pointercancel", clearDrag);
    return () => {
      window.removeEventListener("pointerup", clearDrag);
      window.removeEventListener("pointercancel", clearDrag);
    };
  }, []);

  const refreshSessions = useCallback(() => {
    invoke<AudioSession[]>("get_audio_sessions")
      .then((list) => {
        lastKnownSessions = list;
        setSessions((prev) => {
          const prevByPid = new Map(prev.map((s) => [s.pid, s]));
          return list.map((session) => {
            if (draggingRef.current === session.pid) {
              const local = prevByPid.get(session.pid);
              if (local) {
                return { ...session, volume: local.volume, is_muted: local.is_muted };
              }
            }
            return session;
          });
        });
        setSessionsLoaded(true);
        setSessionsError(false);
      })
      .catch(() => {
        setSessionsLoaded(true);
        setSessionsError(true);
      });
  }, []);

  useEffect(() => {
    if (!mixerExpanded) return;
    refreshSessions();
    const interval = setInterval(refreshSessions, 2000);
    return () => clearInterval(interval);
  }, [mixerExpanded, refreshSessions]);

  const refreshDevices = useCallback(() => {
    invoke<OutputDevice[]>("get_audio_devices")
      .then((list) => {
        lastKnownDevices = list;
        setDevices(list);
        setDevicesLoaded(true);
        setDevicesError(false);
      })
      .catch(() => {
        setDevicesLoaded(true);
        setDevicesError(true);
      });
  }, []);

  // The header shows the current output in both views, so load the list whenever the panel opens.
  useEffect(() => {
    if (!mixerExpanded) return;
    refreshDevices();
  }, [mixerExpanded, view, refreshDevices]);

  const handleSelectDevice = useCallback(
    (device: OutputDevice) => {
      if (device.is_default || switchingId) return;
      setSwitchingId(device.id);
      setDevices((prev) => prev.map((d) => ({ ...d, is_default: d.id === device.id })));
      // The volume worker picks up the new endpoint on its own and emits volume-change.
      invoke("set_default_audio_device", { id: device.id })
        .catch(() => {})
        .finally(() => {
          setSwitchingId(null);
          refreshDevices();
        });
    },
    [switchingId, refreshDevices]
  );

  // Report the card bounds (notch + panel) so the mouse hook keeps it clickable and closes it when the cursor leaves.
  const expandedRef = useRef(mixerExpanded);
  useEffect(() => {
    expandedRef.current = mixerExpanded;
  }, [mixerExpanded]);

  const reportPanelBounds = useCallback(() => {
    if (!expandedRef.current) return;
    const el = shellRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    invoke("set_volume_mixer_rect", {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    }).catch(() => {});
  }, []);

  useLayoutEffect(() => {
    if (!mixerExpanded) return;
    reportPanelBounds();
    const el = shellRef.current;
    const observer = el ? new ResizeObserver(reportPanelBounds) : null;
    if (el && observer) observer.observe(el);
    return () => {
      observer?.disconnect();
      invoke("clear_volume_mixer_rect").catch(() => {});
    };
  }, [mixerExpanded, reportPanelBounds]);

  // Drags fire constantly. Batch to one backend call per ~60ms and always flush the last value.
  const pendingAppVolumes = useRef<Map<number, number>>(new Map());
  const appVolumeFlushRef = useRef<any>(null);

  const flushAppVolumes = useCallback(() => {
    appVolumeFlushRef.current = null;
    const pending = pendingAppVolumes.current;
    pendingAppVolumes.current = new Map();
    pending.forEach((vol, pid) => {
      invoke("set_app_volume", { pid, volume: vol }).catch(() => {});
    });
  }, []);

  const handleAppVolumeChange = useCallback(
    (pid: number, newVol: number) => {
      setSessions((prev) =>
        prev.map((s) =>
          s.pid === pid
            ? { ...s, volume: newVol, is_muted: newVol === 0 ? s.is_muted : false }
            : s
        )
      );
      pendingAppVolumes.current.set(pid, newVol);
      if (appVolumeFlushRef.current === null) {
        appVolumeFlushRef.current = setTimeout(flushAppVolumes, 60);
      }
    },
    [flushAppVolumes]
  );

  // Send anything still queued when the panel goes away.
  useEffect(
    () => () => {
      if (appVolumeFlushRef.current !== null) {
        clearTimeout(appVolumeFlushRef.current);
        flushAppVolumes();
      }
    },
    [flushAppVolumes]
  );

  const handleAppMuteToggle = useCallback(
    (pid: number) => {
      const session = sessions.find((s) => s.pid === pid);
      const muted = !(session?.is_muted ?? false);
      setSessions((prev) =>
        prev.map((s) => (s.pid === pid ? { ...s, is_muted: muted } : s))
      );
      invoke("set_app_mute", { pid, muted }).catch(() => {});
    },
    [sessions]
  );

  const handleBarInteraction = (e: React.MouseEvent | React.TouchEvent) => {
    if (!barRef.current) return;
    const rect = barRef.current.getBoundingClientRect();
    const clientY = "touches" in e ? e.touches[0].clientY : e.clientY;
    const relativeY = rect.bottom - clientY;
    const newVolume = Math.max(0, Math.min(1, relativeY / rect.height));
    onVolumeChange(newVolume);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    handleBarInteraction(e);
    const handleMouseMove = (moveE: MouseEvent) => {
      if (!barRef.current) return;
      const rect = barRef.current.getBoundingClientRect();
      const relativeY = rect.bottom - moveE.clientY;
      const newVolume = Math.max(0, Math.min(1, relativeY / rect.height));
      onVolumeChange(newVolume);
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
      className={`volume-notch-wrapper${side === "right" ? " side-right" : ""}`}
      style={{ transformOrigin: `${side} center` }}
      initial={{ scaleX: 0, scaleY: 0.5, opacity: 0, filter: "blur(12px)", y: "-50%" }}
      animate={{ scaleX: 1, scaleY: 1, opacity: 1, filter: "blur(0px)", y: "-50%" }}
      exit={
        mixerExpanded
          ? {
              // Retract as one piece, scaling X would squash the app list into the edge.
              x: -64 * dir,
              opacity: 0,
              filter: "blur(8px)",
              y: "-50%",
              transition: { duration: 0.22, ease: [0.32, 0.72, 0, 1] },
            }
          : {
              scaleX: 0,
              scaleY: 0.8,
              opacity: 0,
              filter: "blur(12px)",
              y: "-50%",
              transition: { duration: 0.2, ease: [0.32, 0.72, 0, 1] },
            }
      }
      transition={{ type: "spring", stiffness: 450, damping: 25, mass: 0.7 }}
    >
      <SurfaceShape {...surface} />
      <motion.div
        ref={shellRef}
        className="volume-notch"
        animate={{ width: mixerExpanded ? 42 + panelWidth : 42 }}
        transition={{ type: "spring", bounce: 0, duration: 0.35 }}
        onAnimationComplete={reportPanelBounds}
      >
        <motion.div
          className="volume-notch-content-group"
          onWheel={(e) => {
            if (localStorage.getItem("fern-notch-scroll-volume") !== "true") return;
            onVolumeChange(
              Math.min(
                1,
                Math.max(0, Math.round((volume + (e.deltaY < 0 ? 0.02 : -0.02)) * 100) / 100)
              )
            );
          }}
          initial={{ opacity: 0, x: -10 * dir }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -5 * dir, transition: { duration: 0.15 } }}
          transition={{ delay: 0.05, duration: 0.2, ease: "easeOut" }}
        >
          <button
            className={`volume-notch-device ${mixerExpanded && view === "devices" ? "active" : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              togglePanel("devices");
            }}
            title={
              currentDevice
                ? `${t("overlay.output")}: ${currentDevice.name}`
                : t("overlay.output")
            }
            aria-label={t("overlay.output")}
          >
            <AudioOutputIcon size={14} />
          </button>
          <div
            ref={barRef}
            className="volume-notch-bar"
            onMouseDown={handleMouseDown}
            onTouchStart={handleBarInteraction}
            style={{ cursor: "pointer" }}
          >
            <motion.div
              className="volume-notch-fill"
              initial={false}
              animate={{ height: isMuted ? "0%" : `${percentage}%` }}
              transition={{ type: "spring", stiffness: 300, damping: 35 }}
            />
          </div>
          <button
            className={`volume-notch-action ${mixerExpanded && view === "mixer" ? "active" : ""} ${
              showPercentage ? "showing-percent" : ""
            }`}
            onClick={(e) => {
              e.stopPropagation();
              togglePanel("mixer");
            }}
            title={t("overlay.mixer")}
          >
            <span className="volume-notch-action-icon">
              <SpeakerIcon size={16} muted={isMuted} />
            </span>
            <span className="volume-notch-action-mixer">
              <MixerIcon size={16} />
            </span>
            <span className="volume-notch-action-percent">
              {isMuted ? "0%" : `${percentage}%`}
            </span>
          </button>
        </motion.div>

        <AnimatePresence>
          {mixerExpanded && (
            <motion.div
              className="volume-mixer-panel"
              style={{ width: panelWidth }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{
                opacity: 0,
                x: -18,
                transition: {
                  x: { duration: 0.28, ease: [0.32, 0.72, 0, 1] },
                  opacity: { duration: 0.18, delay: 0.1 },
                },
              }}
            >
              {/* Sits level with the output button so the sliders below stay aligned with the main bar. */}
              {view === "mixer" ? (
                <button
                  className="volume-panel-header clickable"
                  onClick={() => setView("devices")}
                  title={t("overlay.output")}
                >
                  <span className="volume-panel-header-text">
                    {currentDevice?.name ?? t("overlay.output")}
                  </span>
                  <ChevronRight size={12} />
                </button>
              ) : (
                <div className="volume-panel-header">
                  <span className="volume-panel-header-text">{t("overlay.output")}</span>
                </div>
              )}
              {view === "devices" ? (
                <div className="volume-device-list">
                  {devices.length === 0 ? (
                    <div className="volume-mixer-empty">
                      {!devicesLoaded
                        ? t("common.loading")
                        : devicesError
                          ? t("overlay.output.error")
                          : t("overlay.output.empty")}
                    </div>
                  ) : (
                    devices.map((device) => (
                      <button
                        key={device.id}
                        className={`volume-device-row ${device.is_default ? "selected" : ""} ${
                          switchingId === device.id ? "busy" : ""
                        }`}
                        onClick={() => handleSelectDevice(device)}
                        title={device.name}
                      >
                        <span className="volume-device-name">{device.name}</span>
                        {device.is_default && <Check size={12} />}
                      </button>
                    ))
                  )}
                </div>
              ) : (
                <div
                  className="volume-mixer-list"
                  style={{ gridTemplateColumns: `repeat(${mixerColumns}, 1fr)` }}
                >
                  {sessions.length === 0 ? (
                    <div className="volume-mixer-empty">
                      {!sessionsLoaded
                        ? t("common.loading")
                        : sessionsError
                          ? t("overlay.mixer.error")
                          : t("overlay.mixer.empty")}
                    </div>
                  ) : (
                    sessions.map((session) => (
                      <MixerTile
                        key={session.pid}
                        session={session}
                        onVolumeChange={handleAppVolumeChange}
                        onMuteToggle={handleAppMuteToggle}
                        draggingRef={draggingRef}
                      />
                    ))
                  )}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  );
}
