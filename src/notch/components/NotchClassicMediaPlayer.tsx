import { AnimatePresence, motion, type useAnimation } from 'framer-motion';
import { Mic2 } from 'lucide-react';
import { LiveSyncedLyricsView, type LyricsPayload } from '../../components/SyncedLyricsView';
import {
  MusicNoteIcon,
  PauseIcon,
  PlayIcon,
  SkipBackIcon,
  SkipForwardIcon,
  VolumeHighIcon,
  VolumeLowIcon,
} from '../../icons';
import { TitleMarquee } from '../TitleMarquee';
import { Visualizer } from '../Visualizer';
import type { MediaInfo } from '../types';

interface NotchClassicMediaPlayerProps {
  t: (key: string) => string;
  mediaInfo: MediaInfo;
  albumArtUrl: string | null;
  albumArtKey: number;
  isPlaying: boolean;
  displayVolume: number;
  settingsLyricsEnabled: boolean;
  settingsLyricsSeekEnabled: boolean;
  isLyricsOpen: boolean;
  lyrics: LyricsPayload | null;
  lyricsLoading: boolean;
  prevFront: ReturnType<typeof useAnimation>;
  prevBack: ReturnType<typeof useAnimation>;
  nextFront: ReturnType<typeof useAnimation>;
  nextBack: ReturnType<typeof useAnimation>;
  onSwitchToCompact: () => void;
  onOpenSourceApp?: () => void;
  onToggleLyrics: () => void;
  onAnimatePrev: () => void;
  onTogglePlayPause: () => void;
  onAnimateNext: () => void;
  onVolumeChange: (val: number) => void;
  onVolumeWheel: (e: React.WheelEvent) => void;
}

