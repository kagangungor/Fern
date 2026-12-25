import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence, useAnimation } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import { Visualizer } from './App';
import { useT } from './i18n';
import { PlayIcon, PauseIcon, SkipBackIcon, SkipForwardIcon, MusicNoteIcon, SpeakerIcon, AudioOutputIcon, VolumeLowIcon, VolumeHighIcon } from './icons';
import { Mic2 } from 'lucide-react';
import { SyncedLyricsView, type LyricsPayload } from './components/SyncedLyricsView';
import { useMediaPosition } from './hooks/useMediaPosition';
import {
  computeMarqueeMetrics,
  marqueeMetricsEqual,
  MARQUEE_RESIZE_DEBOUNCE_MS,
  type MarqueeMetrics,
} from './notch/marqueeMetrics';
import { resolveCompactLyricsSlotHeight } from './notch/notchTransition';

interface MediaInfo {
  title: string;
  artist: string;
  is_playing: boolean;
  has_media: boolean;
  artwork?: string[];
  position_ms?: number;
  duration_ms?: number;
  seek_enabled?: boolean;
  position_updated_at?: number;
}

interface CompactMediaPlayerProps {
  mediaInfo: MediaInfo;
  albumArtUrl: string | null;
  albumArtKey: number;
  isPlaying: boolean;
  volume: number;
  volumeExpanded: boolean;
  onVolumeExpandedChange: (expanded: boolean) => void;
  onTogglePlayPause: () => void;
  onVolumeChange: (vol: number) => void;
  prevFront: ReturnType<typeof useAnimation>;
  prevBack: ReturnType<typeof useAnimation>;
  nextFront: ReturnType<typeof useAnimation>;
  nextBack: ReturnType<typeof useAnimation>;
  onAnimatePrev: () => void;
  onAnimateNext: () => void;
  onLayoutChange: (layout: 'classic' | 'compact') => void;
  onOpenSourceApp?: () => void;
  lyrics: LyricsPayload | null;
  lyricsLoading: boolean;
  lyricsEnabled?: boolean;
  isLyricsOpen?: boolean;
  onLyricsToggle?: (open: boolean) => void;
  canSeekLyrics?: boolean;
}

function TitleMarquee({ title }: { title: string }) {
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
    <div ref={containerRef} className="cmp-marquee-wrap">
      <span
        ref={textRef}
        className={`cmp-title ${metrics.isOverflowing ? 'cmp-marquee' : ''}`}
        style={{
          '--scroll-distance': metrics.isOverflowing ? `-${metrics.scrollDistance}px` : undefined,
          '--scroll-duration': `${metrics.scrollDuration}s`,
        } as React.CSSProperties}
      >
        {title}
      </span>
    </div>
  );
}

