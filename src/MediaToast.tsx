import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { MusicNoteIcon } from "./icons";
import {
  formatMediaToastSubtitle,
  getEnterOffset,
  normalizeToastDuration,
  normalizeToastPosition,
  type MediaToastArtworkPatch,
  type MediaToastPayload,
} from "./mediaToastHelpers";

function ToastArtwork({ artwork }: { artwork: string | null }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImage = Boolean(artwork) && artwork !== failedSrc;

  return (
    <div className="media-toast-artwork" aria-hidden="true">
      {showImage && artwork ? (
        <img
          src={artwork}
          alt=""
          className="media-toast-artwork-img"
          decoding="async"
          draggable={false}
          onError={() => setFailedSrc(artwork)}
        />
      ) : (
        <div className="media-toast-artwork-fallback">
          <MusicNoteIcon size={22} className="media-toast-artwork-icon" />
        </div>
      )}
    </div>
  );
}

export function MediaToastApp() {
  const [payload, setPayload] = useState<MediaToastPayload | null>(null);
  const [visible, setVisible] = useState(false);

  const visibleRef = useRef(false);
  const activeGenRef = useRef(0);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const windowLabel = useMemo(() => {
    try {
      return getCurrentWebviewWindow().label;
    } catch {
      return "media-toast";
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlistenShow: (() => void) | null = null;
    let unlistenPatch: (() => void) | null = null;

    const setup = async () => {
      const [offShow, offPatch] = await Promise.all([
        listen<MediaToastPayload>("media-toast-show", (event) => {
          if (disposed) return;
          const incoming = event.payload;
          if (!incoming) return;

          const normalized: MediaToastPayload = {
            ...incoming,
            position: normalizeToastPosition(incoming.position),
            duration_ms: normalizeToastDuration(incoming.duration_ms),
            scale:
              typeof incoming.scale === "number" &&
              Number.isFinite(incoming.scale) &&
              incoming.scale > 0
                ? incoming.scale
                : 1,
          };

          if (hideTimerRef.current !== null) {
            clearTimeout(hideTimerRef.current);
            hideTimerRef.current = null;
          }

          activeGenRef.current = normalized.generation;
          setPayload(normalized);
          visibleRef.current = true;
          setVisible(true);

          hideTimerRef.current = setTimeout(() => {
            hideTimerRef.current = null;
            visibleRef.current = false;
            setVisible(false);
          }, normalized.duration_ms);
        }),
        listen<MediaToastArtworkPatch>("media-toast-patch-artwork", (event) => {
          if (disposed) return;
          const patch = event.payload;
          if (!patch || !patch.artwork) return;

          setPayload((prev) =>
            prev && prev.seq === patch.seq ? { ...prev, artwork: patch.artwork } : prev
          );
        }),
      ]);

      if (disposed) {
        offShow();
        offPatch();
        return;
      }

      unlistenShow = offShow;
      unlistenPatch = offPatch;

      invoke("media_toast_ready").catch(() => {});
    };

    setup().catch(() => {});

    return () => {
      disposed = true;
      if (hideTimerRef.current !== null) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      unlistenShow?.();
      unlistenPatch?.();
    };
  }, []);

  const position = payload ? normalizeToastPosition(payload.position) : "top-left";
  const enterOffset = getEnterOffset(position);
  const scale = payload?.scale ?? 1;
  const trackKey = payload ? `${payload.title}|${payload.artist}` : "";
  const subtitle = payload
    ? formatMediaToastSubtitle(payload.artist, payload.source_name)
    : "";

  const handleExitComplete = () => {
    if (!visibleRef.current) {
      invoke("hide_media_toast_window", {
        label: windowLabel,
        generation: activeGenRef.current,
      }).catch(() => {});
    }
  };

  return (
    <div className="media-toast-root" style={{ zoom: scale }}>
      <AnimatePresence onExitComplete={handleExitComplete}>
        {visible && payload && (
          <motion.div
            key="media-toast-card"
            className="media-toast-card"
            initial={{ opacity: 0, x: enterOffset.x, y: enterOffset.y, scale: 0.96 }}
            animate={{
              opacity: 1,
              x: 0,
              y: 0,
              scale: 1,
              transition: { duration: 0.2, ease: [0.22, 1, 0.36, 1] },
            }}
            exit={{
              opacity: 0,
              x: Math.round(enterOffset.x * 0.65),
              y: enterOffset.y,
              scale: 0.96,
              transition: { duration: 0.18, ease: [0.4, 0, 1, 1] },
            }}
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={trackKey}
                className="media-toast-content"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12, ease: "easeOut" }}
              >
                <ToastArtwork artwork={payload.artwork} />
                <div className="media-toast-meta">
                  <div className="media-toast-title">{payload.title}</div>
                  {subtitle && <div className="media-toast-subtitle">{subtitle}</div>}
                </div>
              </motion.div>
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