export function NotchClassicMediaPlayer({
  t,
  mediaInfo,
  albumArtUrl,
  albumArtKey,
  isPlaying,
  displayVolume,
  settingsLyricsEnabled,
  settingsLyricsSeekEnabled,
  isLyricsOpen,
  lyrics,
  lyricsLoading,
  prevFront,
  prevBack,
  nextFront,
  nextBack,
  onSwitchToCompact,
  onOpenSourceApp,
  onToggleLyrics,
  onAnimatePrev,
  onTogglePlayPause,
  onAnimateNext,
  onVolumeChange,
  onVolumeWheel,
}: NotchClassicMediaPlayerProps) {
  return (
    <div className="classic-player-wrap">
      <div className="compact-premium-layout">
        <div className="album-art-section">
          <motion.div
            className="premium-album-art"
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={(e) => {
              e.stopPropagation();
              onSwitchToCompact();
            }}
            style={{ cursor: 'pointer' }}
          >
            <AnimatePresence mode="wait" initial={false}>
              {albumArtUrl ? (
                <motion.img
                  key={`art-${albumArtKey}`}
                  src={albumArtUrl}
                  alt={t('media.art')}
                  initial={{ rotateY: 90, opacity: 0 }}
                  animate={{ rotateY: 0, opacity: 1 }}
                  exit={{ rotateY: -90, opacity: 0 }}
                  transition={{ duration: 0.3, ease: 'easeInOut' }}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              ) : (
                <motion.div
                  key="placeholder"
                  className="art-placeholder-mini"
                  initial={{ rotateY: 90, opacity: 0 }}
                  animate={{ rotateY: 0, opacity: 1 }}
                  exit={{ rotateY: -90, opacity: 0 }}
                  transition={{ duration: 0.3, ease: 'easeInOut' }}
                >
                  <MusicNoteIcon size={32} className="music-placeholder-svg" />
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </div>

        <div className="metadata-controls-section-middle">
          <div className="track-header-row">
            <div className="track-info-middle">
              {onOpenSourceApp ? (
                <button
                  type="button"
                  className="media-title-btn"
                  title={t('media.openPlayer')}
                  aria-label={t('media.openPlayer')}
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
              <span className="premium-artist">{mediaInfo.artist}</span>
            </div>
            <div className="header-visualizer-wrap">
              {settingsLyricsEnabled && (
                <button
                  className={`music-calendar-btn music-lyrics-btn${isLyricsOpen ? ' active' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleLyrics();
                  }}
                  title={t('media.lyrics')}
                  aria-label={t('media.lyrics')}
                >
                  <Mic2 size={15} strokeWidth={1.8} />
                </button>
              )}
              <div className="header-visualizer">
                <Visualizer isPlaying={isPlaying} bars={5} height={18} />
              </div>
            </div>
          </div>

          <div className="controls-row-sleek">
            <motion.button
              className="sleek-btn previous-btn"
              onClick={(e) => {
                e.stopPropagation();
                onAnimatePrev();
              }}
              whileHover={{ scale: 1.2 }}
              whileTap={{ scale: 0.9 }}
              transition={{ type: 'spring', stiffness: 400, damping: 25 }}
            >
              <div style={{ position: 'relative', width: 32, height: 16, overflow: 'hidden' }}>
                <motion.div
                  animate={prevBack}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <SkipBackIcon size={32} />
                </motion.div>
                <motion.div
                  animate={prevFront}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <SkipBackIcon size={32} />
                </motion.div>
              </div>
            </motion.button>

            <motion.button
              className="sleek-btn play-pause-btn-floating"
              onClick={(e) => {
                e.stopPropagation();
                onTogglePlayPause();
              }}
              whileHover={{ scale: 1.2 }}
              whileTap={{ scale: 0.95 }}
              transition={{ type: 'spring', stiffness: 400, damping: 25 }}
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={isPlaying ? 'pause' : 'play'}
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{ duration: 0.15 }}
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                >
                  {isPlaying ? <PauseIcon size={26} /> : <PlayIcon size={26} />}
                </motion.div>
              </AnimatePresence>
            </motion.button>

            <motion.button
              className="sleek-btn next-btn"
              onClick={(e) => {
                e.stopPropagation();
                onAnimateNext();
              }}
              whileHover={{ scale: 1.2 }}
              whileTap={{ scale: 0.9 }}
              transition={{ type: 'spring', stiffness: 400, damping: 25 }}
            >
              <div style={{ position: 'relative', width: 32, height: 16, overflow: 'hidden' }}>
                <motion.div
                  animate={nextBack}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <SkipForwardIcon size={32} />
                </motion.div>
                <motion.div
                  animate={nextFront}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <SkipForwardIcon size={32} />
                </motion.div>
              </div>
            </motion.button>
          </div>

          <div className="volume-slider-container" onWheel={onVolumeWheel}>
            <button
              className="volume-end-btn"
              onClick={(e) => {
                e.stopPropagation();
                onVolumeChange(0);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label={t('cc.volume')}
            >
              <VolumeLowIcon size={14} style={{ opacity: 0.65 }} />
            </button>
            <div className="slider-track-premium">
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={displayVolume}
                onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                className="premium-slider"
              />
              <div
                className="slider-progress-fill"
                style={{ width: `${displayVolume * 100}%` }}
              />
            </div>
            <button
              className="volume-end-btn"
              onClick={(e) => {
                e.stopPropagation();
                onVolumeChange(1);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label={t('cc.volume')}
            >
              <VolumeHighIcon size={16} style={{ opacity: 0.65 }} />
            </button>
          </div>
        </div>
      </div>

      <div className="cmp-lyrics-slot">
        <AnimatePresence initial={false}>
          {isLyricsOpen && settingsLyricsEnabled && (
            <motion.div
              className="cmp-lyrics-drawer"
              initial={{ opacity: 0 }}
              animate={{
                opacity: 1,
                transition: { duration: 0.16, delay: 0.06, ease: 'easeOut' },
              }}
              exit={{ opacity: 0, transition: { duration: 0.1, ease: 'easeIn' } }}
            >
              <LiveSyncedLyricsView
                media={mediaInfo}
                isPlaying={isPlaying}
                lyrics={lyrics}
                loading={lyricsLoading}
                canSeek={settingsLyricsSeekEnabled}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