function formatTime(ms: number): string {
  if (ms <= 0) return '0:00';
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

function formatRemaining(elapsed: number, duration: number): string {
  const remaining = Math.max(0, duration - elapsed);
  const totalSeconds = Math.floor(remaining / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `-${minutes}:${seconds.toString().padStart(2, '0')}`;
}

export function CompactMediaPlayer({
  mediaInfo,
  albumArtUrl,
  albumArtKey,
  isPlaying,
  volume,
  volumeExpanded,
  onVolumeExpandedChange,
  onTogglePlayPause,
  onVolumeChange,
  prevFront,
  prevBack,
  nextFront,
  nextBack,
  onAnimatePrev,
  onAnimateNext,
  onLayoutChange,
  onOpenSourceApp,
  lyrics,
  lyricsLoading,
  lyricsEnabled = true,
  isLyricsOpen = false,
  onLyricsToggle,
  canSeekLyrics = true,
}: CompactMediaPlayerProps) {
  const t = useT();

  const scrollVolume = (e: React.WheelEvent) => {
    if (localStorage.getItem("fern-notch-scroll-volume") !== "true") return;
    e.stopPropagation();
    const change = e.deltaY < 0 ? 0.02 : -0.02;
    onVolumeChange(Math.min(1, Math.max(0, Math.round((volume + change) * 100) / 100)));
  };
  const seekRef = useRef<HTMLInputElement>(null);
  const initialLyricsOpenRef = useRef(isLyricsOpen);
  const hasToggledLyricsRef = useRef(false);
  if (isLyricsOpen !== initialLyricsOpenRef.current) {
    hasToggledLyricsRef.current = true;
  }

  const durationMs = mediaInfo.duration_ms ?? 0;
  const fixedLyricsSlotHeight = resolveCompactLyricsSlotHeight(
    isLyricsOpen,
    durationMs > 0,
    hasToggledLyricsRef.current
  );
  const seekEnabled = mediaInfo.seek_enabled ?? false;
  const {
    displayPosition,
    handleSeekStart,
    handleSeekChange,
    handleSeekEnd,
    handleSeekToMs,
  } = useMediaPosition(mediaInfo, isPlaying);

  const progressPercent = durationMs > 0 ? (displayPosition / durationMs) * 100 : 0;

  return (
    <div className="cmp">
      {/* Row 1: Album art + Title/Artist + Visualizer */}
      <div className="cmp-row cmp-row-info">
        <div className="cmp-art" onClick={(e) => { e.stopPropagation(); onLayoutChange('classic'); }} style={{ cursor: 'pointer' }}>
          <AnimatePresence mode="wait" initial={false}>
            {albumArtUrl ? (
              <motion.img
                key={`art-${albumArtKey}`}
                src={albumArtUrl}
                alt={t("media.art")}
                draggable={false}
                initial={{ rotateY: 90, opacity: 0 }}
                animate={{ rotateY: 0, opacity: 1 }}
                exit={{ rotateY: -90, opacity: 0 }}
                transition={{ duration: 0.3, ease: "easeInOut" }}
              />
            ) : (
              <motion.div
                key="placeholder"
                className="cmp-art-placeholder"
                initial={{ rotateY: 90, opacity: 0 }}
                animate={{ rotateY: 0, opacity: 1 }}
                exit={{ rotateY: -90, opacity: 0 }}
                transition={{ duration: 0.3, ease: "easeInOut" }}
              >
                <MusicNoteIcon size={22} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <div className="cmp-track">
          {onOpenSourceApp ? (
            <button
              type="button"
              className="media-title-btn"
              title={t("media.openPlayer")}
              aria-label={t("media.openPlayer")}
              onClick={(e) => {
                e.stopPropagation();
                onOpenSourceApp();
              }}
            >
              <TitleMarquee title={mediaInfo.title} />
            </button>
          ) : (
            <TitleMarquee title={mediaInfo.title} />
          )}
          <span className="cmp-artist">{mediaInfo.artist}</span>
        </div>
        {lyricsEnabled && onLyricsToggle && (
          <button
            className={`music-calendar-btn music-lyrics-btn${isLyricsOpen ? ' active' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onLyricsToggle(!isLyricsOpen);
            }}
            title={t("media.lyrics")}
            aria-label={t("media.lyrics")}
          >
            <Mic2 size={15} strokeWidth={1.8} />
          </button>
        )}
        <div className="cmp-visualizer">
          <Visualizer isPlaying={isPlaying} bars={5} height={16} />
        </div>
      </div>

      {/* Synced Lyrics Drawer (fixed on tab entry so counter/controls stay put; flex-driven on lyrics toggle) */}
      <div
        className="cmp-lyrics-slot"
        style={
          fixedLyricsSlotHeight !== null
            ? { flex: `0 0 ${fixedLyricsSlotHeight}px`, height: fixedLyricsSlotHeight }
            : undefined
        }
      >
        <AnimatePresence initial={false}>
          {isLyricsOpen && (
            <motion.div
              className="cmp-lyrics-drawer"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { duration: 0.16, delay: 0.06, ease: "easeOut" } }}
              exit={{ opacity: 0, transition: { duration: 0.1, ease: "easeIn" } }}
            >
              <SyncedLyricsView
                lyrics={lyrics}
                loading={lyricsLoading}
                currentTimeMs={displayPosition}
                onSeek={handleSeekToMs}
                canSeek={canSeekLyrics}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Row 2: Progress bar */}
      {durationMs > 0 && (
        <div className="cmp-row cmp-row-progress">
          <span className="cmp-time">{formatTime(displayPosition)}</span>
          <div className="cmp-track-bar">
            <div className="cmp-track-fill" style={{ width: `${progressPercent}%` }} />
            {seekEnabled && (
              <input
                ref={seekRef}
                type="range"
                className="cmp-seek"
                min={0}
                max={durationMs}
                step={100}
                value={displayPosition}
                onMouseDown={handleSeekStart}
                onTouchStart={handleSeekStart}
                onChange={handleSeekChange}
                onMouseUp={handleSeekEnd}
                onTouchEnd={handleSeekEnd}
                onClick={(e) => e.stopPropagation()}
              />
            )}
          </div>
          <span className="cmp-time">{formatRemaining(displayPosition, durationMs)}</span>
        </div>
      )}

      {/* Row 3: Controls */}
      <div className="cmp-row cmp-row-controls">
        <motion.button
          className="cmp-btn cmp-btn-side"
          onClick={(e) => { e.stopPropagation(); onVolumeExpandedChange(!volumeExpanded); }}
          onWheel={scrollVolume}
          whileTap={{ scale: 0.9 }}
          data-tooltip={t("cc.volume")}
        >
          <SpeakerIcon size={22} muted={volume === 0} />
        </motion.button>

        <div className="cmp-main-controls">
          <motion.button className="cmp-btn" onClick={(e) => { e.stopPropagation(); onAnimatePrev(); }} whileTap={{ scale: 0.9 }}>
            <div className="cmp-slide-wrap">
              <motion.div animate={prevBack} className="cmp-slide-layer"><SkipBackIcon size={30} /></motion.div>
              <motion.div animate={prevFront} className="cmp-slide-layer"><SkipBackIcon size={30} /></motion.div>
            </div>
          </motion.button>

          <motion.button className="cmp-btn cmp-play" onClick={(e) => { e.stopPropagation(); onTogglePlayPause(); }} whileTap={{ scale: 0.95 }}>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={isPlaying ? "pause" : "play"}
                initial={{ opacity: 0, scale: 0.7 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.7 }}
                transition={{ duration: 0.12 }}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                {isPlaying ? <PauseIcon size={26} /> : <PlayIcon size={26} />}
              </motion.div>
            </AnimatePresence>
          </motion.button>

          <motion.button className="cmp-btn" onClick={(e) => { e.stopPropagation(); onAnimateNext(); }} whileTap={{ scale: 0.9 }}>
            <div className="cmp-slide-wrap">
              <motion.div animate={nextBack} className="cmp-slide-layer"><SkipForwardIcon size={30} /></motion.div>
              <motion.div animate={nextFront} className="cmp-slide-layer"><SkipForwardIcon size={30} /></motion.div>
            </div>
          </motion.button>
        </div>

        <motion.button
          className="cmp-btn cmp-btn-side"
          onClick={(e) => {
            e.stopPropagation();
            invoke('open_sound_settings').catch(() => {});
          }}
          whileTap={{ scale: 0.9 }}
          data-tooltip={t("media.audioOutput")}
        >
          <AudioOutputIcon size={22} />
        </motion.button>
      </div>

      {/* Volume expansion */}
      <AnimatePresence>
        {volumeExpanded && (
          <motion.div
            className="cmp-expand"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 36, opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ type: "spring", stiffness: 500, damping: 30 }}
          >
            <div className="cmp-volume-row" onWheel={scrollVolume}>
              <VolumeLowIcon size={14} style={{ opacity: 0.65, flexShrink: 0 }} />
              <div className="cmp-volume-track">
                <div className="cmp-volume-fill" style={{ width: `${volume * 100}%` }} />
                <input
                  type="range"
                  className="cmp-volume-slider"
                  min={0} max={1} step={0.01} value={volume}
                  onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
                  onClick={(e) => e.stopPropagation()}
                />
              </div>
              <VolumeHighIcon size={16} style={{ opacity: 0.65, flexShrink: 0 }} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

    </div>
  );
}
