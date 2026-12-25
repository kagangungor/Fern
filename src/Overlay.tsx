import { StrictMode, useState, useEffect, useMemo, useRef, useCallback } from "react";
import { createRoot } from "react-dom/client";
import { motion, AnimatePresence } from "framer-motion";
import { listen, emit } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { useSettingsSync } from "./hooks/useSettingsSync";
import { useTrailingThrottle } from "./hooks/useTrailingThrottle";
import { getVersion } from "@tauri-apps/api/app";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { useT } from "./i18n";
import "./Overlay.css";
import "./surfaces.css";
import { initTheme } from "./theme";
import { applyBackdrop } from "./backdrop";
import { createRegionSender, edgeCards, fullWindow } from "./windowRegion";
import { BrightnessNotch } from "./overlay/BrightnessNotch";
import { VolumeNotch } from "./overlay/VolumeNotch";
import { asSide, type Side } from "./overlay/types";

// The size the backend's hit test uses for the cards, and room for their flares and blur.
const OVERLAY_CARD_WIDTH = 42;
const OVERLAY_CARD_HEIGHT = 196;
const OVERLAY_CARD_PAD = 32;

function OverlayApp() {
  const t = useT();
  useEffect(() => {
    return initTheme({ backdrop: true });
  }, []);

  type Mode = "idle" | "volume" | "brightness" | "splash" | "updating";
  const [mode, setMode] = useState<Mode>("idle");
  const [updateStatus, setUpdateStatus] = useState<string>("checking");
  const [updateProgress, setUpdateProgress] = useState(0);

  // Volume state
  const [volume, setVolume] = useState(0.5);
  const [isMuted, setIsMuted] = useState(false);
  const [mixerExpanded, setMixerExpanded] = useState(false);
  const [volumeOverlayEnabled, setVolumeOverlayEnabled] = useState(
    () => localStorage.getItem("fern-volume-overlay-enabled") !== "false"
  );
  const [volumeEdgeEnabled, setVolumeEdgeEnabled] = useState(
    () => localStorage.getItem("fern-volume-edge-enabled") !== "false"
  );
  const [volumeSide, setVolumeSide] = useState<Side>(() =>
    asSide(localStorage.getItem("fern-volume-side"), "left")
  );

  // Brightness state
  const [brightness, setBrightness] = useState(50);
  const [brightnessOverlayEnabled, setBrightnessOverlayEnabled] = useState(
    () => localStorage.getItem("fern-brightness-overlay-enabled") !== "false"
  );
  const [brightnessEdgeEnabled, setBrightnessEdgeEnabled] = useState(
    () => localStorage.getItem("fern-brightness-edge-enabled") !== "false"
  );
  const [brightnessSide, setBrightnessSide] = useState<Side>(() =>
    asSide(localStorage.getItem("fern-brightness-side"), "right")
  );

  // Shared state
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [scale, setScale] = useState(() =>
    parseFloat(localStorage.getItem("fern-scale") || "1.0")
  );
  const timeoutRef = useRef<any>(null);
  const hideWindowTimeoutRef = useRef<any>(null);
  const splashActiveRef = useRef(false);
  const mixerExpandedRef = useRef(false);
  const splashDoneRef = useRef(false);
  const splashPlayingRef = useRef(false);
  const updatingRef = useRef(false);
  const pendingUpdateRef = useRef<{ status: string; progress?: number } | null>(null);
  const applyUpdateStatusRef = useRef<(p: { status: string; progress?: number }) => void>(
    () => {}
  );
  const onSplashCompleteRef = useRef<() => void>(() => {});

  const resetHideTimeout = useCallback(() => {
    // Stay pinned while the mixer is open, it closes on mouse leave via the edge-hover timeout.
    if (mixerExpandedRef.current) return;
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => {
      if (!splashActiveRef.current) setMode("idle");
    }, 2000);
  }, []);

  // Load scale from settings
  useEffect(() => {
    invoke("load_settings")
      .then((settings: any) => {
        if (settings && settings["fern-notch-scroll-volume"] !== undefined) {
          localStorage.setItem(
            "fern-notch-scroll-volume",
            String(settings["fern-notch-scroll-volume"])
          );
        }
        if (settings && settings["fern-scale"] !== undefined) {
          setScale(parseFloat(settings["fern-scale"]));
        }
        if (settings && settings["fern-brightness-overlay-enabled"] !== undefined) {
          setBrightnessOverlayEnabled(settings["fern-brightness-overlay-enabled"] === "true");
        }
        if (settings && settings["fern-volume-overlay-enabled"] !== undefined) {
          setVolumeOverlayEnabled(settings["fern-volume-overlay-enabled"] === "true");
        }
        if (settings && settings["fern-volume-side"] !== undefined) {
          setVolumeSide(asSide(settings["fern-volume-side"], "left"));
        }
        if (settings && settings["fern-brightness-side"] !== undefined) {
          setBrightnessSide(asSide(settings["fern-brightness-side"], "right"));
        }
      })
      .catch(console.error);
  }, []);

  // Seed the HUD with the live volume and brightness, the worker's first event fires before we can listen.
  useEffect(() => {
    invoke<{ volume: number; is_muted: boolean }>("get_volume_state")
      .then((state) => {
        setVolume(state.volume);
        setIsMuted(state.is_muted);
      })
      .catch(() => {});
    invoke<number>("get_brightness")
      .then((b) => setBrightness(b))
      .catch(() => {});
  }, []);

  // ── Splash Detection ──
  useEffect(() => {
    const showSplash = async () => {
      splashActiveRef.current = true;
      splashPlayingRef.current = true;
      try {
        await invoke("set_splash_fullscreen", { fullscreen: true });
      } catch {
        /* keep going */
      }
      for (let i = 0; i < 30 && document.visibilityState !== "visible"; i++) {
        await new Promise((r) => setTimeout(r, 50));
      }
      await new Promise((r) => setTimeout(r, 200));
      setMode("splash");
    };
    setTimeout(() => onSplashCompleteRef.current(), 5500);

    showSplash();
    getVersion()
      .then((v) => localStorage.setItem("fern-app-version", v))
      .catch(() => {});
  }, []);

  const onSplashComplete = useCallback(() => {
    if (splashDoneRef.current) return;
    splashDoneRef.current = true;
    localStorage.setItem("fern-first-run", "done");
    setTimeout(() => {
      splashActiveRef.current = false;
      splashPlayingRef.current = false;
      setMode("idle");
      invoke("set_splash_fullscreen", { fullscreen: false });
      const pending = pendingUpdateRef.current;
      pendingUpdateRef.current = null;
      if (pending && pending.status !== "done") applyUpdateStatusRef.current(pending);
    }, 300);
    emit("splash-done");
    [800, 2000, 4000].forEach((ms) => setTimeout(() => emit("splash-done"), ms));
  }, []);
  onSplashCompleteRef.current = onSplashComplete;

  // ── Event Listeners ──
  useEffect(() => {
    const preventContext = (e: MouseEvent) => e.preventDefault();
    document.addEventListener("contextmenu", preventContext);

    const volPromise = listen("volume-change", (event: any) => {
      if (splashActiveRef.current || !volumeOverlayEnabled) return;
      invoke("hide_native_osd");
      const { volume: newVolume, is_muted } = event.payload;
      setVolume(newVolume);
      setIsMuted(is_muted);
      setMode("volume");
      resetHideTimeout();
    });

    const volEdgePromise = listen<boolean>("volume-edge-hover", (event) => {
      if (splashActiveRef.current || !volumeOverlayEnabled || !volumeEdgeEnabled) return;
      if (event.payload) {
        setMode("volume");
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
      } else {
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        timeoutRef.current = setTimeout(
          () => setMode("idle"),
          mixerExpandedRef.current ? 400 : 260
        );
      }
    });

    const brightPromise = listen<{ brightness: number }>("brightness-change", (event) => {
      const { brightness: newBrightness } = event.payload;
      setBrightness(newBrightness);
      if (splashActiveRef.current || !brightnessOverlayEnabled) return;
      invoke("hide_native_osd");
      setMode("brightness");
      resetHideTimeout();
    });

    const brightSyncPromise = listen<{ brightness: number }>("brightness-sync", (event) => {
      setBrightness(event.payload.brightness);
    });

    const brightEdgePromise = listen<boolean>("brightness-edge-hover", (event) => {
      if (splashActiveRef.current || !brightnessOverlayEnabled || !brightnessEdgeEnabled) return;
      if (event.payload) {
        invoke<number>("get_brightness")
          .then((b) => setBrightness(b))
          .catch(() => {});
        setMode("brightness");
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
      } else {
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        timeoutRef.current = setTimeout(() => setMode("idle"), 260);
      }
    });

    const applyUpdateStatus = ({
      status,
      progress,
    }: {
      status: string;
      progress?: number;
    }) => {
      setUpdateStatus(status);
      if (progress !== undefined) setUpdateProgress(progress);

      if (status === "checking" || status === "downloading" || status === "installing") {
        if (!updatingRef.current) {
          updatingRef.current = true;
          splashActiveRef.current = true;
          setMode("updating");
          invoke("set_splash_fullscreen", { fullscreen: true });
        }
      } else if (status === "done") {
        updatingRef.current = false;
        splashActiveRef.current = false;
        setMode("idle");
        invoke("set_splash_fullscreen", { fullscreen: false });
      }
    };
    applyUpdateStatusRef.current = applyUpdateStatus;

    const autoUpdatePromise = listen<{ status: string; progress?: number }>(
      "auto-update-status",
      (event) => {
        if (splashPlayingRef.current) {
          pendingUpdateRef.current = event.payload;
          return;
        }
        applyUpdateStatus(event.payload);
      }
    );

    const fullscreenPromise = getCurrentWebviewWindow().listen<boolean>("notch-fullscreen", (event) =>
      setIsFullscreen(event.payload)
    );

    const settingsResetPromise = listen("settings-reset", () => {
      localStorage.clear();
      window.location.reload();
    });

    return () => {
      volPromise.then((fn) => fn());
      volEdgePromise.then((fn) => fn());
      brightPromise.then((fn) => fn());
      brightSyncPromise.then((fn) => fn());
      brightEdgePromise.then((fn) => fn());
      autoUpdatePromise.then((fn) => fn());
      fullscreenPromise.then((fn) => fn());
      settingsResetPromise.then((fn) => fn());
      document.removeEventListener("contextmenu", preventContext);
    };
  }, [
    volumeOverlayEnabled,
    volumeEdgeEnabled,
    brightnessOverlayEnabled,
    brightnessEdgeEnabled,
    resetHideTimeout,
  ]);

  useSettingsSync({
    "fern-volume-overlay-enabled": setVolumeOverlayEnabled,
    "fern-volume-edge-enabled": setVolumeEdgeEnabled,
    "fern-brightness-overlay-enabled": setBrightnessOverlayEnabled,
    "fern-brightness-edge-enabled": setBrightnessEdgeEnabled,
    "fern-volume-side": (v: string) => setVolumeSide(asSide(v, "left")),
    "fern-brightness-side": (v: string) => setBrightnessSide(asSide(v, "right")),
    "fern-scale": setScale,
  });

  // Side effects: reset overlay mode to idle when overlay is disabled
  useEffect(() => {
    if (splashActiveRef.current) return;
    if (!volumeOverlayEnabled && mode === "volume") setMode("idle");
  }, [volumeOverlayEnabled, mode]);

  useEffect(() => {
    if (splashActiveRef.current) return;
    if (!brightnessOverlayEnabled && mode === "brightness") setMode("idle");
  }, [brightnessOverlayEnabled, mode]);

  // ── Window Visibility Management ──
  useEffect(() => {
    let cancelled = false;
    const syncWindow = async () => {
      try {
        const appWindow = getCurrentWebviewWindow();
        if (hideWindowTimeoutRef.current) {
          clearTimeout(hideWindowTimeoutRef.current);
          hideWindowTimeoutRef.current = null;
        }

        if (mode === "idle") {
          invoke("set_overlay_mode", { mode: "idle" }).catch(() => {});
          // Wait for exit animation to finish before hiding
          hideWindowTimeoutRef.current = setTimeout(async () => {
            if (!cancelled) {
              await invoke("hide_overlay").catch(async () => {
                if (!cancelled) await appWindow.hide();
              });
            }
          }, 400);
        } else {
          // Position and show via DWM-cloaked reveal so WebView2 never flashes white edges (#172).
          await invoke("show_overlay_safely", { mode }).catch(async () => {
            if (cancelled) return;
            await invoke("sync_overlay_position");
            if (!cancelled) await appWindow.show();
          });
        }
      } catch (e) {
        console.error("Window management error:", e);
      }
    };

    // Don't manage window visibility during splash — Rust handles it
    if (mode !== "splash" && !splashActiveRef.current) {
      syncWindow();
    }

    return () => {
      cancelled = true;
      if (hideWindowTimeoutRef.current) clearTimeout(hideWindowTimeoutRef.current);
    };
  }, [mode]);

  // ── Volume Controls ──
  const sendVolume = useTrailingThrottle((newVol: number) => {
    invoke("set_volume", { volume: newVol }).catch(() => {});
  }, 50);
  const handleVolumeChange = useCallback(
    (newVol: number) => {
      setVolume(newVol);
      setIsMuted(newVol === 0);
      setMode("volume");
      resetHideTimeout();
      sendVolume(newVol);
    },
    [resetHideTimeout, sendVolume]
  );

  const handleMixerExpandedChange = useCallback(
    (expanded: boolean) => {
      mixerExpandedRef.current = expanded;
      setMixerExpanded(expanded);
      if (expanded) {
        // Cancel a pending hide so opening the mixer can't close it mid-click.
        if (timeoutRef.current) {
          clearTimeout(timeoutRef.current);
          timeoutRef.current = null;
        }
      } else {
        resetHideTimeout();
      }
    },
    [resetHideTimeout]
  );

  // Collapse after the notch's exit animation (onExitComplete) so the panel retracts as one piece.
  // Splash/update unmount without an exit, so reset there.
  const collapseMixer = useCallback(() => {
    mixerExpandedRef.current = false;
    setMixerExpanded(false);
  }, []);

  useEffect(() => {
    if ((mode === "splash" || mode === "updating") && mixerExpanded) {
      collapseMixer();
    }
  }, [mode, mixerExpanded, collapseMixer]);

  // ── Brightness Controls ──
  const sendBrightness = useTrailingThrottle((newBrightness: number) => {
    invoke("set_brightness", { brightness: Math.round(newBrightness) }).catch(() => {});
  }, 50);
  const handleBrightnessChange = useCallback(
    (newBrightness: number) => {
      setBrightness(newBrightness);
      setMode("brightness");
      resetHideTimeout();
      sendBrightness(newBrightness);
    },
    [resetHideTimeout, sendBrightness]
  );

  const isLeft = mode === "volume" ? volumeSide === "left" : brightnessSide === "left";

  // Clip the overlay to its cards (see window_region.rs), so a stale click-through state can't make
  // this full-screen window swallow clicks. The splashes and the open mixer get the whole window.
  const sendOverlayRegion = useMemo(
    () =>
      createRegionSender((rects, viewport) => {
        invoke("set_window_regions", { rects, ...viewport }).catch(() => {});
      }),
    []
  );
  const needsWholeWindow = mode === "splash" || mode === "updating" || mixerExpanded;
  const activeSides: Side[] = useMemo(() => {
    if (mode === "volume") return [volumeSide];
    if (mode === "brightness") return [brightnessSide];
    return volumeSide === brightnessSide ? [volumeSide] : [volumeSide, brightnessSide];
  }, [mode, volumeSide, brightnessSide]);
  useEffect(() => {
    const update = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      sendOverlayRegion(
        needsWholeWindow
          ? [fullWindow(w, h)]
          : edgeCards(
              w,
              h,
              scale,
              OVERLAY_CARD_WIDTH,
              OVERLAY_CARD_HEIGHT,
              OVERLAY_CARD_PAD,
              activeSides
            )
      );
    };
    update();
    // The splash resizes this window to the whole monitor.
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [needsWholeWindow, scale, activeSides, sendOverlayRegion]);

  // The window follows the primary monitor, and the wallpaper copy is lined up with the window.
  useEffect(() => {
    const realign = () =>
      void applyBackdrop(document.documentElement, localStorage.getItem("fern-theme-style") || "solid");
    window.addEventListener("resize", realign);
    return () => window.removeEventListener("resize", realign);
  }, []);

  return (
    <div className="overlay-container">
      {/* Splash Screen */}
      <AnimatePresence>
        {mode === "splash" && (
          <motion.div
            className="splash-screen"
            initial={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
          >
            <motion.div
              className="splash-glow"
              initial={{ scale: 0.6, opacity: 0 }}
              animate={{ scale: [0.6, 1, 1.15, 1.5], opacity: [0, 0.6, 0.4, 0] }}
              transition={{ duration: 2.6, times: [0, 0.3, 0.7, 1], ease: "easeInOut" }}
            />
            <motion.img
              src="/fern.png"
              className="splash-logo"
              draggable={false}
              initial={{ scale: 0.82, opacity: 0, y: 10, filter: "blur(14px)" }}
              animate={{
                scale: [0.82, 1.04, 1, 1, 1.12],
                opacity: [0, 1, 1, 1, 0],
                y: [10, 0, 0, 0, -6],
                filter: [
                  "blur(14px)",
                  "blur(0px)",
                  "blur(0px)",
                  "blur(0px)",
                  "blur(8px)",
                ],
              }}
              transition={{
                duration: 2.6,
                times: [0, 0.3, 0.42, 0.75, 1],
                ease: ["easeOut", "easeInOut", "linear", "easeIn"],
              }}
              onAnimationComplete={onSplashComplete}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Auto-Update Splash */}
      <AnimatePresence>
        {mode === "updating" && (
          <motion.div
            className="update-splash"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
          >
            <div className="update-splash-card">
              <img src="/fern.png" className="update-splash-logo" alt="Fern" />
              <p className="update-splash-text">
                {updateStatus === "checking" && t("overlay.update.checking")}
                {updateStatus === "downloading" &&
                  t("overlay.update.downloading", { percent: updateProgress })}
                {updateStatus === "installing" && t("overlay.update.installing")}
              </p>
              {updateStatus === "downloading" && (
                <div className="update-progress-bar">
                  <div
                    className="update-progress-fill"
                    style={{ width: `${updateProgress}%` }}
                  />
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Volume / Brightness Overlay */}
      {mode !== "splash" && mode !== "updating" && (
        <div
          style={{
            zoom: scale,
            height: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: isLeft ? "flex-start" : "flex-end",
            width: "100%",
          }}
        >
          <AnimatePresence
            mode="wait"
            onExitComplete={() => {
              if (mixerExpandedRef.current) collapseMixer();
            }}
          >
            {mode === "volume" && (
              <VolumeNotch
                volume={volume}
                isMuted={isMuted}
                onVolumeChange={handleVolumeChange}
                mixerExpanded={mixerExpanded}
                onMixerExpandedChange={handleMixerExpandedChange}
                side={volumeSide}
                scale={scale}
                fullscreen={isFullscreen}
                key="volume-island"
              />
            )}
            {mode === "brightness" && (
              <BrightnessNotch
                brightness={brightness}
                onBrightnessChange={handleBrightnessChange}
                side={brightnessSide}
                scale={scale}
                fullscreen={isFullscreen}
                key="brightness-island"
              />
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}

initTheme({ backdrop: true });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <OverlayApp />
  </StrictMode>
);
